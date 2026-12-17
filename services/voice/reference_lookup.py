"""RFC-029：sidecar 的参考音频寻址（内置声线包 + A 阶段 12 档兼容层）。

`/synthesize` 的请求体仍只有 `{ text, voiceId, instruction }`。这里不给客户端
任何路径输入：`vpack-NN` 只按白名单映射到 `$HOWL_VOICE_PACK_DIR/wav/<id>.wav`，
旧的 `voice-<persona>` 仍读 `$HOWL_TTS_REFERENCE_DIR/<id>.wav` 与 `.txt`。
其它前缀、分隔符、`..`、绝对路径一律 400；白名单内缺文件是 404。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

VPACK_ID_PATTERN = re.compile(r"^vpack-(0[1-9]|1[0-9]|20)$")
LEGACY_ID_PATTERN = re.compile(r"^voice-[A-Za-z0-9][A-Za-z0-9_-]*$")


class ReferenceLookupError(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


@dataclass(frozen=True)
class VoiceReference:
    wav: Path
    text: str | None = None


def resolve_reference(
    voice_id: str, *, pack_dir: Path, reference_dir: Path
) -> VoiceReference:
    """按 voiceId 前缀解析到只读本地参考文件；不读 manifest / transcript。"""
    if not isinstance(voice_id, str) or not voice_id:
        raise ReferenceLookupError(400, "invalid voiceId")

    if VPACK_ID_PATTERN.fullmatch(voice_id):
        wav = pack_dir / "wav" / f"{voice_id}.wav"
        if not wav.is_file():
            raise ReferenceLookupError(404, "voice pack reference missing")
        return VoiceReference(wav=wav)

    if LEGACY_ID_PATTERN.fullmatch(voice_id):
        wav = reference_dir / f"{voice_id}.wav"
        txt = reference_dir / f"{voice_id}.txt"
        if not wav.is_file() or not txt.is_file():
            raise ReferenceLookupError(404, "voice profile reference missing")
        return VoiceReference(wav=wav, text=txt.read_text(encoding="utf-8").strip())

    raise ReferenceLookupError(400, "invalid voiceId")
