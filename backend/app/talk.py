"""대화 연습: realtime voice conversation with Gemini Live or OpenAI Realtime.

The browser talks to the provider directly; this server only
- builds the teacher instructions (language, level, situation, the user's saved study material),
- mints a short-lived token so the real API keys never leave the server,
- keeps the daily time limit, and
- turns the finished transcript into a study note saved with the user's history.
"""
import json
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

from . import ai, config

LANG_NAMES = {"zh": "중국어(보통화, 간체)", "en": "영어", "ja": "일본어", "it": "이탈리아어", "es": "스페인어", "fr": "프랑스어", "de": "독일어"}
GEMINI_LANG_CODES = {"zh": "cmn-CN", "en": "en-US", "ja": "ja-JP", "it": "it-IT", "es": "es-ES", "fr": "fr-FR", "de": "de-DE"}

SCENES = {
    "free": "자유 대화. 학습자의 하루, 취미, 최근 본 영상 같은 가벼운 주제로 시작하고 학습자가 고른 주제를 따라갑니다.",
    "restaurant": "역할극: 식당. 당신은 종업원, 학습자는 손님입니다. 자리 안내, 주문, 추천, 계산까지.",
    "travel": "역할극: 여행. 당신은 호텔 직원이나 현지인, 학습자는 여행자입니다. 체크인, 길 묻기, 문제 해결.",
    "shopping": "역할극: 쇼핑. 당신은 점원, 학습자는 손님입니다. 물건 찾기, 크기·색 바꾸기, 가격 흥정, 환불.",
    "work": "역할극: 회사. 당신은 동료나 상사입니다. 자기소개, 회의 일정, 업무 부탁과 거절.",
    "doctor": "역할극: 병원·약국. 당신은 의사나 약사, 학습자는 환자입니다. 증상 설명, 진료, 약 복용법.",
    "review": "복습 퀴즈. 아래 학습 자료의 표현을 하나씩 골라 문제를 냅니다(뜻 묻기, 그 표현으로 문장 만들기, 상황 주고 알맞은 표현 말하기). 학습자의 답을 짧게 평가하고 다음 문제로 넘어갑니다.",
    "listening": "듣기 문제. 학습 자료나 수준에 맞는 짧은 문장·대화를 자연스러운 속도로 들려주고, 무슨 뜻인지 또는 내용에 관한 질문을 합니다. 학습자가 원하면 다시 천천히 말해 줍니다.",
}

PROVIDERS = {
    "gemini": ("gemini", lambda: config.GEMINI_LIVE_MODEL),
    "openai-mini": ("openai", lambda: config.OPENAI_REALTIME_MINI),
    # the full gpt-realtime model was removed (3-5x the cost); add it back here and in Talk.tsx if Gemini disappoints
}


def instructions(lang: str, level: str, scene: str, custom: str, material: str) -> str:
    name = LANG_NAMES.get(lang, "외국어")
    lv = level or "중급"
    parts = [
        f"당신은 한국인 학습자의 {name} 회화 선생님이자 대화 상대입니다. 학습자 수준: {lv}.",
        f"- 대화는 {name}로만 합니다. 학습자가 한국어로 물어보거나 막히면 한국어로 아주 짧게 도와준 뒤 바로 {name}로 돌아갑니다.",
        f"- 학습자 수준({lv})에 맞춰 말하는 속도, 단어, 문장 길이를 조절합니다. 너무 쉽게만 말하지 말고 수준보다 조금 높은 표현을 자연스럽게 섞습니다.",
        "- 한 번에 1~3문장으로 짧게 말하고, 끝에 질문을 던져 학습자가 많이 말하게 합니다.",
        "- 학습자의 말이 틀리거나 어색하면 대화 흐름을 깨지 말고 자연스러운 표현으로 한 번 바꿔 말해 줍니다(리캐스트). 꼭 필요할 때만 짧게 설명합니다.",
        "- 실제 원어민처럼 구어체로, 감정과 억양을 살려 말합니다.",
        f"상황: {SCENES.get(scene, SCENES['free'])}",
    ]
    if custom:
        parts.append(f"학습자가 원하는 주제/상황: {custom}")
    if material:
        parts.append("학습자가 최근 영상으로 공부한 자료입니다. 이 표현들을 대화 속에 자연스럽게 등장시키고, 학습자가 직접 써 보도록 유도하세요:\n" + material)
    parts.append(f"첫 마디는 당신이 먼저, 상황에 맞게 {name}로 짧게 인사하며 시작하세요.")
    return "\n".join(parts)


def material_from(explanations: list[dict], lang: str, limit_chars: int = 3000) -> str:
    """Saved explanations (data dicts, newest first) of this language -> a compact study list."""
    lines, vocab, grammar = [], [], []
    for d in explanations:
        if d.get("lang") != lang:
            continue
        for s in d.get("sentences", [])[:3]:
            if s.get("orig"):
                lines.append(f"{s['orig']} ({s.get('ko', '')})")
        for v in d.get("vocab", []):
            if v.get("word"):
                vocab.append(f"{v['word']}: {v.get('meaning', '')[:60]}")
        for g in d.get("grammar", []):
            if g.get("pattern"):
                grammar.append(g["pattern"])
    out = []
    if vocab:
        out.append("단어·표현: " + " / ".join(dict.fromkeys(vocab)))
    if grammar:
        out.append("문법: " + " / ".join(dict.fromkeys(grammar)))
    if lines:
        out.append("본 장면의 대사: " + " / ".join(lines[:12]))
    return "\n".join(out)[:limit_chars]


