#!/usr/bin/env python3
"""Warm local Apple Silicon MLX TTS worker supporting Kokoro-82M and Qwen3-TTS."""

import gc
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import traceback

# Enable bundled espeak-ng library BEFORE importing misaki/mlx_audio so Kokoro
# pronounces rare/19th-century OOD words accurately instead of skipping them.
try:
    import espeakng_loader
    os.environ.setdefault("PHONEMIZER_ESPEAK_LIBRARY", str(espeakng_loader.get_library_path()))
    os.environ.setdefault("ESPEAK_DATA_PATH", str(espeakng_loader.get_data_path()))
except Exception:
    pass

import numpy as np
import soundfile as sf

MODEL_IDS = {
    "kokoro": "mlx-community/Kokoro-82M-bf16",
    "qwen3": "mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit",
}

FFMPEG_BIN = (
    os.environ.get("EPUB_READER_FFMPEG")
    or shutil.which("ffmpeg")
    or ("/opt/homebrew/bin/ffmpeg" if os.path.exists("/opt/homebrew/bin/ffmpeg") else "ffmpeg")
)

current_engine = None
current_model = None


def ensure_model(engine: str):
    global current_engine, current_model
    if current_engine == engine and current_model is not None:
        return current_model

    if current_model is not None:
        del current_model
        current_model = None
        current_engine = None
        gc.collect()
        try:
            import mlx.core as mx
            mx.clear_cache()
        except Exception:
            pass

    from mlx_audio.tts.utils import load_model
    model_id = MODEL_IDS[engine]
    current_model = load_model(model_id)
    current_engine = engine
    return current_model


def split_text_chunks(text: str, max_chars: int = 420):
    text = re.sub(r"\s+", " ", (text or "").strip())
    if not text:
        return []
    if len(text) <= max_chars:
        return [text]

    # Split cleanly at sentence boundaries
    sentences = re.split(r"(?<=[.!?。！？;；])\s+", text)
    chunks = []
    cur = ""
    for sent in sentences:
        if not sent:
            continue
        if len(cur) + len(sent) + 1 <= max_chars:
            cur = (cur + " " + sent).strip() if cur else sent
        else:
            if cur:
                chunks.append(cur)
            if len(sent) > max_chars:
                # Hard wrap very long Victorian sentences at commas/colons
                parts = re.split(r"(?<=[,:—])\s+", sent)
                sub = ""
                for p in parts:
                    if len(sub) + len(p) + 1 <= max_chars:
                        sub = (sub + " " + p).strip() if sub else p
                    else:
                        if sub:
                            chunks.append(sub)
                        sub = p
                if sub:
                    cur = sub
                else:
                    cur = ""
            else:
                cur = sent
    if cur:
        chunks.append(cur)
    return chunks


def synth_kokoro(model, text: str, voice: str, speed: float):
    # Kokoro voice prefix determines lang_code: b* = British ('b'), a* = American ('a'), z* = Chinese ('z')
    lang_code = "b" if voice.startswith("b") else ("z" if voice.startswith("z") else "a")
    chunks = split_text_chunks(text, max_chars=420)
    sr = getattr(model, "sample_rate", 24000) or 24000
    pause = np.zeros(int(sr * 0.18), dtype=np.float32)
    parts = []
    for idx, chunk in enumerate(chunks):
        for res in model.generate(text=chunk, voice=voice, speed=float(speed), lang_code=lang_code):
            arr = np.asarray(res.audio, dtype=np.float32).reshape(-1)
            if arr.size > 0:
                parts.append(arr)
        if idx < len(chunks) - 1:
            parts.append(pause)
    if not parts:
        raise RuntimeError("Kokoro returned empty audio")
    return np.concatenate(parts), sr


def synth_qwen3(model, text: str, voice: str, speed: float, instruct: str):
    # Qwen3-TTS supports English & Chinese with rich natural prosody and style instructions
    chunks = split_text_chunks(text, max_chars=360)
    sr = getattr(model, "sample_rate", 24000) or 24000
    pause = np.zeros(int(sr * 0.22), dtype=np.float32)
    parts = []
    has_cjk = bool(re.search(r"[\u4e00-\u9fff]", text))
    lang_code = "Chinese" if has_cjk else "English"

    for idx, chunk in enumerate(chunks):
        kwargs = {
            "text": chunk,
            "voice": voice or "Ryan",
            "lang_code": lang_code,
        }
        if instruct:
            kwargs["instruct"] = instruct
        for res in model.generate(**kwargs):
            arr = np.asarray(res.audio, dtype=np.float32).reshape(-1)
            if arr.size > 0:
                parts.append(arr)
        if idx < len(chunks) - 1:
            parts.append(pause)
    if not parts:
        raise RuntimeError("Qwen3-TTS returned empty audio")
    return np.concatenate(parts), sr


def encode_mp3(audio: np.ndarray, sr: int, out_path: str):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        wav_path = tf.name
    try:
        sf.write(wav_path, audio, sr)
        subprocess.run(
            [FFMPEG_BIN, "-y", "-i", wav_path, "-ac", "1", "-ar", "24000", "-b:a", "64k", out_path],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    finally:
        if os.path.exists(wav_path):
            os.unlink(wav_path)


def handle_request(req: dict):
    req_id = req.get("id")
    action = req.get("action", "synthesize")
    if action == "ping":
        return {"id": req_id, "ok": True, "engine": current_engine}

    engine = req.get("engine", "kokoro")
    if engine not in MODEL_IDS:
        return {"id": req_id, "ok": False, "error": f"Unknown engine: {engine}"}

    text = (req.get("text") or "").strip()
    out_path = req.get("outPath")
    voice = req.get("voice") or ("bm_george" if engine == "kokoro" else "Ryan")
    speed = float(req.get("speed") or 1.0)
    instruct = (req.get("instruct") or "").strip()

    if not text or not out_path:
        return {"id": req_id, "ok": False, "error": "Missing text or outPath"}

    t0 = time.time()
    model = ensure_model(engine)
    if engine == "kokoro":
        audio, sr = synth_kokoro(model, text, voice, speed)
    else:
        audio, sr = synth_qwen3(model, text, voice, speed, instruct)

    duration = float(len(audio)) / float(sr)
    encode_mp3(audio, sr, out_path)
    return {
        "id": req_id,
        "ok": True,
        "outPath": out_path,
        "durationSec": round(duration, 2),
        "elapsedSec": round(time.time() - t0, 2),
        "engine": engine,
        "voice": voice,
    }


def main():
    # Line-buffered JSON-RPC over stdin/stdout; keep stdout strictly JSON
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            resp = handle_request(req)
        except Exception as exc:
            resp = {
                "id": req.get("id") if isinstance(locals().get("req"), dict) else None,
                "ok": False,
                "error": f"{type(exc).__name__}: {exc}",
                "trace": traceback.format_exc()[-600:],
            }
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
