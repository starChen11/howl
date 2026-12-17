"""tests/meta/voice-pack-sidecar.test.ts 的子进程探针（RFC-029 AC9 / AC10）。

一次进程只加载一个后端（server.py 或 mlx_server.py），不加载真实模型：
- 直接调用 ``_reference`` 验证 vpack / voice-* 白名单、缺失 404、非法 400；
- 用 fake model 捕获真正交给模型的参考路径 / 字节 sha、instruction 与 instruct 模式；
- 记录 FastAPI 路由与 SynthesizeBody 字段来证明没有新增 /references 或 transcript 字段。

stdout 只输出一行 JSON，供 Node 侧断言。
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import sys
import types
from pathlib import Path


def load_sidecar(path: Path):
    spec = importlib.util.spec_from_file_location("howl_sidecar_under_test", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["howl_sidecar_under_test"] = module
    spec.loader.exec_module(module)
    return module


def describe_http_error(exc: BaseException) -> dict[str, object]:
    return {"status": getattr(exc, "status_code", None), "detail": getattr(exc, "detail", None)}


def main() -> int:
    backend = sys.argv[1]
    module_path = Path(sys.argv[2])
    ids = json.loads(os.environ.get("HOWL_PROBE_IDS", "[]"))
    module = load_sidecar(module_path)

    load_calls: list[str] = []
    mlx_package = types.ModuleType("mlx_audio")
    mlx_tts = types.ModuleType("mlx_audio.tts")
    mlx_generate = types.ModuleType("mlx_audio.tts.generate")

    def fake_load_audio(path, sample_rate=None):  # noqa: ANN001, ANN201
        load_calls.append(str(path))
        return {"path": str(path), "sample_rate": sample_rate}

    mlx_package.tts = mlx_tts  # type: ignore[attr-defined]
    mlx_tts.generate = mlx_generate  # type: ignore[attr-defined]
    mlx_generate.load_audio = fake_load_audio  # type: ignore[attr-defined]
    if backend == "mlx":
        sys.modules["mlx_audio"] = mlx_package
        sys.modules["mlx_audio.tts"] = mlx_tts
        sys.modules["mlx_audio.tts.generate"] = mlx_generate

    result: dict[str, object] = {
        "backend": backend,
        "refs": {},
        "synthesized": [],
        "loadCalls": [],
        "bodyFields": sorted(module.SynthesizeBody.model_fields.keys()),
        "routes": [getattr(route, "path", "") for route in module.app.routes],
        "refsCache": {},
    }

    if backend == "mlx":
        # _reference 的缓存键用 _model.sample_rate；只给一个假值，不加载模型。
        module._model = types.SimpleNamespace(sample_rate=16000)

    # 1) _reference：合法、缺失、非法 id 与旧 voice-* 路径。
    for voice_id in ids:
        load_calls.clear()
        try:
            returned = module._reference(voice_id)
            if backend == "server":
                wav_path = str(returned[0])
                text = returned[1]
            else:
                wav_path = load_calls[-1] if load_calls else None
                text = None
            entry: dict[str, object] = {"ok": True, "path": wav_path, "text": text}
            if wav_path is not None and Path(wav_path).is_file():
                entry["sha256"] = hashlib.sha256(Path(wav_path).read_bytes()).hexdigest()
        except Exception as exc:  # noqa: BLE001 - the probe reports statuses to Node
            if hasattr(exc, "status_code"):
                entry = {"ok": False, **describe_http_error(exc)}
            else:
                entry = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        result["refs"][voice_id] = entry  # type: ignore[index]

    # 2) mlx 的 _refs 按 voiceId 复用加载结果：同一 id 两次只 load_audio 一次。
    if backend == "mlx":
        module._refs.clear()
        load_calls.clear()
        module._reference("vpack-01")
        module._reference("vpack-01")
        same_id_calls = len(load_calls)
        module._reference("vpack-02")
        both_ids_calls = len(load_calls)
        result["refsCache"] = {"sameIdLoads": same_id_calls, "twoIdsLoads": both_ids_calls}
    result["loadCalls"] = list(load_calls)

    # 3) 额外字段 transcript / path 必须被拒绝（extra='forbid'）。
    try:
        module.SynthesizeBody(
            text="测试", voiceId="vpack-01", instruction="", transcript="fake transcript"
        )
        result["extraRejected"] = False
    except Exception:  # noqa: BLE001 - pydantic ValidationError
        result["extraRejected"] = True

    # 4) fake model 捕获 ref_audio / instruction。
    if backend == "server":
        import torch

        class FakeServerModel:
            sample_rate = 16000

            def __init__(self) -> None:
                self.calls: list[dict[str, object]] = []

            def inference_instruct2(
                self, text, instruction, prompt_wav, stream=False, speed=1.0
            ):  # noqa: ANN001, ANN201
                self.calls.append(
                    {
                        "text": text,
                        "instruction": instruction,
                        "refPath": str(prompt_wav),
                        "stream": stream,
                        "speed": speed,
                    }
                )
                return [{"tts_speech": torch.zeros((1, 160), dtype=torch.float32)}]

        model = FakeServerModel()
        module._model = model
    else:
        import numpy as np

        class FakeResult:
            audio = np.zeros(160, dtype=np.float32)

        class FakeMlxModel:
            sample_rate = 16000

            def __init__(self) -> None:
                self.calls: list[dict[str, object]] = []

            def generate(self, **kwargs):  # noqa: ANN003, ANN201
                self.calls.append(
                    {
                        "text": kwargs.get("text"),
                        "instruction": kwargs.get("instruct_text"),
                        "refAudio": kwargs.get("ref_audio"),
                        "stream": kwargs.get("stream"),
                    }
                )
                return [FakeResult()]

        model = FakeMlxModel()
        module._model = model

    for voice_id in [item for item in ids if str(item).startswith("vpack-")]:
        try:
            response = module.synthesize(
                module.SynthesizeBody(text="测试一句", voiceId=voice_id, instruction="测试演绎指令")
            )
            call = model.calls[-1] if model.calls else {}
            ref = call.get("refPath")
            if backend == "mlx":
                ref_audio = call.get("refAudio")
                ref = ref_audio.get("path") if isinstance(ref_audio, dict) else None
            entry = {
                "voiceId": voice_id,
                "status": getattr(response, "status_code", 200),
                "mediaType": getattr(response, "media_type", None),
                "startsWithRiff": bytes(getattr(response, "body", b"")).startswith(b"RIFF"),
                "refPath": ref,
                "instruction": call.get("instruction"),
            }
            if ref is not None and Path(str(ref)).is_file():
                entry["refSha256"] = hashlib.sha256(Path(str(ref)).read_bytes()).hexdigest()
            result["synthesized"].append(entry)  # type: ignore[union-attr]
        except Exception as exc:  # noqa: BLE001
            result["synthesized"].append(  # type: ignore[union-attr]
                {"voiceId": voice_id, "error": f"{type(exc).__name__}: {exc}"}
            )

    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
