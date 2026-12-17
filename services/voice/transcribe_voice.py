#!/usr/bin/env python3
"""本机离线 Whisper ASR（RFC-029 离线导入的默认 ASR 命令）。

用法：``python transcribe_voice.py <wav> [--model small]``

读取一个 16 kHz 单声道 WAV，打印转写到 stdout。默认用 ``openai-whisper``
（已列在 services/voice/requirements.txt）与 ``small`` 模型，语言由 Whisper 自动识别
（这 20 条内置源录音实际是日语；RFC 原文的“语言中文”与源数据不符，见 RFC-029
Implementation Notes 的偏差记录）。模型权重下载到用户缓存（``~/.cache/whisper``），
不入库。本脚本只在离线导入时运行，不是服务端运行时依赖。
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(description="离线 Whisper 转写（stdout 输出）")
    parser.add_argument("wav", type=Path)
    parser.add_argument(
        "--model",
        default=os.environ.get("HOWL_WHISPER_MODEL", "small"),
        help="Whisper 模型名或本地模型路径（默认 small，可用 HOWL_WHISPER_MODEL 覆盖）",
    )
    parser.add_argument(
        "--language",
        default=os.environ.get("HOWL_WHISPER_LANGUAGE", "auto"),
        help="Whisper 语言（默认 auto 由音频识别；本仓库源录音实际为 ja）",
    )
    args = parser.parse_args()
    try:
        import whisper
    except ImportError:
        print(
            "openai-whisper 未安装：用 services/voice/.venv/bin/python 运行，"
            "或安装 requirements.txt 里的 openai-whisper",
            file=sys.stderr,
        )
        return 1

    model = whisper.load_model(args.model)
    options = {"task": "transcribe", "fp16": False}
    if args.language.lower() != "auto":
        options["language"] = args.language
    result = model.transcribe(str(args.wav), **options)
    print(str(result.get("text", "")).strip())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
