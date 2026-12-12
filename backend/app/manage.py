"""Account management from the terminal (there is no sign-up page; family accounts are created here).

  python -m app.manage add <username> <이름> [--admin]   # asks for the password
  python -m app.manage passwd <username>                 # change a password
  python -m app.manage list
  python -m app.manage remove <username>

Against Railway: run with DATABASE_URL set to the Railway database URL.
"""
import getpass
import sys

from sqlalchemy import select

from .auth import hash_password
from .db import SessionLocal, User, init_db


def ask_pw() -> str:
    while True:
        a = getpass.getpass("비밀번호 (8자 이상): ")
        if len(a) < 8:
            print("8자 이상으로 해 주세요.")
            continue
        if a != getpass.getpass("한 번 더: "):
            print("두 번 입력한 값이 달라요.")
            continue
        return a


def main(argv: list[str]) -> None:
    init_db()
    if not argv:
        print(__doc__)
        return
    cmd, args = argv[0], argv[1:]
    with SessionLocal() as db:
        if cmd == "add" and len(args) >= 2:
            username = args[0].strip().lower()
            if db.scalar(select(User).where(User.username == username)):
                sys.exit(f"이미 있는 아이디예요: {username}")
            db.add(User(username=username, name=args[1], pw_hash=hash_password(ask_pw()), is_admin="--admin" in args))
            db.commit()
            print(f"만들었어요: {username} ({args[1]})")
        elif cmd == "passwd" and args:
            u = db.scalar(select(User).where(User.username == args[0].lower()))
            if not u:
                sys.exit("그런 아이디가 없어요")
            u.pw_hash = hash_password(ask_pw())
            db.commit()
            print("비밀번호를 바꿨어요")
        elif cmd == "list":
            for u in db.scalars(select(User).order_by(User.id)):
                print(f"{u.id:3} {u.username:20} {u.name:12} {'관리자' if u.is_admin else ''}  최근 로그인: {u.last_login_at or '-'}")
        elif cmd == "remove" and args:
            u = db.scalar(select(User).where(User.username == args[0].lower()))
            if not u:
                sys.exit("그런 아이디가 없어요")
            db.delete(u)
            db.commit()
            print(f"지웠어요: {args[0]} (그 사람의 학습 기록도 함께 지워져요)")
        else:
            print(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
