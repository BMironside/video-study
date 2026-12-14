"""API for the video language-study app.

/api/auth/*      sign-up (+ mail confirmation), login, logout, me, forgot / reset password
/api/transcribe  one speech segment -> text
/api/explain     selected lines (+ their audio clips) -> Korean explanation, saved to the user's history
/api/history     the user's saved explanations; /api/clips/{id} their original audio
/api/notebook    vocabulary and grammar collected from the history
/api/tts         AI voice for a sentence
"""
import hashlib
import json
import re
import secrets
import time
from datetime import timedelta, timezone

from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel
from sqlalchemy import select

from . import ai, auth, config, mailer, talk
from .db import Clip, EmailToken, Explanation, LoginSession, SessionLocal, TalkUsage, User, init_db, now

app = FastAPI(title="video-study")
init_db()


@app.get("/health")
def health():
    return {"ok": True, "db": config.DATABASE_URL.split(":", 1)[0].split("+")[0]}  # "sqlite" or "postgresql", never the URL itself


# ---------- auth ----------
class LoginIn(BaseModel):
    username: str
    password: str


def user_out(u: User) -> dict:
    return {"id": u.id, "username": u.username, "name": u.name, "is_admin": u.is_admin}


@app.post("/api/auth/login")
def login(body: LoginIn, response: Response):
    name = body.username.strip().lower()
    if auth.too_many(name):
        raise HTTPException(429, "로그인 시도가 너무 많아요. 15분 뒤에 다시 해 주세요.")
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.username == name))
    if not u or not auth.check_password(body.password, u.pw_hash):
        auth.note_fail(name)
        raise HTTPException(401, "이메일이나 비밀번호가 맞지 않아요")
    if not u.email_verified:
        raise HTTPException(403, "아직 이메일 확인 전이에요. 가입할 때 받은 메일의 \"이메일 확인\" 버튼을 눌러 주세요.")
    auth.start_session(response, u)
    return user_out(u)


# ----- sign-up with mail confirmation, password reset -----
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_mail_sent: dict[str, float] = {}  # "kind:email" -> last send time, to stop mail floods


def _mail_ok(email: str, kind: str) -> None:
    key = kind + ":" + email
    if time.time() - _mail_sent.get(key, 0) < 60:
        raise HTTPException(429, "메일은 1분에 한 번만 보낼 수 있어요. 잠시 뒤에 다시 해 주세요.")
    _mail_sent[key] = time.time()


def _new_link(db, user: User, kind: str, path: str, ttl: timedelta) -> str:
    db.query(EmailToken).filter(EmailToken.user_id == user.id, EmailToken.kind == kind).delete()  # older links stop working
    token = secrets.token_urlsafe(32)
    db.add(EmailToken(token_hash=hashlib.sha256(token.encode()).hexdigest(), user_id=user.id, kind=kind, expires_at=now() + ttl))
    db.commit()
    return f"{config.APP_URL}/{path}?token={token}"


def _use_link(db, token: str, kind: str) -> User:
    t = db.get(EmailToken, hashlib.sha256(token.encode()).hexdigest())
    exp = t and (t.expires_at if t.expires_at.tzinfo else t.expires_at.replace(tzinfo=timezone.utc))
    if not t or t.kind != kind or exp < now():
        raise HTTPException(400, "링크가 만료됐거나 이미 사용됐어요. 메일을 다시 받아 주세요.")
    u = db.get(User, t.user_id)
    db.delete(t)
    return u


def _send(fn, email: str, name: str, url: str) -> None:
    try:
        fn(email, name, url)
    except Exception as e:
        print("mail failed:", e, flush=True)
        raise HTTPException(502, "메일을 보내지 못했어요. 잠시 뒤에 다시 해 주세요.")


class SignupIn(BaseModel):
    email: str
    name: str
    password: str


