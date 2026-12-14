"""Settings from environment variables (.env locally, Railway variables in production)."""
import os
import pathlib

from dotenv import load_dotenv

load_dotenv(pathlib.Path(__file__).resolve().parent.parent / ".env")


def _db_url() -> str:
    url = os.getenv("DATABASE_URL", "sqlite:///./dev.db")
    # Railway gives postgres:// or postgresql://; SQLAlchemy needs the psycopg (v3) driver name
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


DATABASE_URL = _db_url()
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
EXPLAIN_MODEL = os.getenv("OPENAI_MODEL", "gpt-5.5")
EXPLAIN_REASONING = os.getenv("OPENAI_REASONING", "low")
TRANSCRIBE_MODEL = os.getenv("TRANSCRIBE_MODEL", "gpt-4o-mini-transcribe")
TTS_MODEL = os.getenv("TTS_MODEL", "gpt-4o-mini-tts")
TTS_VOICE = os.getenv("TTS_VOICE", "coral")

# Save the original audio of explained lines (family use only; revisit if the app is opened wider)
SAVE_AUDIO = os.getenv("SAVE_AUDIO", "1") == "1"
SESSION_DAYS = int(os.getenv("SESSION_DAYS", "30"))
PRODUCTION = os.getenv("RAILWAY_ENVIRONMENT") is not None or os.getenv("PRODUCTION") == "1"

MAX_CHUNK_BYTES = 5_000_000  # one speech segment (max ~12 s of webm/opus is far smaller)
MAX_CLIPS = 30

# Sign-up / password reset mail (any SMTP account, e.g. Gmail with an app password).
# When SMTP_HOST is empty the links are printed to the server log instead (local testing).
APP_URL = os.getenv("APP_URL", "http://localhost:5180").rstrip("/")
SMTP_HOST = os.getenv("SMTP_HOST", "")
SMTP_PORT = int(os.getenv("SMTP_PORT", "465"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
MAIL_FROM = os.getenv("MAIL_FROM", "") or SMTP_USER
# Brevo HTTPS API (used instead of SMTP when set; Railway blocks outbound SMTP on some plans).
# MAIL_FROM must be a sender address verified in Brevo.
BREVO_API_KEY = os.getenv("BREVO_API_KEY", "")
# Optional: comma-separated emails allowed to sign up; empty = anyone with the link
ALLOWED_EMAILS = {e.strip().lower() for e in os.getenv("ALLOWED_EMAILS", "").split(",") if e.strip()}
VERIFY_HOURS = 24
RESET_MINUTES = 30

# 대화 연습 (realtime voice). GEMINI_API_KEY from Google AI Studio.
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_LIVE_MODEL = os.getenv("GEMINI_LIVE_MODEL", "gemini-3.8-live")
GEMINI_TOKEN_API = os.getenv("GEMINI_TOKEN_API", "v1alpha")  # API version used for ephemeral tokens and the constrained socket
OPENAI_REALTIME_MINI = os.getenv("OPENAI_REALTIME_MINI", "gpt-realtime-2.1-mini")
OPENAI_REALTIME_FULL = os.getenv("OPENAI_REALTIME_FULL", "gpt-realtime-2.1")
TALK_DAILY_MIN = int(os.getenv("TALK_DAILY_MIN", "30"))  # per user per day (Korean time); 0 = no limit
TALK_SESSION_MIN = 15  # one conversation (Gemini audio sessions end at 15 min)
