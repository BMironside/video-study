"""OpenAI calls: transcription, Korean explanation (structured JSON), and text-to-speech."""
import io
import json
from collections import OrderedDict

import openai

from . import config

client = openai.OpenAI(api_key=config.OPENAI_API_KEY or "missing", timeout=120, max_retries=2)

LANGS = {"ja", "zh", "en", "es", "fr", "de", "it", "ko"}


def transcribe(audio: bytes, mime: str, lang: str, prev: str = "") -> str:
    mime = (mime or "audio/webm").split(";")[0]
    ext = {"audio/webm": "webm", "video/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4", "audio/mpeg": "mp3",
           "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav"}.get(mime, "webm")
    kw = {}
    if lang in LANGS:
        kw["language"] = lang
    if prev:
        kw["prompt"] = prev[-300:]  # previous line helps with names and context
    r = client.audio.transcriptions.create(model=config.TRANSCRIBE_MODEL, file=(f"a.{ext}", io.BytesIO(audio), mime),
                                           response_format="json", **kw)
    return (r.text or "").strip()


SYSTEM = """당신은 한국인 학습자를 돕는 외국어 선생님입니다. 학습자는 넷플릭스·유튜브 영상을 보며 일본어, 중국어(HSK5 준비), 영어, 이탈리아어 등을 공부합니다.
입력은 자동 받아쓰기 결과라서 틀린 글자, 번체/간체 혼동, 다른 언어로 잘못 적힌 줄, 여러 사람의 말이 섞인 줄이 있을 수 있습니다.

할 일:
- 문맥(앞 줄 포함)으로 받아쓰기 오류를 바로잡아 자연스러운 문장 단위로 나눕니다. 중국어는 간체로 씁니다.
- 고친 문장이나 추정한 부분은 uncertain=true로 표시하고, 무엇을 무엇으로 고쳤는지 fixes에 짧게 적습니다. 알아볼 수 없는 부분은 지어내지 말고 빼고 fixes에 적습니다.
- reading: 중국어는 성조 표시 병음, 일본어는 히라가나 읽기, 그 밖의 언어는 빈 문자열.
- ko: 자연스러운 한국어 번역. 상황 설명이 필요하면 괄호로 짧게.
- vocab: 이 장면의 핵심 단어·관용 표현 3~8개. 쉬운 기초어(我, 是 등)는 빼고 학습 가치가 큰 것만.
  word(원형), reading, pos(품사: 명사/동사/형용사/부사/관용구 등), meaning(뜻과 쓰임, 한두 문장),
  example(대사와 다른 새 예문, 짧고 자연스럽게), example_reading(예문의 병음/히라가나, 그 밖의 언어는 빈 문자열), example_ko(예문 번역),
  level(HSK1~6, JLPT N5~N1, CEFR A1~C2 중 해당하는 것, 모르면 빈 문자열).
  욕설·비속어는 meaning에 "쓰지 말고 알아만 두기"라고 밝힙니다.
- grammar: 이 장면의 문법 포인트 1~3개. 문형·어순·조사·어미·보어·시제처럼 다른 문장에도 쓸 수 있는 규칙만.
  pattern(문형, 예: "A就是A", "〜っけ？", "凭什么 + 동사"), explain(쉬운 설명 2~3문장, 한국어와 비교해 헷갈리는 점 포함),
  in_scene(이 장면에서 쓰인 원문 구절), example(새 예문), example_reading, example_ko.
- tip: 문화, 말투, 시험에 도움 되는 한두 문장.
- title: "장면 요약"만 짧게 (예: "회사 부서 소개"). 언어 이름은 넣지 않습니다.
- lang: 실제 대사 언어 (zh, ja, en, it, es, fr, de, ko, other).
모든 설명은 한국어 존댓말(해요체)로, 짧고 쉽게 씁니다."""

_S = {"type": "string"}
_V = ["word", "reading", "pos", "meaning", "example", "example_reading", "example_ko", "level"]
_G = ["pattern", "explain", "in_scene", "example", "example_reading", "example_ko"]
SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["title", "lang", "sentences", "vocab", "grammar", "tip", "fixes"],
    "properties": {
        "title": _S,
        "lang": {"type": "string", "enum": ["zh", "ja", "en", "it", "es", "fr", "de", "ko", "other"]},
        "sentences": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["orig", "reading", "ko", "uncertain"],
            "properties": {"orig": _S, "reading": _S, "ko": _S, "uncertain": {"type": "boolean"}}}},
        "vocab": {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": _V, "properties": {k: _S for k in _V}}},
        "grammar": {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": _G, "properties": {k: _S for k in _G}}},
        "tip": _S,
        "fixes": _S,
    },
}


def explain(context: list[str], lines: list[dict]) -> dict:
    user = {"앞_문맥": context, "해석할_줄": [{"id": l.get("id"), "text": l.get("text")} for l in lines]}
    kw = {}
    if config.EXPLAIN_REASONING and config.EXPLAIN_MODEL.startswith(("gpt-5", "o")):
        kw["reasoning_effort"] = config.EXPLAIN_REASONING
    r = client.chat.completions.create(
        model=config.EXPLAIN_MODEL,
        messages=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": json.dumps(user, ensure_ascii=False)}],
        response_format={"type": "json_schema", "json_schema": {"name": "explanation", "strict": True, "schema": SCHEMA}},
        **kw,
    )
    return json.loads(r.choices[0].message.content)


_tts_cache: "OrderedDict[str, bytes]" = OrderedDict()


def tts(text: str) -> bytes:
    """mp3 of the text; the language is picked up by the model from the text itself. Speed is set in the browser."""
    key = text
    if key in _tts_cache:
        _tts_cache.move_to_end(key)
        return _tts_cache[key]
    r = client.audio.speech.create(model=config.TTS_MODEL, voice=config.TTS_VOICE, input=text, response_format="mp3",
                                   instructions="Read this line naturally and clearly for a language learner, in the language it is written in.")
    audio = r.read()
    _tts_cache[key] = audio
    if len(_tts_cache) > 500:
        _tts_cache.popitem(last=False)
    return audio
