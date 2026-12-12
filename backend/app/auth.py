"""ID + password login. Passwords are scrypt-hashed; the cookie holds a random token whose sha256 is stored."""
import base64
import hashlib
import hmac
import secrets
import time
from datetime import timedelta

from fastapi import Depends, HTTPException, Request, Response

from .config import PRODUCTION, SESSION_DAYS
from .db import LoginSession, SessionLocal, User, now

COOKIE = "vs_session"


def hash_password(pw: str) -> str:
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return "scrypt$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(h).decode()


def check_password(pw: str, stored: str) -> bool:
    try:
        _, s, h = stored.split("$")
        got = hashlib.scrypt(pw.encode(), salt=base64.b64decode(s), n=2**14, r=8, p=1, dklen=32)
        return hmac.compare_digest(got, base64.b64decode(h))
    except Exception:
        return False


def _th(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# simple brute-force guard: max 8 failed logins per username per 15 minutes (in memory)
_fails: dict[str, list[float]] = {}


def too_many(username: str) -> bool:
    t = time.time()
    _fails[username] = [x for x in _fails.get(username, []) if t - x < 900]
    return len(_fails[username]) >= 8


def note_fail(username: str) -> None:
    _fails.setdefault(username, []).append(time.time())


def start_session(resp: Response, user: User) -> None:
    token = secrets.token_urlsafe(32)
    with SessionLocal() as db:
        db.add(LoginSession(token_hash=_th(token), user_id=user.id, expires_at=now() + timedelta(days=SESSION_DAYS)))
        u = db.get(User, user.id)
        u.last_login_at = now()
        db.commit()
    resp.set_cookie(COOKIE, token, httponly=True, samesite="lax", secure=PRODUCTION, max_age=SESSION_DAYS * 86400, path="/")


def end_session(request: Request, resp: Response) -> None:
    token = request.cookies.get(COOKIE)
    if token:
        with SessionLocal() as db:
            s = db.get(LoginSession, _th(token))
            if s:
                db.delete(s)
                db.commit()
    resp.delete_cookie(COOKIE, path="/")


def current_user(request: Request) -> User:
    token = request.cookies.get(COOKIE)
    if not token:
        raise HTTPException(401, "로그인이 필요해요")
    with SessionLocal() as db:
        s = db.get(LoginSession, _th(token))
        if not s:
            raise HTTPException(401, "로그인이 필요해요")
        exp = s.expires_at if s.expires_at.tzinfo else s.expires_at.replace(tzinfo=now().tzinfo)  # SQLite drops tz
        if exp < now():
            db.delete(s)
            db.commit()
            raise HTTPException(401, "로그인이 만료됐어요")
        return s.user


CurrentUser = Depends(current_user)
