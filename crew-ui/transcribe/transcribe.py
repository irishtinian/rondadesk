#!/usr/bin/env python3
"""Offline, single-file transcription worker for RondaDesk."""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from typing import Any

DEFAULT_TIMEOUT = 360
MAX_TIMEOUT = 900
MODEL_CACHE = Path.home() / ".cache/huggingface/hub/models--Systran--faster-whisper-small"


def result(
    transcript: str = "",
    language: str | None = None,
    duration: float | None = None,
    error: dict[str, str] | None = None,
) -> dict[str, Any]:
    return {
        "transcript": transcript,
        "language": language,
        "duration": duration,
        "error": error,
    }


def emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")


def safe_error(code: str, message: str) -> dict[str, Any]:
    return result(error={"code": code, "message": message})


def local_model_path() -> Path:
    configured = os.environ.get("RONDADESK_WHISPER_MODEL")
    if configured:
        candidate = Path(configured).expanduser().resolve()
        if candidate.is_dir():
            return candidate
        raise FileNotFoundError("configured model directory is unavailable")

    refs = MODEL_CACHE / "refs/main"
    if refs.is_file():
        revision = refs.read_text(encoding="utf-8").strip()
        candidate = MODEL_CACHE / "snapshots" / revision
        if candidate.is_dir():
            return candidate

    snapshots = MODEL_CACHE / "snapshots"
    candidates = sorted((p for p in snapshots.glob("*") if p.is_dir()), reverse=True)
    if candidates:
        return candidates[0]
    raise FileNotFoundError("local faster-whisper small model is unavailable")


def ffprobe_binary() -> str:
    """Resuelve ffprobe sin depender del orden del PATH del invocador."""
    configured = os.environ.get("RONDADESK_FFPROBE")
    if configured:
        if Path(configured).is_file() and os.access(configured, os.X_OK):
            return configured
        raise RuntimeError("FFMPEG_UNAVAILABLE")
    found = shutil.which("ffprobe")
    if found:
        return found
    raise RuntimeError("FFMPEG_UNAVAILABLE")


def ffmpeg_binary() -> str:
    """Resuelve ffmpeg con las mismas garantías que ffprobe."""
    configured = os.environ.get("RONDADESK_FFMPEG")
    if configured:
        if Path(configured).is_file() and os.access(configured, os.X_OK):
            return configured
        raise RuntimeError("FFMPEG_UNAVAILABLE")
    found = shutil.which("ffmpeg")
    if found:
        return found
    raise RuntimeError("FFMPEG_UNAVAILABLE")