@app.post("/api/auth/signup")
def signup(body: SignupIn):
    email, name = body.email.strip().lower(), body.name.strip()
    if not EMAIL_RE.match(email) or len(email) > 254:
        raise HTTPException(400, "이메일 주소를 확인해 주세요")
    if not 1 <= len(name) <= 50:
        raise HTTPException(400, "이름을 입력해 주세요 (50자까지)")
    if not 8 <= len(body.password) <= 200:
        raise HTTPException(400, "비밀번호는 8자 이상으로 해 주세요")
    if config.ALLOWED_EMAILS and email not in config.ALLOWED_EMAILS:
        raise HTTPException(403, "가입할 수 없는 이메일이에요. 관리자에게 문의해 주세요.")
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.username == email))
        if u and u.email_verified:
            raise HTTPException(409, "이미 가입된 이메일이에요. 로그인하거나 비밀번호 찾기를 해 주세요.")
        _mail_ok(email, "verify")
        if u:  # signed up before but never confirmed: take the new name and password
            u.name, u.pw_hash = name, auth.hash_password(body.password)
        else:
            u = User(username=email, name=name, pw_hash=auth.hash_password(body.password), email_verified=False)
            db.add(u)
        db.commit()
        url = _new_link(db, u, "verify", "verify", timedelta(hours=config.VERIFY_HOURS))
    _send(mailer.send_verify, email, name, url)
    return {"ok": True}


class EmailIn(BaseModel):
    email: str


@app.post("/api/auth/resend")
def resend(body: EmailIn):
    """Send the confirmation mail again (answers the same whether or not the address exists)."""
    email = body.email.strip().lower()
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.username == email))
        if u and not u.email_verified:
            _mail_ok(email, "verify")
            url = _new_link(db, u, "verify", "verify", timedelta(hours=config.VERIFY_HOURS))
            _send(mailer.send_verify, email, u.name, url)
    return {"ok": True}


class TokenIn(BaseModel):
    token: str


@app.post("/api/auth/verify")
def verify(body: TokenIn, response: Response):
    with SessionLocal() as db:
        u = _use_link(db, body.token, "verify")
        u.email_verified = True
        db.commit()
    auth.start_session(response, u)  # confirmed: log straight in
    return user_out(u)


@app.post("/api/auth/forgot")
def forgot(body: EmailIn):
    """Mail a reset link. Answers the same whether or not the address is registered."""
    email = body.email.strip().lower()
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.username == email))
        if u:
            _mail_ok(email, "reset")
            url = _new_link(db, u, "reset", "reset", timedelta(minutes=config.RESET_MINUTES))
            _send(mailer.send_reset, email, u.name, url)
    return {"ok": True}


class ResetIn(BaseModel):
    token: str
    password: str


@app.post("/api/auth/reset")
def reset(body: ResetIn, response: Response):
    if not 8 <= len(body.password) <= 200:
        raise HTTPException(400, "비밀번호는 8자 이상으로 해 주세요")
    with SessionLocal() as db:
        u = _use_link(db, body.token, "reset")
        u.pw_hash = auth.hash_password(body.password)
        u.email_verified = True  # opening the mailed link proves the address
        db.query(LoginSession).filter(LoginSession.user_id == u.id).delete()  # log out everywhere else
        db.commit()
    auth.start_session(response, u)
    return user_out(u)


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    auth.end_session(request, response)
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: User = auth.CurrentUser):
    return user_out(user)


class NameIn(BaseModel):
    name: str


@app.patch("/api/auth/me")
def rename(body: NameIn, user: User = auth.CurrentUser):
    name = body.name.strip()
    if not 1 <= len(name) <= 50:
        raise HTTPException(400, "이름을 입력해 주세요 (50자까지)")
    with SessionLocal() as db:
        u = db.get(User, user.id)
        u.name = name
        db.commit()
        return user_out(u)


# ---------- transcription ----------
@app.post("/api/transcribe")
async def transcribe(audio: UploadFile = File(...), lang: str = Form("auto"), prev: str = Form(""), user: User = auth.CurrentUser):
    data = await audio.read()
    if not 0 < len(data) <= config.MAX_CHUNK_BYTES:
        raise HTTPException(400, "소리 조각 크기가 맞지 않아요")
    try:
        from starlette.concurrency import run_in_threadpool
        text = await run_in_threadpool(ai.transcribe, data, audio.content_type or "audio/webm", lang, prev)
    except Exception as e:
        raise HTTPException(502, f"받아쓰기 실패: {str(e)[:200]}")
    return {"text": text}


