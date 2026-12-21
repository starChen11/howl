"""tests/meta/voice-pack-import.test.ts 的 fake ASR 边界（RFC-029 AC3）。

读取传入的最终 WAV，记录时长与 SHA-256，并打印一条带首尾空白、需要 NFC 归一化的
转写文本。模式由 HOWL_FAKE_ASR_MODE 控制：normal / empty / fail。
"""

import hashlib
import json
import os
import sys
import wave


def main() -> int:
    mode = os.environ.get("HOWL_FAKE_ASR_MODE", "normal")
    if mode == "fail":
        print("fake ASR failed", file=sys.stderr)
        return 3
    if mode == "empty":
        print("   \n  ")
        return 0
    path = sys.argv[1]
    with wave.open(path, "rb") as wav:
        duration_ms = wav.getnframes() * 1000 // wav.getframerate()
    data = open(path, "rb").read()
    log = os.environ.get("HOWL_FAKE_ASR_LOG")
    if log:
        with open(log, "a", encoding="utf-8") as handle:
            handle.write(
                json.dumps(
                    {
                        "path": os.path.basename(path),
                        "durationMs": duration_ms,
                        "sha256": hashlib.sha256(data).hexdigest(),
                    }
                )
                + "\n"
            )
    # 导入器将 ASR 子进程的标准输出按 UTF-8 解码，与终端的系统编码无关。
    sys.stdout.reconfigure(encoding="utf-8")
    print("  cafe\u0301 转写 " + str(duration_ms) + "  ")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
