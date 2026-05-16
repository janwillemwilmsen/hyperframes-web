#!/usr/bin/env python3
"""Microsoft Edge TTS wrapper used by hyperframes-studio.

Reads a UTF-8 text file and synthesises a single .wav (PCM) at the path given
by --out, using the voice/rate provided. Dependencies:

    py -m pip install edge-tts

FFmpeg must also be on PATH so the generated MP3 stream can be remuxed to the
WAV file Hyperframes' renderer expects.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    import edge_tts  # type: ignore
except Exception as exc:  # pragma: no cover - import-time error
    print(f"edge_tts import failed: {exc}", file=sys.stderr)
    print(
        "Install with: py -m pip install edge-tts",
        file=sys.stderr,
    )
    sys.exit(2)


async def synth(text: str, voice: str, rate: str, out_mp3: Path) -> None:
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    await communicate.save(str(out_mp3))


async def list_voices() -> list[dict]:
    voices = await edge_tts.list_voices()
    out = []
    for v in voices:
        # Normalise to the shape the web app's voices.ts expects.
        out.append(
            {
                "id": v.get("ShortName", ""),
                "locale": v.get("Locale", ""),
                "gender": (v.get("Gender") or "").lower(),
                "friendlyName": v.get("FriendlyName", ""),
            }
        )
    out.sort(key=lambda x: (x["locale"], x["id"]))
    return out


def mp3_to_wav(mp3: Path, wav: Path) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        print(
            "ffmpeg not found on PATH. Install via: winget install Gyan.FFmpeg",
            file=sys.stderr,
        )
        sys.exit(3)
    cmd = [
        ffmpeg,
        "-y",
        "-loglevel",
        "error",
        "-i",
        str(mp3),
        "-ac",
        "1",
        "-ar",
        "24000",
        "-c:a",
        "pcm_s16le",
        str(wav),
    ]
    subprocess.run(cmd, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Edge TTS wrapper")
    parser.add_argument("text_file", nargs="?", help="Path to the UTF-8 narration text")
    parser.add_argument("--voice")
    parser.add_argument("--rate", default="+0%")
    parser.add_argument("--out", help="Output .wav path")
    parser.add_argument(
        "--list-voices",
        action="store_true",
        help="Print the available voices as JSON to stdout and exit",
    )
    args = parser.parse_args()

    if args.list_voices:
        voices = asyncio.run(list_voices())
        json.dump(voices, sys.stdout, ensure_ascii=False)
        sys.stdout.write("\n")
        return

    if not args.text_file or not args.voice or not args.out:
        parser.error("text_file, --voice and --out are required for synthesis")

    text_path = Path(args.text_file)
    text = text_path.read_text(encoding="utf-8").strip()
    if not text:
        print("text file is empty", file=sys.stderr)
        sys.exit(4)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as td:
        mp3 = Path(td) / "narration.mp3"
        print(f"[edge-tts] voice={args.voice} rate={args.rate} chars={len(text)}")
        asyncio.run(synth(text, args.voice, args.rate, mp3))
        if not mp3.exists() or mp3.stat().st_size == 0:
            print("edge-tts produced no audio", file=sys.stderr)
            sys.exit(5)
        if out_path.suffix.lower() == ".wav":
            mp3_to_wav(mp3, out_path)
        else:
            shutil.move(str(mp3), out_path)

    size = out_path.stat().st_size
    print(f"[edge-tts] wrote {out_path} ({size} bytes)")


if __name__ == "__main__":
    main()