# ---------- explanation + history ----------
def _search_text(d: dict) -> str:
    parts = [d.get("title", "")]
    parts += [s.get("orig", "") + " " + s.get("ko", "") for s in d.get("sentences", [])]
    parts += [v.get("word", "") + " " + v.get("meaning", "") for v in d.get("vocab", [])]
    parts += [g.get("pattern", "") for g in d.get("grammar", [])]
    return "\n".join(parts).lower()


def _iso(dt) -> str:
    """SQLite returns naive datetimes; they are stored in UTC"""
    return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).isoformat()


def _out(e: Explanation, full: bool = True) -> dict:
    o = {"id": e.id, "created_at": _iso(e.created_at), "lang": e.lang, "title": e.title, "clip_ids": [c.id for c in e.clips]}
    if full:
        o["data"] = e.data
        o["source"] = e.source
    else:
        o["preview"] = " ".join(s.get("orig", "") for s in e.data.get("sentences", [])[:2])[:120]
        o["vocab_count"] = len(e.data.get("vocab", []))
    return o


@app.post("/api/explain")
async def explain(payload: str = Form(...), clips: list[UploadFile] = File(default=[]), user: User = auth.CurrentUser):
    """payload: {"context": [str], "lines": [{"id", "text"}]}; clips: audio of those lines, in order."""
    try:
        p = json.loads(payload)
        lines = [{"id": l.get("id"), "text": str(l.get("text", ""))[:2000]} for l in p.get("lines", [])][:40]
        context = [str(c)[:1000] for c in p.get("context", [])][:3]
        levels = {str(k)[:8]: str(v)[:8] for k, v in (p.get("levels") or {}).items() if v}
        levels = {k: v for k, v in levels.items() if v in ai.LEVELS.get(k, ())}
    except Exception:
        raise HTTPException(400, "요청 형식이 맞지 않아요")
    if not lines:
        raise HTTPException(400, "해석할 줄이 없어요")
    audio = []
    if config.SAVE_AUDIO:
        for c in clips[: config.MAX_CLIPS]:
            b = await c.read()
            if 0 < len(b) <= config.MAX_CHUNK_BYTES:
                audio.append((c.content_type or "audio/webm", b))
    try:
        from starlette.concurrency import run_in_threadpool
        d = await run_in_threadpool(ai.explain, context, lines, levels)
    except Exception as e:
        raise HTTPException(502, f"해석 실패: {str(e)[:200]}")

    with SessionLocal() as db:
        # words this user has already met in earlier explanations ("또 나왔어요")
        seen = set()
        for (data,) in db.execute(select(Explanation.data).where(Explanation.user_id == user.id)):
            seen.update(v.get("word", "") for v in (data or {}).get("vocab", []))
        e = Explanation(user_id=user.id, lang=d.get("lang", "other"), title=d.get("title", "")[:200],
                        source={"context": context, "lines": lines}, data=d, search_text=_search_text(d))
        e.clips = [Clip(seq=i, mime=m, audio=b) for i, (m, b) in enumerate(audio)]
        db.add(e)
        db.commit()
        db.refresh(e)
        out = _out(e)
    out["repeats"] = [v["word"] for v in d.get("vocab", []) if v.get("word") in seen]
    return out


@app.get("/api/history")
def history(lang: str = "", q: str = "", before_id: int = 0, limit: int = 30, user: User = auth.CurrentUser):
    with SessionLocal() as db:
        s = select(Explanation).where(Explanation.user_id == user.id)
        if lang:
            s = s.where(Explanation.lang == lang)
        if q.strip():
            s = s.where(Explanation.search_text.contains(q.strip().lower()))
        if before_id:
            s = s.where(Explanation.id < before_id)
        rows = db.scalars(s.order_by(Explanation.id.desc()).limit(min(max(limit, 1), 100))).all()
        return [_out(e, full=False) for e in rows]


