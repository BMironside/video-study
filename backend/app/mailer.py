"""Send sign-up confirmation and password-reset mails.

Brevo HTTPS API when BREVO_API_KEY is set (works where SMTP ports are blocked, e.g. Railway),
otherwise SMTP (SSL on 465, STARTTLS otherwise). Without either, links go to the server log.
"""
import html
import json
import urllib.error
import urllib.request
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

from . import config


SENDER_NAME = "영상으로 외국어 공부"


def _send_brevo(to: str, subject: str, text: str, html_body: str) -> None:
    body = {"sender": {"name": SENDER_NAME, "email": config.MAIL_FROM}, "to": [{"email": to}],
            "subject": subject, "htmlContent": html_body, "textContent": text}
    r = urllib.request.Request("https://api.brevo.com/v3/smtp/email", data=json.dumps(body).encode(), method="POST",
                               headers={"api-key": config.BREVO_API_KEY, "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            resp.read()
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Brevo {e.code}: {e.read().decode(errors='replace')[:300]}")


def _send(to: str, subject: str, text: str, html_body: str) -> None:
    if config.BREVO_API_KEY:
        return _send_brevo(to, subject, text, html_body)
    if not config.SMTP_HOST:
        print(f"[mail not configured] to={to} subject={subject}\n{text}", flush=True)
        return
    m = EmailMessage()
    m["From"] = formataddr((SENDER_NAME, config.MAIL_FROM))
    m["To"] = to
    m["Subject"] = subject
    m.set_content(text)
    m.add_alternative(html_body, subtype="html")
    ctx = ssl.create_default_context()
    if config.SMTP_PORT == 465:
        with smtplib.SMTP_SSL(config.SMTP_HOST, config.SMTP_PORT, context=ctx, timeout=20) as s:
            s.login(config.SMTP_USER, config.SMTP_PASSWORD)
            s.send_message(m)
    else:
        with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=20) as s:
            s.starttls(context=ctx)
            s.login(config.SMTP_USER, config.SMTP_PASSWORD)
            s.send_message(m)


def _page(name: str, lead: str, button: str, url: str, note: str) -> str:
    n, u = html.escape(name), html.escape(url, quote=True)
    return f"""<div style="font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#222">
<h2 style="margin:0 0 16px;font-size:20px">영상으로 외국어 공부</h2>
<p>{n}님, 안녕하세요.</p><p>{lead}</p>
<p style="margin:28px 0"><a href="{u}" style="background:#ffd54a;color:#1a1620;padding:14px 26px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block">{button}</a></p>
<p style="color:#666;font-size:13px">{note}<br>버튼이 안 눌리면 이 주소를 브라우저에 붙여 넣으세요:<br><span style="word-break:break-all">{u}</span></p>
</div>"""


def send_verify(to: str, name: str, url: str) -> None:
    lead = "가입을 마치려면 아래 버튼을 눌러 이메일 주소를 확인해 주세요."
    note = f"이 링크는 {config.VERIFY_HOURS}시간 동안 쓸 수 있어요. 가입한 적이 없다면 이 메일은 무시하세요."
    _send(to, "[영상 외국어] 이메일 주소를 확인해 주세요", f"{name}님, {lead}\n\n{url}\n\n{note}", _page(name, lead, "이메일 확인", url, note))


def send_reset(to: str, name: str, url: str) -> None:
    lead = "비밀번호를 새로 정하려면 아래 버튼을 눌러 주세요."
    note = f"이 링크는 {config.RESET_MINUTES}분 동안 한 번만 쓸 수 있어요. 요청한 적이 없다면 이 메일은 무시하세요. 비밀번호는 바뀌지 않아요."
    _send(to, "[영상 외국어] 비밀번호 재설정", f"{name}님, {lead}\n\n{url}\n\n{note}", _page(name, lead, "비밀번호 새로 정하기", url, note))
