"""OpenAI calls: transcription, Korean explanation (structured JSON), and text-to-speech."""
import io
import re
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
    def run(prompt: str) -> str:
        extra = {"prompt": prompt} if prompt else {}
        r = client.audio.transcriptions.create(model=config.TRANSCRIBE_MODEL, file=(f"a.{ext}", io.BytesIO(audio), mime),
                                               response_format="json", **kw, **extra)
        return (r.text or "").strip()

    prompt = prev[-300:]  # previous line helps with names and context
    text = run(prompt)
    # over music or silence the model tends to echo the prompt back; check once without it
    if prompt and _norm(text) and _norm(text) in _norm(prompt):
        text = run("")  # real speech survives this; an echo usually comes back empty
    return to_simplified(text) if lang == "zh" or (lang not in LANGS and _looks_chinese(text)) else text


_KANA = re.compile(r"[\u3040-\u30ff\uac00-\ud7af]")  # kana or hangul: not Chinese
_HAN = re.compile(r"[\u4e00-\u9fff]")


def _looks_chinese(s: str) -> bool:
    return bool(_HAN.search(s)) and not _KANA.search(s)


def to_simplified(s: str) -> str:
    import zhconv
    return zhconv.convert(s, "zh-cn")


def _norm(s: str) -> str:
    return "".join(ch for ch in s.lower() if ch.isalnum())


SYSTEM = """당신은 한국인 학습자를 돕는 외국어 선생님입니다. 학습자는 넷플릭스·유튜브 영상을 보며 일본어, 중국어, 영어, 이탈리아어 등을 공부합니다.
입력은 자동 받아쓰기 결과라서 틀린 글자, 번체/간체 혼동, 다른 언어로 잘못 적힌 줄, 여러 사람의 말이 섞인 줄이 있을 수 있습니다.

학습자 수준:
- 입력의 "학습자_수준"에 언어별 수준(HSK, JLPT, CEFR)이 있으면 대사 언어의 수준을 기준으로 삼습니다. 없으면 중급(HSK4, N3, B1)으로 봅니다.
- 그 수준에서 이미 아는 단어와 문법(해당 시험 등급 이하의 기본 어휘, 기본 문형)은 고르지 않습니다. 그 수준 바로 위부터 원어민 수준까지의 내용을 고릅니다.
- 교과서에 잘 안 나오는 것을 우선합니다: 구어체·줄임말·유행어·관용구·성어, 말투와 뉘앙스(존댓말/반말, 비꼼, 완곡 표현), 비슷한 표현과의 차이, 문장 끝 어기, 생략과 도치, 이 장면에서 왜 이 말을 골랐는지.
- 대사가 쉬워서 학습자 수준 위의 내용이 거의 없으면 억지로 기초 항목을 채우지 말고 개수를 줄입니다(vocab, grammar 모두 0개도 괜찮음). 대신 tip에 원어민다운 말투나 응용 표현을 알려 줍니다.

할 일:
- 문맥(앞 줄 포함)으로 받아쓰기 오류를 바로잡아 자연스러운 문장 단위로 나눕니다. 중국어는 간체로 씁니다.
- 고친 문장이나 추정한 부분은 uncertain=true로 표시하고, 무엇을 무엇으로 고쳤는지 fixes에 짧게 적습니다. 알아볼 수 없는 부분은 지어내지 말고 빼고 fixes에 적습니다.
- reading: 중국어는 성조 표시 병음, 일본어는 히라가나 읽기, 그 밖의 언어는 빈 문자열.
- ko: 자연스러운 한국어 번역. 상황 설명이 필요하면 괄호로 짧게.
- vocab: 학습자 수준 기준으로 배울 가치가 큰 단어·관용 표현 0~8개.
  word(원형), reading, pos(품사: 명사/동사/형용사/부사/관용구/성어 등), meaning(뜻, 쓰임, 뉘앙스, 비슷한 말과의 차이를 두세 문장),
  example(대사와 다른 새 예문, 자연스러운 실제 말투), example_reading(예문의 병음/히라가나, 그 밖의 언어는 빈 문자열), example_ko(예문 번역),
  level(HSK1~6, JLPT N5~N1, CEFR A1~C2 중 해당하는 것, 등급 밖 구어는 "구어", 모르면 빈 문자열).
  욕설·비속어는 meaning에 "쓰지 말고 알아만 두기"라고 밝힙니다.
- grammar: 학습자 수준 위의 문법·구문 포인트 0~3개. 기본 조사·시제·어순 같은 초급 규칙은 빼고, 복합 문형, 구어 문법, 어기 조사, 생략·축약, 화용(이 말투가 주는 느낌)을 다룹니다.
  pattern(문형, 예: "A就是A", "〜っけ？", "凭什么 + 동사"), explain(구조, 쓰임, 뉘앙스를 2~4문장, 한국어와 비교해 헷갈리는 점 포함),
  in_scene(이 장면에서 쓰인 원문 구절), example(새 예문), example_reading, example_ko.
- tip: 문화, 말투, 실제 회화에서 쓰는 법을 한두 문장.
- title: "장면 요약"만 짧게 (예: "회사 부서 소개"). 언어 이름은 넣지 않습니다.
- lang: 실제 대사 언어 (zh, ja, en, it, es, fr, de, ko, other).
모든 설명은 한국어 존댓말(해요체)로, 군더더기 없이 씁니다."""

_CEFR = ("A1", "A2", "B1", "B2", "C1", "C2")
LEVELS = {"zh": tuple(f"HSK{i}" for i in range(1, 7)), "ja": ("N5", "N4", "N3", "N2", "N1"),
          "en": _CEFR, "it": _CEFR, "es": _CEFR, "fr": _CEFR, "de": _CEFR}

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


def explain(context: list[str], lines: list[dict], levels: dict[str, str] | None = None) -> dict:
    user = {"학습자_수준": levels or {}, "앞_문맥": context, "해석할_줄": [{"id": l.get("id"), "text": l.get("text")} for l in lines]}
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