def mint(provider: str, model: str, lang: str, instr: str, seconds_left: int) -> dict:
    """A short-lived credential and the connection settings for the browser."""
    if provider == "gemini":
        if not config.GEMINI_API_KEY:
            raise RuntimeError("GEMINI_API_KEY가 설정되지 않았어요")
        t = datetime.now(timezone.utc)
        body = {
            "uses": 1,
            "expireTime": (t + timedelta(seconds=seconds_left + 60)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "newSessionExpireTime": (t + timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        req = urllib.request.Request(f"https://generativelanguage.googleapis.com/{config.GEMINI_TOKEN_API}/auth_tokens",
                                     data=json.dumps(body).encode(), method="POST",
                                     headers={"x-goog-api-key": config.GEMINI_API_KEY, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                token = json.loads(resp.read())["name"]
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"Gemini 토큰 발급 실패 ({e.code}): {e.read()[:200].decode(errors='replace')}")
        url = ("wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage."
               f"{config.GEMINI_TOKEN_API}.GenerativeService.BidiGenerateContentConstrained?access_token={token}")
        setup = {
            "model": f"models/{model}",
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}},
                                 **({"languageCode": GEMINI_LANG_CODES[lang]} if lang in GEMINI_LANG_CODES else {})},
            },
            "systemInstruction": {"parts": [{"text": instr}]},
            "inputAudioTranscription": {},
            "outputAudioTranscription": {},
            "realtimeInputConfig": {"automaticActivityDetection": {"silenceDurationMs": 700}},
            "contextWindowCompression": {"slidingWindow": {}},
        }
        return {"provider": "gemini", "url": url, "setup": setup}

    r = ai.client.realtime.client_secrets.create(
        expires_after={"anchor": "created_at", "seconds": 120},
        session={
            "type": "realtime", "model": model, "instructions": instr,
            "audio": {
                "input": {"transcription": {"model": config.TRANSCRIBE_MODEL, **({"language": lang} if lang in LANG_NAMES else {})},
                          "turn_detection": {"type": "semantic_vad"}},
                "output": {"voice": "marin"},
            },
        },
    )
    return {"provider": "openai", "key": r.value, "url": "https://api.openai.com/v1/realtime/calls"}


SUMMARY_SYSTEM = """당신은 한국인 학습자의 외국어 회화 선생님입니다. 아래는 학습자(나)와 AI 대화 상대의 음성 대화를 자동으로 받아 적은 기록입니다. 받아쓰기라서 틀린 글자가 있을 수 있습니다.
대화가 끝났으니 복습 노트를 만듭니다. 학습자 수준(입력의 "수준")을 기준으로, 이미 아는 쉬운 내용은 빼고 실제로 도움이 되는 것만 고릅니다.

- title: 대화 주제를 짧게 (예: "식당에서 주문하기").
- lang: 대화 언어 코드.
- sentences: 학습자가 한 말 중 고칠 가치가 있는 문장 2~8개. orig에는 "자연스럽게 고친 문장", reading에는 병음/히라가나(그 밖의 언어는 빈 문자열), ko에는 번역. 원래 학습자가 한 말이 크게 달랐으면 uncertain=true.
- fixes: 학습자가 한 말 → 고친 말, 그리고 왜 그런지를 한 줄씩. 틀린 게 없으면 빈 문자열.
- vocab: 대화에 나왔거나 학습자가 쓰면 좋았을 표현 3~8개 (형식은 학습 노트와 같음).
- grammar: 학습자가 틀렸거나 앞으로 써 보면 좋을 문형 0~3개.
- tip: 오늘 대화에 대한 짧은 총평과 다음에 연습할 점 (한두 문장, 칭찬 포함).
모든 설명은 한국어 존댓말(해요체)로, 군더더기 없이 씁니다."""


def summarize(lang: str, level: str, transcript: list[dict]) -> dict:
    convo = [{"who": "나" if t.get("role") == "user" else "AI", "text": t.get("text", "")} for t in transcript]
    user = {"언어": lang, "수준": level or "모름", "대화": convo}
    kw = {}
    if config.EXPLAIN_REASONING and config.EXPLAIN_MODEL.startswith(("gpt-5", "o")):
        kw["reasoning_effort"] = config.EXPLAIN_REASONING
    r = ai.client.chat.completions.create(
        model=config.EXPLAIN_MODEL,
        messages=[{"role": "system", "content": SUMMARY_SYSTEM}, {"role": "user", "content": json.dumps(user, ensure_ascii=False)}],
        response_format={"type": "json_schema", "json_schema": {"name": "explanation", "strict": True, "schema": ai.SCHEMA}},
        **kw,
    )
    return json.loads(r.choices[0].message.content)
