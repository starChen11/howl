"""用 macOS 自带语音生成 12 个可再审的参考声样（RFC-027 里程碑 A 的内置声线）。

这些是本地开发用样本，不入库；真实 TTS 合成到这里读取参考音频及对应转写。
"""

from __future__ import annotations

import json
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "references"

# (voiceId, macOS voice, 角色音色)
VOICES = {
    "voice-blunt": "Rocko (中文（中国大陆）)",
    "voice-careful": "Tingting",
    "voice-smirk": "Eddy (中文（中国大陆）)",
    "voice-plain": "Flo (中文（中国大陆）)",
    "voice-pushy": "Grandpa (中文（中国大陆）)",
    "voice-doubtful": "Shelley (中文（中国大陆）)",
    "voice-calm": "Sandy (中文（中国大陆）)",
    "voice-quiet": "Reed (中文（中国大陆）)",
    "voice-chatty": "Meijia",
    "voice-sharp": "Flo (中文（台湾）)",
    "voice-wry": "Eddy (中文（台湾）)",
    "voice-measured": "Reed (中文（台湾）)",
}

PROMPT = "我是这局游戏里的玩家。我会认真听每个人说话，然后说出自己的想法。"


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for voice_id, voice_name in VOICES.items():
        wav_path = OUT / f"{voice_id}.wav"
        text_path = OUT / f"{voice_id}.txt"
        if wav_path.exists() and text_path.exists():
            continue
        with tempfile.NamedTemporaryFile(suffix=".aiff", delete=False) as tmp:
            aiff = Path(tmp.name)
        try:
            subprocess.run(
                ["say", "-v", voice_name, "-o", str(aiff), PROMPT],
                check=True,
                timeout=120,
            )
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", str(aiff), "-ar", "16000", "-ac", "1", str(wav_path)],
                check=True,
                timeout=120,
            )
        finally:
            aiff.unlink(missing_ok=True)
        text_path.write_text(PROMPT, encoding="utf-8")
        print("wrote", wav_path.name)
    (OUT / "profiles.json").write_text(json.dumps(VOICES, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