def _own(db, eid: int, user: User) -> Explanation:
    e = db.get(Explanation, eid)
    if not e or e.user_id != user.id:
        raise HTTPException(404, "기록을 찾을 수 없어요")
    return e


@app.get("/api/history/{eid}")
def history_one(eid: int, user: User = auth.CurrentUser):
    with SessionLocal() as db:
        return _out(_own(db, eid, user))


@app.delete("/api/history/{eid}")
def history_delete(eid: int, user: User = auth.CurrentUser):
    with SessionLocal() as db:
        db.delete(_own(db, eid, user))
        db.commit()
    return {"ok": True}


@app.get("/api/clips/{cid}")
def clip(cid: int, user: User = auth.CurrentUser):
    with SessionLocal() as db:
        c = db.get(Clip, cid)
        if not c:
            raise HTTPException(404, "원음이 없어요")
        _own(db, c.explanation_id, user)
        return Response(c.audio, media_type=c.mime, headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/notebook")
def notebook(lang: str = "", user: User = auth.CurrentUser):
    """Vocabulary and grammar gathered from all of the user's explanations; repeated items get a count."""
    vocab: dict[str, dict] = {}
    grammar: dict[str, dict] = {}
    with SessionLocal() as db:
        s = select(Explanation).where(Explanation.user_id == user.id)
        if lang:
            s = s.where(Explanation.lang == lang)
        for e in db.scalars(s.order_by(Explanation.id)):
            for v in e.data.get("vocab", []):
                k = e.lang + ":" + v.get("word", "")
                item = vocab.setdefault(k, {**v, "lang": e.lang, "count": 0, "explanations": []})
                item["count"] += 1
                item["last_at"] = _iso(e.created_at)
                item["explanations"].append({"id": e.id, "title": e.title})
            for g in e.data.get("grammar", []):
                k = e.lang + ":" + g.get("pattern", "")
                item = grammar.setdefault(k, {**g, "lang": e.lang, "count": 0, "explanations": []})
                item["count"] += 1
                item["last_at"] = _iso(e.created_at)
                item["explanations"].append({"id": e.id, "title": e.title})
    by_recent = lambda d: sorted(d.values(), key=lambda x: x["last_at"], reverse=True)
    return {"vocab": by_recent(vocab), "grammar": by_recent(grammar)}


# ---------- AI voice ----------
class TtsIn(BaseModel):
    text: str


@app.post("/api/tts")
def tts(body: TtsIn, user: User = auth.CurrentUser):
    text = body.text.strip()[:600]
    if not text:
        raise HTTPException(400, "읽을 글이 없어요")
    try:
        return Response(ai.tts(text), media_type="audio/mpeg", headers={"Cache-Control": "private, max-age=86400"})
    except Exception as e:
        raise HTTPException(502, f"음성 만들기 실패: {str(e)[:200]}")


# ---------- 대화 연습 ----------
def _today_start_utc():
    from zoneinfo import ZoneInfo
    kst = ZoneInfo("Asia/Seoul")
    from datetime import datetime as _dt
    d = _dt.now(kst).replace(hour=0, minute=0, second=0, microsecond=0)
    return d.astimezone(timezone.utc)


def _used_today(db, user: User) -> int:
    """Seconds used today; a session that never reported its end counts up to the session cap."""
    total = 0
    t_now = now()
    for u in db.scalars(select(TalkUsage).where(TalkUsage.user_id == user.id, TalkUsage.started_at >= _today_start_utc())):
        if u.ended_at:
            total += u.seconds
        else:
            st = u.started_at if u.started_at.tzinfo else u.started_at.replace(tzinfo=timezone.utc)
            total += min(int((t_now - st).total_seconds()), config.TALK_SESSION_MIN * 60)
    return total


def _left(db, user: User) -> int:
    if config.TALK_DAILY_MIN <= 0:
        return config.TALK_SESSION_MIN * 60
    return max(0, config.TALK_DAILY_MIN * 60 - _used_today(db, user))


@app.get("/api/talk/status")
def talk_status(user: User = auth.CurrentUser):
    with SessionLocal() as db:
        return {"daily_min": config.TALK_DAILY_MIN, "left_sec": _left(db, user), "session_min": config.TALK_SESSION_MIN,
                "gemini": bool(config.GEMINI_API_KEY), "openai": bool(config.OPENAI_API_KEY)}


class TalkStart(BaseModel):
    provider: str = "gemini"
    lang: str = "en"
    level: str = ""
    scene: str = "free"
    custom: str = ""
    material: str = "none"  # none | recent | notebook


@app.post("/api/talk/start")
def talk_start(b: TalkStart, user: User = auth.CurrentUser):
    if b.provider not in talk.PROVIDERS:
        raise HTTPException(400, "AI 종류가 맞지 않아요")
    if b.lang not in talk.LANG_NAMES:
        raise HTTPException(400, "언어가 맞지 않아요")
    level = b.level if b.level in ai.LEVELS.get(b.lang, ()) else ""
    kind, model_fn = talk.PROVIDERS[b.provider]
    with SessionLocal() as db:
        left = _left(db, user)
        if left < 30:
            raise HTTPException(429, f"오늘 대화 연습 시간({config.TALK_DAILY_MIN}분)을 다 썼어요. 내일 다시 해 주세요.")
        material = ""
        if b.material in ("recent", "notebook"):
            n = 5 if b.material == "recent" else 40
            rows = db.scalars(select(Explanation.data).where(Explanation.user_id == user.id, Explanation.lang == b.lang)
                              .order_by(Explanation.id.desc()).limit(n)).all()
            material = talk.material_from([r or {} for r in rows], b.lang)
        instr = talk.instructions(b.lang, level, b.scene, b.custom.strip()[:300], material)
        seconds = min(left, config.TALK_SESSION_MIN * 60)
        try:
            conn = talk.mint(kind, model_fn(), b.lang, instr, seconds)
        except Exception as e:
            raise HTTPException(502, f"대화 연결 준비 실패: {str(e)[:200]}")
        u = TalkUsage(user_id=user.id, provider=b.provider)
        db.add(u)
        db.commit()
        return {**conn, "usage_id": u.id, "seconds": seconds, "has_material": bool(material)}


class TalkLine(BaseModel):
    role: str
    text: str


class TalkEnd(BaseModel):
    seconds: int = 0
    lang: str = "en"
    level: str = ""
    transcript: list[TalkLine] = []


@app.post("/api/talk/{usage_id}/end")
async def talk_end(usage_id: int, b: TalkEnd, user: User = auth.CurrentUser):
    with SessionLocal() as db:
        u = db.get(TalkUsage, usage_id)
        if not u or u.user_id != user.id:
            raise HTTPException(404, "대화를 찾을 수 없어요")
        if not u.ended_at:
            u.ended_at = now()
            u.seconds = max(0, min(b.seconds, config.TALK_SESSION_MIN * 60 + 60))
            db.commit()
    lines = [{"role": "user" if t.role == "user" else "ai", "text": t.text.strip()[:1000]} for t in b.transcript if t.text.strip()][:300]
    if not any(t["role"] == "user" for t in lines):
        return {"saved": False}
    try:
        from starlette.concurrency import run_in_threadpool
        d = await run_in_threadpool(talk.summarize, b.lang, b.level, lines)
    except Exception as e:
        raise HTTPException(502, f"대화 정리 실패: {str(e)[:200]}")
    d["title"] = "🎙 " + d.get("title", "대화 연습")
    with SessionLocal() as db:
        e = Explanation(user_id=user.id, lang=d.get("lang") or b.lang, title=d["title"][:200],
                        source={"kind": "talk", "transcript": lines}, data=d, search_text=_search_text(d))
        db.add(e)
        db.commit()
        db.refresh(e)
        return {"saved": True, **_out(e)}
