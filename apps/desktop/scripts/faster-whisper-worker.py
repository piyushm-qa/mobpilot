"""Speech to text for MobPilot's mic: faster-whisper, kept loaded so each message is quick.

Started by the MobPilot API. Reads one JSON request per line on stdin: {"id": 1, "path": "C:/.../recording.wav"}
(a 16 kHz, 16-bit mono WAV written by the API) and answers one JSON line on stdout: {"id": 1, "text": "..."}
or {"id": 1, "error": "..."}. The first line it prints is {"ready": true} once the model is loaded.
"""
import json
import os
import sys
import wave

import numpy as np
from faster_whisper import WhisperModel

# Words QA people say a lot, so Whisper spells them the way the team writes them.
PROMPT = "QA testing in MobPilot: test cases, OTP, login, sign up, bug, screenshot, Android, iOS, API."


def read_wav(path):
    with wave.open(path, "rb") as w:
        if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError("expected 16 kHz, 16-bit mono WAV")
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0


def main():
    model = WhisperModel(sys.argv[1], device="cpu", compute_type="int8", cpu_threads=min(4, os.cpu_count() or 4))
    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        req = {}
        try:
            req = json.loads(line)
            segments, _ = model.transcribe(
                read_wav(req["path"]), language="en", beam_size=1, vad_filter=False,
                condition_on_previous_text=False, initial_prompt=PROMPT,
            )
            text = " ".join(s.text.strip() for s in segments).strip()
            print(json.dumps({"id": req.get("id"), "text": text}), flush=True)
        except Exception as e:  # noqa: BLE001 - every failure goes back to the API as text
            print(json.dumps({"id": req.get("id"), "error": str(e)[:300]}), flush=True)


if __name__ == "__main__":
    main()