def probe_audio(audio: Path, timeout: int = 15) -> float:
    command = [
        ffprobe_binary(),
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        "--",
        str(audio),
    ]
    try:
        completed = subprocess.run(
            command,
            check=True,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except FileNotFoundError as exc:
        raise RuntimeError("FFMPEG_UNAVAILABLE") from exc
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("FFMPEG_TIMEOUT") from exc
    except subprocess.CalledProcessError as exc:
        raise RuntimeError("INVALID_AUDIO") from exc
    try:
        duration = float(completed.stdout.strip())
    except ValueError as exc:
        raise RuntimeError("INVALID_AUDIO") from exc
    if duration < 0:
        raise RuntimeError("INVALID_AUDIO")
    return duration


def normalize_audio(audio: Path, output: Path, timeout: int = 120) -> float:
    """Reconstruye contenedores incompletos de MediaRecorder en un WAV estable."""
    command = [
        ffmpeg_binary(), "-v", "error", "-y", "-i", str(audio),
        "-vn", "-c:a", "pcm_s16le", "-ar", "16000", "-ac", "1", str(output),
    ]
    try:
        subprocess.run(command, check=True, capture_output=True, timeout=timeout)
    except FileNotFoundError as exc:
        raise RuntimeError("FFMPEG_UNAVAILABLE") from exc
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("FFMPEG_TIMEOUT") from exc
    except subprocess.CalledProcessError as exc:
        raise RuntimeError("INVALID_AUDIO") from exc
    return probe_audio(output)


def transcribe(audio: Path) -> dict[str, Any]:
    temporary: tempfile.TemporaryDirectory[str] | None = None
    transcription_audio = audio
    try:
        duration = probe_audio(audio)
    except RuntimeError as exc:
        if str(exc) != "INVALID_AUDIO":
            raise
        # Chrome/Android MediaRecorder can leave a valid Opus WebM without a
        # final duration/cues block. ffprobe then reports duration=N/A even
        # though ffmpeg can decode the complete recording.
        temporary = tempfile.TemporaryDirectory(prefix="rondadesk-audio-")
        transcription_audio = Path(temporary.name) / "normalized.wav"
        duration = normalize_audio(audio, transcription_audio)
    model_path = local_model_path()

    # Prevent accidental Hub/network access even if library defaults change.
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"

    try:
        from faster_whisper import WhisperModel  # imported only in isolated child
    except ImportError as exc:
        # Sin esto, una dependencia ausente se reportaba como TRANSCRIPTION_FAILED
        # y era indistinguible de un audio que no se puede transcribir.
        raise RuntimeError("DEPENDENCY_UNAVAILABLE") from exc

    last_error: Exception | None = None
    for device, compute_type in (("cuda", "int8"), ("cpu", "int8")):
        try:
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                model = WhisperModel(
                    str(model_path),
                    device=device,
                    compute_type=compute_type,
                    local_files_only=True,
                )
                segments, info = model.transcribe(
                    str(transcription_audio),
                    language=os.environ.get("RONDADESK_TRANSCRIBE_LANGUAGE") or "es",
                    beam_size=5,
                    vad_filter=True,
                    condition_on_previous_text=False,
                )
                text = " ".join(segment.text.strip() for segment in segments if segment.text.strip()).strip()
            language = getattr(info, "language", None) or "es"
            payload = result(transcript=text, language=language, duration=round(duration, 3))
            if temporary is not None:
                temporary.cleanup()
            return payload
        except Exception as exc:  # CUDA failures intentionally fall back to CPU.
            last_error = exc
    if temporary is not None:
        temporary.cleanup()
    raise RuntimeError("MODEL_LOAD_FAILED") from last_error


def child_main(audio: Path) -> int:
    try:
        emit(transcribe(audio))
        return 0
    except RuntimeError as exc:
        code = str(exc)
        known = {
            "FFMPEG_UNAVAILABLE": "ffmpeg/ffprobe is unavailable",
            "FFMPEG_TIMEOUT": "audio inspection timed out",
            "INVALID_AUDIO": "audio cannot be decoded",
            "MODEL_LOAD_FAILED": "local transcription model could not be loaded",
            "DEPENDENCY_UNAVAILABLE": "faster-whisper is not installed for this interpreter",
        }
        emit(safe_error(code if code in known else "TRANSCRIPTION_FAILED", known.get(code, "transcription failed")))
        return 1
    except FileNotFoundError:
        emit(safe_error("MODEL_UNAVAILABLE", "local transcription model is unavailable"))
        return 1
    except Exception:
        emit(safe_error("TRANSCRIPTION_FAILED", "transcription failed"))
        return 1


def parent_main(audio: Path, timeout: int) -> int:
    if not audio.is_file():
        emit(safe_error("INPUT_NOT_FOUND", "audio file is unavailable"))
        return 2
    command = [sys.executable, str(Path(__file__).resolve()), "--child", str(audio)]
    env = os.environ.copy()
    env["HF_HUB_OFFLINE"] = "1"
    env["TRANSFORMERS_OFFLINE"] = "1"
    try:
        completed = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
        )
    except subprocess.TimeoutExpired:
        emit(safe_error("TIMEOUT", "transcription timed out"))
        return 1

    try:
        payload = json.loads(completed.stdout)
        if set(payload) != {"transcript", "language", "duration", "error"}:
            raise ValueError
    except (json.JSONDecodeError, ValueError):
        emit(safe_error("WORKER_FAILURE", "transcription worker returned an invalid response"))
        return 1
    emit(payload)
    return 0 if payload["error"] is None else 1


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Offline RondaDesk audio transcription")
    parser.add_argument("audio", type=Path)
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT)
    parser.add_argument("--child", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not 1 <= args.timeout <= MAX_TIMEOUT:
        parser.error(f"--timeout must be between 1 and {MAX_TIMEOUT}")
    return args


if __name__ == "__main__":
    arguments = parse_args()
    audio_path = arguments.audio.expanduser().resolve()
    raise SystemExit(child_main(audio_path) if arguments.child else parent_main(audio_path, arguments.timeout))
