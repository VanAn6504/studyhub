"""Run once with python -m app.bootstrap_admin. Never promote an existing user."""
import os
from getpass import getpass
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.db import get_engine
from app.models import User
from app.schemas import RegisterInput
from app.security import hash_password


def main():
    email = os.environ.get('BOOTSTRAP_ADMIN_EMAIL', 'admin@example.com')
    password = os.environ.get('BOOTSTRAP_ADMIN_PASSWORD') or getpass('Admin password: ')
    account = RegisterInput(email=email, password=password, display_name='Quản trị viên')
    with Session(get_engine()) as db:
        db.execute(text('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE'))
        if db.scalar(select(User.id).where((User.role == 'admin') | (User.email == account.email))):
            raise SystemExit('Admin exists or email unavailable')
        user = User(email=str(account.email), display_name=account.display_name,
                    role='admin', password_hash=hash_password(password))
        db.add(user)
        db.flush()
        db.execute(text("insert into admin_events(actor,action,target,reason) values (:id,'Khởi tạo quản trị viên',:target,'Thiết lập ban đầu')"),
                   dict(id=user.id, target=str(user.id)))
        db.commit()


if __name__ == '__main__':
    main()
