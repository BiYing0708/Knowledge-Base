"""Run the distributed JS client and QA loop against the live HTTP routes.

SQLite publication state, AIM authentication, tool dispatch, citation calculation,
and the in-process MCP protocol are real. Model choices, retrieval ranking and
upstream web responses are deterministic fixtures and require no external service.
"""

import asyncio
import json
import os
import shutil
import socket
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
import uvicorn
from mcp.server.fastmcp import FastMCP
from mcp.shared.memory import create_connected_server_and_client_session

from sag_agent import ModelChunk, ToolCall
from sag_api.core.config import settings
from sag_api.sag import RetrievedSection, SearchOutcome
from sag_api.sag.dto import SourceGraphInfo
from sag_api.tools import builtin
from sag_api.tools import mcp as mcp_module


@asynccontextmanager
async def loopback_origin(app):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        sock.listen()
        server = uvicorn.Server(uvicorn.Config(app, lifespan="off", access_log=False, log_level="warning"))
        serving = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(10):
                while not server.started:
                    if serving.done():
                        await serving
                        raise RuntimeError("Uvicorn exited before startup")
                    await asyncio.sleep(0.01)
            yield f"http://127.0.0.1:{sock.getsockname()[1]}"
        finally:
            server.should_exit = True
            await serving


async def test_dsh_aim_qa_http_roundtrip(publication_source, monkeypatch):
    from sag_api.main import app

    node = shutil.which("node")
    if not node:
        pytest.skip("The DSH integration requires Node.js")
    source = await publication_source("验收手册", f"qa-{uuid4().hex}", "handbook")
    script = Path(__file__).resolve().parents[3] / "integrations/dsh-aim-qa/fixtures/http-scenario.mjs"
    texts = {
        "签字清单": ("forms", "验收时须提交纸质签字清单。"),
        "豁免": ("exception", "例外：线上验收可用电子签名。"),
    }

    async def retrieve(_engine, sources, query, *, strategy, top_k):
        assert [s.id for s in sources] == [source.id]
        chunk, text = texts[query]
        return SearchOutcome(query=query, sections=[RetrievedSection(
            chunk_id=chunk, content=text, heading="验收手册", source_id="handbook",
            source_config_id=source.sag_source_config_id, score=1,
        )])

    monkeypatch.setattr(builtin, "retrieve_relevant_sections", retrieve)
    monkeypatch.setattr(builtin, "recall_event_scores", AsyncMock(return_value={}))
    origin_page = "https://example.org/releases/7"
    search_requests = []

    def search_service(request):
        search_requests.append(json.loads(request.content))
        return httpx.Response(200, json={"search_results": [{"title": "Release", "url": origin_page}]})

    monkeypatch.setattr(builtin, "_web_search_endpoint", lambda: "https://search.example.org/query")
    monkeypatch.setattr(builtin, "httpx", SimpleNamespace(
        AsyncClient=lambda **opts: httpx.AsyncClient(transport=httpx.MockTransport(search_service), **opts),
        HTTPError=httpx.HTTPError,
    ))

    async def download_page(url):
        assert url == origin_page
        return url, "<html><title>Release notes</title><body><p>Version 7.2</p></body></html>"

    monkeypatch.setattr(builtin, "_download_public_web_page", download_page)

    mcp = FastMCP("QA fixture")
    invocations = []

    @mcp.tool()
    def lookup(label: str) -> str:
        """Look up a public release label."""
        invocations.append(label)
        return f"fixture:{label}"

    @asynccontextmanager
    async def connect(config):
        assert config["name"] == "fixture"
        async with create_connected_server_and_client_session(mcp) as session:
            await session.initialize()
            yield session

    monkeypatch.setattr(mcp_module, "_open_session", connect)
    async with app.router.lifespan_context(app):
        monkeypatch.setattr(settings, "llm_api_key", "test-only")
        monkeypatch.setattr(app.state.engine_manager, "graph_for_sections", AsyncMock(return_value=SourceGraphInfo()))
        async with loopback_origin(app) as origin, httpx.AsyncClient(base_url=origin, trust_env=False) as client:
            registration = await client.post("/api/v1/auth/register", json={
                "email": f"qa-{uuid4().hex}@t.com", "password": "password123",
            })
            assert registration.status_code == 201, registration.text
            token = registration.json()["access_token"]
            client.headers["Authorization"] = f"Bearer {token}"
            agent = await client.post("/api/v1/agents", json={"name": "测试验收手册"})
            assert agent.status_code == 201, agent.text
            agent_id = agent.json()["id"]
            binding = await client.post(f"/api/v1/agents/{agent_id}/bindings", json={
                "target_type": "mcp_server", "config": {"name": "fixture", "url": "https://fixture.example.org"},
            })
            assert binding.status_code == 201, binding.text
            env = {
                **os.environ, "AIM_QA_BASE_URL": origin, "AIM_QA_TOKEN": token,
                "QA_TEST_AGENT": agent_id, "QA_TEST_SOURCE": source.id,
            }
            scenario = await asyncio.to_thread(
                subprocess.run, [node, str(script)], env=env, capture_output=True, encoding="utf-8", timeout=60,
            )
            assert scenario.returncode == 0, scenario.stderr
            # Replay the successful search queries through the actual webpage SSE
            # entry point using an independent thread: its canonical result is our oracle.
            plugin_answer = json.loads(scenario.stdout)
            queries = iter(texts)

            async def scripted_turn(request, cancellation):
                query = next(queries, None)
                if query is None:
                    yield ModelChunk(text_delta="需签字清单[1]，线上可用电子签名[2]。[99]", finish_reason="stop")
                    return
                if query == "签字清单":
                    assert request.tool_choice == {"type": "function", "function": {"name": "search_context"}}
                yield ModelChunk(
                    tool_calls=(ToolCall(id=query, name="search_context", arguments={"query": query}),),
                    finish_reason="tool_calls",
                )

            monkeypatch.setattr(app.state, "llm", SimpleNamespace(configured=True, stream_turn=scripted_turn))
            thread = await client.post(f"/api/v1/agents/{agent_id}/threads", json={})
            thread_url = f"/api/v1/agents/{agent_id}/threads/{thread.json()['id']}"
            stream = await client.post(
                f"{thread_url}/ask", json={"query": "验收需要哪些材料，有哪些例外？", "source_ids": [source.id]},
            )
            assert "event: run.completed" in stream.text, stream.text
            history = (await client.get(f"{thread_url}/messages")).json()["items"]
            saved = next(item for item in history if item["role"] == "assistant")
            assert [item["original_text"] for item in plugin_answer["citations"]] == [
                passage for _, passage in texts.values()
            ]
            shared_citations = [
                {key: value for key, value in item.items() if key != "original_text"}
                for item in plugin_answer["citations"]
            ]
            assert plugin_answer["output"] == saved["content"]
            assert shared_citations == saved["citations"]
    assert [request["query"] for request in search_requests] == ["release date"]
    assert invocations == ["验收"]
