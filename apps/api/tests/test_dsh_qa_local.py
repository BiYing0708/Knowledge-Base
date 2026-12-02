import asyncio
import json
import os
import shutil
import subprocess
from pathlib import Path

import httpx
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from sag_api.core.config import settings
from sag_api.core.db import get_session
from sag_api.db.base import Base
from sag_api.db.models import User
from sag_api.services import qa_local
from tests.test_dsh_aim_qa_roundtrip import loopback_origin


async def test_native_local_profile_and_http_scope(tmp_path, monkeypatch):
    from sag_api.main import app

    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path.as_posix()}/qa.db")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with sessions() as session:
        session.add(User(name="Local reader", email="", password_hash="unused"))
        await session.commit()

    async def local_db():
        async with sessions() as session:
            yield session

    path = tmp_path / "dsh-qa.json"
    monkeypatch.setattr(settings, "auth_mode", "local")
    monkeypatch.setattr(settings, "dsh_qa_profile", str(path))
    monkeypatch.setattr(qa_local, "SessionLocal", sessions)
    monkeypatch.setitem(app.dependency_overrides, get_session, local_db)
    try:
        async with loopback_origin(app) as url:
            monkeypatch.setattr(settings, "dsh_public_url", url)
            async with app.router.lifespan_context(app), httpx.AsyncClient(base_url=url, trust_env=False) as http:
                async with asyncio.timeout(10):
                    while not path.exists():
                        await asyncio.sleep(0.02)
                http.headers["authorization"] = "Bearer " + json.loads(path.read_text())["credential"]
                plan = "/api/v1/agents/default/qa/plan"
                body = {"query": "现在几点？"}
                response = await http.post(plan, json=body)
                assert response.status_code == 200, response.text
                assert response.json()["initial_tool_choice"]["function"]["name"] == "get_time"
                assert (await http.get("/api/v1/auth/me")).status_code == 401
                assert (await http.post(plan, json=body, headers={"origin": url})).status_code == 401

                # Optional release gate. Exercise the actual installed host and local capability.
                if archive := os.environ.get("DSH_QA_TEST_ARCHIVE"):
                    script = Path(__file__).resolve().parents[3] / "integrations/dsh-aim-qa/scripts/check-host.mjs"
                    env = {**os.environ, "AIM_QA_PROFILE": str(path)}
                    env.pop("AIM_QA_TOKEN", None)
                    env.pop("AIM_QA_BASE_URL", None)
                    result = await asyncio.to_thread(subprocess.run, [
                        shutil.which("node") or "node", str(script), archive, "--live",
                    ], env=env, capture_output=True, encoding="utf-8", timeout=150)
                    assert result.returncode == 0, result.stderr
                    assert json.loads(result.stdout)["nativeToolResult"] is True
                monkeypatch.setattr(settings, "auth_mode", "password")
                assert (await http.post(plan, json=body)).status_code == 401
                monkeypatch.setattr(settings, "auth_mode", "local")
                async with sessions() as session:
                    session.add(User(name="Second reader", email="second@example.test", password_hash="unused"))
                    await session.commit()
                    assert not await qa_local.publish(session, tmp_path / "other.json")
                assert (await http.post(plan, json=body)).status_code == 401
    finally:
        await engine.dispose()
