# 영상으로 외국어 공부

넷플릭스·유튜브를 보며 들리는 외국어를 받아쓰고, 고른 줄을 AI가 한국어로 해석해 주는 웹앱이에요. 가족끼리 쓰는 용도예요.

- **받아쓰기**: 크롬·엣지에서 영상 탭의 소리를 공유하면, 말이 끊길 때마다 받아쓴 줄이 쌓여요.
- **해석 요청**: 고른 줄을 원문·읽기·번역, 📘 핵심 단어, 📐 문법 포인트로 설명해요. 해석과 원음은 개인 학습 기록에 저장돼요.
- **🪟 작은 창**: 받아쓰기 화면을 영상 위에 작게 띄워요 (Document Picture-in-Picture, 확장 프로그램 불필요).
- **학습 기록 / 단어·문법 노트**: 검색, 언어 필터, 🔊 AI 음성, ▶ 원음, 두 번 이상 나온 단어 표시.

## 구성

| 부분 | 기술 | 배포 |
|---|---|---|
| frontend | Vite + React + TypeScript | Vercel (`/api`는 Railway로 전달) |
| backend | FastAPI + SQLAlchemy | Railway |
| DB | PostgreSQL (로컬은 SQLite) | Railway |
| AI | OpenAI: 받아쓰기 `gpt-4o-mini-transcribe`, 해석 `gpt-5.5`, 음성 `gpt-4o-mini-tts` | |

## 로컬 실행

```bash
# backend (http://127.0.0.1:8010)
cd backend
cp .env.example .env        # OPENAI_API_KEY 넣기
uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r requirements.txt
.venv/bin/python -m app.manage add <아이디> <이름>     # 계정 만들기 (비밀번호는 직접 입력)
.venv/bin/uvicorn app.main:app --port 8010 --reload

# frontend (http://localhost:5180)
cd frontend
npm install
npm run dev
```

## 계정과 회원가입

- **회원가입**: 이메일, 이름, 비밀번호를 넣으면 그 주소로 확인 메일이 가요. 메일의 "이메일 확인" 버튼을 누르면 가입이 끝나고 바로 로그인돼요 (링크 24시간).
- **비밀번호 찾기**: 이메일로 재설정 링크가 가요 (30분, 한 번만). 바꾸면 다른 기기의 로그인은 풀려요.
- 메일은 `.env`의 SMTP 계정(예: Gmail 앱 비밀번호)으로 보내요. 받는 사람은 아무 메일 주소나 쓸 수 있어요.
- `ALLOWED_EMAILS`에 주소를 적으면 그 주소만 가입할 수 있어요.
- 관리자가 직접 만들 때: `python -m app.manage add | passwd | list | remove`
Railway DB에 대고 하려면 `DATABASE_URL`을 Railway 주소로 지정해서 실행해요.

## 원음 저장

`SAVE_AUDIO=1`이면 해석한 줄의 원음을 DB에 저장해요. 가족끼리 쓰는 동안만 켜 두고, 사용 범위가 넓어지면 저작권 때문에 다시 정해요.
