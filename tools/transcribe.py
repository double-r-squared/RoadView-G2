"""Local speech-to-text for the dev server (vite.config.ts). Needs faster-whisper.

Reads WAV files from stdin, each after a 4-byte big-endian length, and prints
one JSON line per file. Runs on the CPU; nothing is saved or sent anywhere.
"""
import io
import json
import struct
import sys

from faster_whisper import WhisperModel

HINT = sys.argv[1] if len(sys.argv) > 1 else ""
model = WhisperModel("base.en", device="cpu", compute_type="int8", cpu_threads=4)
print(json.dumps({"ready": True}), flush=True)

while len(header := sys.stdin.buffer.read(4)) == 4:
    audio = sys.stdin.buffer.read(struct.unpack(">I", header)[0])
    try:
        segments, _ = model.transcribe(
            io.BytesIO(audio), beam_size=5, initial_prompt=HINT, vad_filter=True, condition_on_previous_text=False)
        print(json.dumps({"text": " ".join(s.text.strip() for s in segments)}), flush=True)
    except Exception as err:
        print(json.dumps({"error": str(err)}), flush=True)
