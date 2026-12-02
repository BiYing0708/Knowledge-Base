"""A short-lived, file-delivered capability for native QA on the same computer."""

import asyncio
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

import jwt
from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from sag_api.core.config import settings
from sag_api.core.db import SessionLocal, get_session
from sag_api.core.deps import _get_bearer_token, get_current_user
from sag_api.core.errors import AuthError
from sag_api.core.logging import get_logger
from sag_api.db.models import User
from sag_api.services.dsh_integration_service import _replace_connection_file

AUDIENCE = "aim-local-dsh-qa-v1"
PREFIX = "aim_qa_local."
LOOPBACK = {"127.0.0.1", "::1", "localhost"}
log = get_logger("qa-local")


def profile_path() -> Path:
    if settings.dsh_qa_profile:
        return Path(settings.dsh_qa_profile).expanduser()
    if sys.platform == "win32":
        root = Path(os.environ.get("APPDATA") or Path.home() / "AppData/Roaming")
    elif sys.platform == "darwin":
        root = Path.home() / "Library/Application Support"
    else:
        root = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return root / "AIM" / "dsh-qa.json"


async def sole_user(session: AsyncSession) -> User | None:
    users = (await session.scalars(select(User).where(User.is_active.is_(True)).limit(2))).all()
    return users[0] if len(users) == 1 else None


async def publish(session: AsyncSession, path: Path) -> bool:
    base = settings.dsh_public_url.rstrip("/")
    if not settings.dsh_local_qa_enabled or settings.auth_mode != "local" or urlsplit(base).hostname not in LOOPBACK:
        return False
    user = await sole_user(session)
    if user is None:
        return False
    now = datetime.now(UTC)
    token = jwt.encode(
        {"sub": user.id, "aud": AUDIENCE, "iat": now, "exp": now + timedelta(hours=1), "base": base},
        settings.secret_key, algorithm="HS256",
    )
    await asyncio.to_thread(_replace_connection_file, path, {
        "version": 1, "baseUrl": base, "credential": PREFIX + token,
    })
    return True


async def refresh_local_profile() -> None:
    while (settings.dsh_local_qa_enabled and settings.auth_mode == "local"
           and urlsplit(settings.dsh_public_url).hostname in LOOPBACK):
        try:
            async with SessionLocal() as session:
                ready = await publish(session, profile_path())
        except Exception as error:
            log.warning("DSH 本机问答连接文件更新失败 (%s)", type(error).__name__)
            ready = False
        await asyncio.sleep(1200 if ready else 15)


async def qa_user(
    request: Request, token: str = Depends(_get_bearer_token), session: AsyncSession = Depends(get_session),
) -> User:
    if not token.startswith(PREFIX):
        return await get_current_user(request, token, session)
    if (not settings.dsh_local_qa_enabled or settings.auth_mode != "local"
            or request.client is None or request.client.host not in LOOPBACK
            or request.url.hostname not in LOOPBACK or request.headers.get("origin") is not None
            or any(k in request.headers for k in ("forwarded", "x-forwarded-for", "x-forwarded-host"))):
        raise AuthError("本机问答凭据只支持本机直连")
    try:
        claims = jwt.decode(token[len(PREFIX):], settings.secret_key, algorithms=["HS256"],
                            audience=AUDIENCE, options={"require": ["sub", "aud", "exp", "iat", "base"]})
    except jwt.PyJWTError as error:
        raise AuthError("本机问答凭据无效或已到期") from error
    user = await sole_user(session)
    if user is None or claims["sub"] != user.id or claims["base"] != settings.dsh_public_url.rstrip("/"):
        raise AuthError("本机 AIM 身份已变更")
    return user
