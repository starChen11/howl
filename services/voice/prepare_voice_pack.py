#!/usr/bin/env python3
"""离线生成内置真人参考音频声线包（RFC-029）。

读取仓库 ``audio/`` 下 20 条已入库源录音，截取为 5–30 秒的连续片段（>30 秒的源按
静音边界自动选择；``vpack-20`` 保留全段并在尾部补 1440 ms 静音），统一解码为
16 kHz / 单声道 / PCM16 WAV；然后在**截取后的最终 WAV** 上用本机离线 Whisper
自动转写，写出 ``voice-pack/wav/vpack-NN.wav`` 与 ``voice-pack/manifest.json``。

只在制作仓库资源时运行；运行时不依赖 ffmpeg 或 ASR，也不提交模型权重。
这是离线的声线包导入工具，不是 TTS 引擎；本地 TTS sidecar 已按 CR-028 删除。

默认从仓库根运行（ASR 默认用同一个 Python 解释器的 ``transcribe_voice.py``，
需要装有 ``openai-whisper`` 并已下载 Whisper 模型）::

    python3 services/voice/prepare_voice_pack.py

源文件只读；全部 20 条与 ASR 都成功后，才把临时目录整体换成 ``voice-pack/``。
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import wave
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SAMPLE_RATE = 16000
CHANNELS = 1
SAMPLE_WIDTH_BYTES = 2
MIN_DURATION_MS = 5000
MAX_DURATION_MS = 30000
VPACK_20_PAD_MS = 1440
SILENCE_LEVELS = ("-35dB", "-30dB", "-25dB", "-20dB", "-15dB")
DEFAULT_ASR_SCRIPT = Path(__file__).resolve().parent / "transcribe_voice.py"
TRANSCRIPT_MAX_CHARS = 500

# RFC-029 §3.1：稳定 ID → 入库源文件（顺序就是 manifest 的数组顺序）。
SOURCE_FILES = {
    "vpack-01": "girl1-rili.mp3",
    "vpack-02": "girl2-zuda.mp3",
    "vpack-03": "girl3-shangtian.mp3",
    "vpack-04": "girl4-neitian.mp3",
    "vpack-05": "girl5-zaojian.mp3",
    "vpack-06": "girl6-dongshan.mp3",
    "vpack-07": "girl7-shuilai.mp3",
    "vpack-08": "girl8-zhongqi.mp3",
    "vpack-09": "girl9-huaze.mp3",
    "vpack-10": "girl10-maoye.mp3",
    "vpack-11": "girl11-dinggon.mp3",
    "vpack-12": "girl12-yugong.mp3",
    "vpack-13": "girl13-gaoqiao.mp3",
    "vpack-14": "girl14-tianchun.mp3",
    "vpack-15": "girl15-xiaocang.mp3",
    "vpack-16": "girl16-husong.mp3",
    "vpack-17": "girl17-shuishu.mp3",
    "vpack-18": "girl18-youmu.mp3",
    "vpack-19": "girl19-guitou.mp3",
    "vpack-20": "girl20-chicheng.mp3",
}
VOICE_PACK_IDS = list(SOURCE_FILES)
ACCEPTED_CONTAINERS = {"mp3", "wav", "m4a"}


class ImportFailure(Exception):
    """整次导入必须失败（不写半成品）的原因。消息里不包含转写文本或绝对路径。"""


def _run(command: list[str], *, timeout: int = 300) -> subprocess.CompletedProcess[bytes]:
    try:
        return subprocess.run(command, capture_output=True, timeout=timeout)
    except FileNotFoundError as exc:
        raise ImportFailure(f"找不到命令 {command[0]}（离线导入需要 ffmpeg/ffprobe 或 ASR）") from exc
    except subprocess.TimeoutExpired as exc:
        raise ImportFailure(f"命令超时：{command[0]}") from exc


def check_sources(audio_dir: Path) -> None:
    """``audio/`` 必须恰好有规定的 20 条源文件（忽略隐藏文件）。"""
    if not audio_dir.is_dir():
        raise ImportFailure("缺少 audio/ 目录")
    expected = set(SOURCE_FILES.values())
    present = {
        entry.name
        for entry in audio_dir.iterdir()
        if entry.is_file() and not entry.name.startswith(".")
    }
    if present != expected:
        missing = sorted(expected - present)
        extra = sorted(present - expected)
        parts = []
        if missing:
            parts.append("缺少 " + ", ".join(missing))
        if extra:
            parts.append("多出 " + ", ".join(extra))
        raise ImportFailure("audio/ 必须恰好是 20 条规定源文件：" + "；".join(parts))


def probe_source(path: Path) -> tuple[int, str]:
    """按内容识别容器并取 ffprobe 时长（毫秒）；不接受扩展名猜测。"""
    result = _run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=format_name,duration",
            "-of",
            "json",
            str(path),
        ]
    )
    if result.returncode != 0:
        raise ImportFailure(f"ffprobe 无法读取源文件 {path.name}")
    try:
        data = json.loads(result.stdout.decode("utf-8"))
        fmt = data["format"]
        format_name = str(fmt["format_name"])
        duration_ms = int(round(float(fmt["duration"]) * 1000))
    except (KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        raise ImportFailure(f"ffprobe 输出不完整：{path.name}") from exc
    containers = set(format_name.split(","))
    if not (containers & ACCEPTED_CONTAINERS):
        raise ImportFailure(
            f"源文件 {path.name} 的容器 {format_name} 不受支持（只接受 mp3 / wav / m4a）"
        )
    if duration_ms <= 0:
        raise ImportFailure(f"源文件 {path.name} 的时长为 0")
    return duration_ms, format_name


def decode_pcm(path: Path) -> bytes:
    """把源完整解码为 16 kHz / 单声道 / signed 16-bit little-endian PCM。"""
    result = _run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            str(path),
            "-f",
            "s16le",
            "-ac",
            "1",
            "-ar",
            str(SAMPLE_RATE),
            "pipe:1",
        ]
    )
    if result.returncode != 0:
        raise ImportFailure(f"ffmpeg 解码失败：{path.name}")
    if len(result.stdout) % 2 != 0:
        raise ImportFailure(f"ffmpeg 输出的 PCM 长度异常：{path.name}")
    return result.stdout


def _detect_silence_events(path: Path, level: str) -> list[tuple[str, int]]:
    """用 ffmpeg silencedetect 找静音起止（毫秒；只返回 0 与源时长之间的边界）。"""
    result = _run(
        [
            "ffmpeg",
            "-hide_banner",
            "-nostats",
            "-i",
            str(path),
            "-af",
            f"silencedetect=noise={level}:d=0.2",
            "-f",
            "null",
            "-",
        ]
    )
    text = result.stderr.decode("utf-8", "replace")
    events: list[tuple[str, int]] = []
    for match in re.finditer(r"silence_(start|end):\s*(-?[0-9]*\.?[0-9]+)", text):
        events.append((match.group(1), int(round(float(match.group(2)) * 1000))))
    return events


def select_clip(voice_id: str, path: Path, source_duration_ms: int) -> tuple[int, int]:
    """对 >30 秒源自动选一段 5–30 秒、起止落在静音边界上的连续窗口。

    候选起点是静音结束（语音开始），终点是静音开始（语音结束）或文件边界；
    从最严格的静音阈值开始尝试，选最长（并列取最早）的合法窗口。选不出来就失败，
    不悄悄截断到半秒。
    """
    for level in SILENCE_LEVELS:
        events = _detect_silence_events(path, level)
        speech_starts = sorted(
            {ms for kind, ms in events if kind == "end" and 0 < ms < source_duration_ms}
        )
        speech_ends = sorted(
            {ms for kind, ms in events if kind == "start" and 0 < ms < source_duration_ms}
        )

        def candidates(allow_edges: bool) -> list[tuple[int, int]]:
            starts = list(speech_starts)
            ends = list(speech_ends)
            if allow_edges:
                starts.append(0)
                ends.append(source_duration_ms)
            found: set[tuple[int, int]] = set()
            for start in starts:
                for end in ends:
                    if MIN_DURATION_MS <= end - start <= MAX_DURATION_MS:
                        found.add((start, end))
            return list(found)

        # 先只接受真正的静音边界（两端都不是文件边界），没有再退回文件边界。
        for window in (candidates(False), candidates(True)):
            if window:
                return max(window, key=lambda item: (item[1] - item[0], -item[0]))
    raise ImportFailure(
        f"{voice_id} 无法从 {path.name} 的静音边界自动选出 5–30 秒片段；请先在 manifest 固化坐标"
    )


def load_fixed_coordinates(manifest_path: Path) -> dict[str, tuple[int, int, int]]:
    """已有 manifest 里的片段坐标是事实来源：后续导入按它重做。"""
    if not manifest_path.exists():
        return {}
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        entries = data["entries"]
        if not isinstance(entries, list):
            raise TypeError
    except (OSError, KeyError, TypeError, json.JSONDecodeError) as exc:
        raise ImportFailure("已有 manifest.json 无法解析，拒绝覆盖") from exc
    fixed: dict[str, tuple[int, int, int]] = {}
    for entry in entries:
        if not isinstance(entry, dict) or entry.get("id") not in SOURCE_FILES:
            continue
        values = (entry.get("clipStartMs"), entry.get("clipEndMs"), entry.get("padEndMs"))
        if all(isinstance(value, int) and not isinstance(value, bool) for value in values):
            fixed[str(entry["id"])] = values  # type: ignore[assignment]
    return fixed


def make_wav(pcm: bytes, start_ms: int, end_ms: int, pad_ms: int) -> bytes:
    """从整源 PCM 按毫秒切片，并在尾部补静音；返回 16-bit PCM 的 WAV 字节。"""
    samples_per_ms = SAMPLE_RATE // 1000
    total_samples = len(pcm) // SAMPLE_WIDTH_BYTES
    start_sample = start_ms * samples_per_ms
    end_sample = end_ms * samples_per_ms
    if start_sample < 0 or end_sample <= start_sample or end_sample > total_samples:
        raise ImportFailure("片段坐标超出源音频范围")
    clip = pcm[start_sample * SAMPLE_WIDTH_BYTES : end_sample * SAMPLE_WIDTH_BYTES]
    clip += b"\x00" * (pad_ms * samples_per_ms * SAMPLE_WIDTH_BYTES)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(CHANNELS)
        wav.setsampwidth(SAMPLE_WIDTH_BYTES)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(clip)
    return buf.getvalue()


def transcribe(asr_command: list[str], wav_path: Path) -> str:
    """ASR 只从最终 WAV 读原话；stdout 去首尾空白并做 Unicode NFC 归一化。"""
    result = _run([*asr_command, str(wav_path)], timeout=900)
    if result.returncode != 0:
        raise ImportFailure(f"ASR 失败（退出码 {result.returncode}）")
    try:
        raw = result.stdout.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ImportFailure("ASR 输出的不是 UTF-8 文本") from exc
    text = unicodedata.normalize("NFC", raw.strip())
    if not text:
        raise ImportFailure("ASR 返回空转写")
    if len(text) > TRANSCRIPT_MAX_CHARS:
        raise ImportFailure(f"ASR 转写超过 {TRANSCRIPT_MAX_CHARS} 字")
    return text


def replace_directory(staging: Path, out_dir: Path) -> None:
    """把已完整的临时目录整体换成 voice-pack/（旧目录先挪开，失败就还原）。"""
    backup: Path | None = None
    if out_dir.exists():
        backup = out_dir.with_name(f".{out_dir.name}.old-{os.getpid()}")
        if backup.exists():
            shutil.rmtree(backup)
        os.replace(out_dir, backup)
    try:
        os.replace(staging, out_dir)
    except OSError:
        if backup is not None and backup.exists() and not out_dir.exists():
            os.replace(backup, out_dir)
        raise
    else:
        if backup is not None:
            shutil.rmtree(backup, ignore_errors=True)


def build_pack(
    repo_root: Path, asr_command: list[str], *, log=print
) -> list[dict[str, object]]:
    """执行一次完整构建；只有 20 条全部成功才写 voice-pack/。"""
    audio_dir = repo_root / "audio"
    out_dir = repo_root / "voice-pack"
    check_sources(audio_dir)
    fixed = load_fixed_coordinates(out_dir / "manifest.json")

    out_dir.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".voice-pack-tmp-", dir=out_dir.parent))
    try:
        (staging / "wav").mkdir()
        entries: list[dict[str, object]] = []
        for voice_id in VOICE_PACK_IDS:
            source_name = SOURCE_FILES[voice_id]
            source_path = audio_dir / source_name
            source_duration_ms, _format_name = probe_source(source_path)
            pcm = decode_pcm(source_path)
            total_samples = len(pcm) // SAMPLE_WIDTH_BYTES
            samples_per_ms = SAMPLE_RATE // 1000
            # MP3/AAC 的编码帧 padding 会让解码样本与 ffprobe 毫秒有不足 1ms 的差；
            # 超过 1ms 就说明容器/时长不可信，直接失败而不是悄悄截断。
            if abs(total_samples - source_duration_ms * samples_per_ms) > samples_per_ms:
                raise ImportFailure(
                    f"{source_name} 的解码样本数与 ffprobe 时长不一致（{source_duration_ms} ms）"
                )
            decoded_duration_ms = total_samples // samples_per_ms

            if voice_id in fixed:
                clip_start, clip_end, pad_end = fixed[voice_id]
            else:
                pad_end = VPACK_20_PAD_MS if voice_id == "vpack-20" else 0
                if source_duration_ms > MAX_DURATION_MS:
                    clip_start, clip_end = select_clip(voice_id, source_path, source_duration_ms)
                    pad_end = 0
                else:
                    # 全段使用；只把不足 1ms 的编码帧尾巴归整到整毫秒（WAV 时长必须是整毫秒）。
                    clip_start, clip_end = 0, min(source_duration_ms, decoded_duration_ms)

            if voice_id != "vpack-20" and pad_end != 0:
                raise ImportFailure(f"{voice_id} 的 padEndMs 只能为 0")
            if voice_id == "vpack-20" and pad_end != VPACK_20_PAD_MS:
                raise ImportFailure(f"vpack-20 的 padEndMs 必须是 {VPACK_20_PAD_MS}")
            if not (0 <= clip_start < clip_end <= source_duration_ms):
                raise ImportFailure(f"{voice_id} 的 clipStartMs/clipEndMs 超出源时长")
            duration_ms = (clip_end - clip_start) + pad_end
            if not (MIN_DURATION_MS <= duration_ms <= MAX_DURATION_MS):
                raise ImportFailure(
                    f"{voice_id} 的最终时长 {duration_ms} ms 不在 {MIN_DURATION_MS}–{MAX_DURATION_MS} ms"
                )

            wav_bytes = make_wav(pcm, clip_start, clip_end, pad_end)
            wav_file = f"wav/{voice_id}.wav"
            staged_wav = staging / wav_file
            staged_wav.write_bytes(wav_bytes)
            transcript = transcribe(asr_command, staged_wav)
            entries.append(
                {
                    "id": voice_id,
                    "sourceFile": f"audio/{source_name}",
                    "sourceDurationMs": source_duration_ms,
                    "clipStartMs": clip_start,
                    "clipEndMs": clip_end,
                    "padEndMs": pad_end,
                    "durationMs": duration_ms,
                    "transcript": transcript,
                    "wavFile": wav_file,
                    "wavSha256": hashlib.sha256(wav_bytes).hexdigest(),
                }
            )
            log(f"{voice_id}: {clip_start}–{clip_end} ms + pad {pad_end} ms -> {duration_ms} ms")

        manifest = {
            "schemaVersion": 1,
            "packId": "builtin-20",
            "wavFormat": {"sampleRate": 16000, "channels": 1, "bitsPerSample": 16},
            "entries": entries,
        }
        (staging / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        replace_directory(staging, out_dir)
        return entries
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="离线生成内置真人参考音频声线包（RFC-029，截取 → 规范化 → ASR → 写清单）"
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=REPO_ROOT,
        help="仓库根目录（读取 <root>/audio，写入 <root>/voice-pack；默认脚本所在仓库）",
    )
    parser.add_argument(
        "--asr-command",
        action="append",
        default=None,
        metavar="ARG",
        help="ASR 命令前段（可重复）；后面会自动追加最终 WAV 路径。默认用本解释器运行 transcribe_voice.py",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    asr_command = args.asr_command or [sys.executable, str(DEFAULT_ASR_SCRIPT)]
    try:
        entries = build_pack(args.repo_root, asr_command)
    except ImportFailure as exc:
        print(f"voice pack import failed: {exc}", file=sys.stderr)
        return 1
    print(f"wrote voice-pack/manifest.json and {len(entries)} WAV files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
