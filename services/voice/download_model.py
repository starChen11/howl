"""可选地下载 RFC-027 所需的 CosyVoice 3 0.5B 子集（默认 ~5.4GB）。"""

from __future__ import annotations

import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "models" / "Fun-CosyVoice3-0.5B-2512"
BASE = "https://huggingface.co/FunAudioLLM/Fun-CosyVoice3-0.5B-2512/resolve/main/"
FILES = [
    "cosyvoice3.yaml",
    "config.json",
    "configuration.json",
    "campplus.onnx",
    "hift.pt",
    "flow.pt",
    "llm.pt",
    "speech_tokenizer_v3.onnx",
    "CosyVoice-BlankEN/config.json",
    "CosyVoice-BlankEN/generation_config.json",
    "CosyVoice-BlankEN/model.safetensors",
    "CosyVoice-BlankEN/tokenizer_config.json",
    "CosyVoice-BlankEN/vocab.json",
    "CosyVoice-BlankEN/merges.txt",
]


def main() -> None:
    for name in FILES:
        dest = OUT / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists() and dest.stat().st_size > 0:
            continue
        print("GET", name, flush=True)
        for attempt in range(3):
            try:
                request = urllib.request.Request(
                    BASE + urllib.parse.quote(name),
                    headers={"User-Agent": "howl-voice-setup"},
                )
                with urllib.request.urlopen(request, timeout=120) as response, dest.open("wb") as file:
                    last = time.time()
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        file.write(chunk)
                        if time.time() - last > 20:
                            print(name, round(dest.stat().st_size / 1e6), flush=True)
                            last = time.time()
                print("DONE", name, flush=True)
                break
            except Exception as exc:  # noqa: BLE001
                print("ERR", name, repr(exc), flush=True)
                if attempt == 2:
                    raise
                time.sleep(2)


if __name__ == "__main__":
    main()
