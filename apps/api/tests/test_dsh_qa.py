"""DSH policy, authenticator, evidence and MCP contracts at the public HTTP boundary."""

import asyncio
import json
import sys
from contextlib import asynccontextmanager
from dataclasses import replace
from uuid import uuid4

import httpx

from sag_api.tools.base import ToolResult
from sag_api.tools.builtin import GetTimeTool, SearchContextTool


@asynccontextmanager
async def qa_client():
    from sag_api.main import app

    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http,
    ):
        response = await http.post(
            "/api/v1/auth/register", json={"email": f"qa{uuid4().hex}@t.com", "password": "password123"}
        )
        assert response.status_code == 201, response.text
        http.headers["Authorization"] = "Bearer " + response.json()["access_token"]
        yield http


DEFAULT = "/api/v1/agents/default/qa"


async def test_disconnect_unwinds_inflight_tool(monkeypatch):
    from sag_api.main import app

    started, stopped = asyncio.Event(), asyncio.Event()

    async def waiting_tool(_self, _args, _context):
        started.set()
        try:
            await asyncio.Future()
        finally:
            stopped.set()

    monkeypatch.setattr(GetTimeTool, "invoke", waiting_tool)
    async with qa_client() as client:
        plan = (await client.post(DEFAULT + "/plan", json={"query": "现在几点"})).json()
        path = DEFAULT + "/execute"
        data = json.dumps({"turn_token": plan["turn_token"], "name": "get_time", "arguments": {}}).encode()
        requests = asyncio.Queue()
        await requests.put({"type": "http.request", "body": data, "more_body": False})
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "query_string": b"",
            "server": ("test", 80),
            "client": ("local", 1),
            "headers": [
                (b"authorization", client.headers["authorization"].encode()),
                (b"content-type", b"application/json"),
            ],
        }

        async def send(_message):
            pass

        task = asyncio.create_task(app(scope, requests.get, send))
        try:
            await asyncio.wait_for(started.wait(), 5)
            await requests.put({"type": "http.disconnect"})
            await asyncio.wait_for(stopped.wait(), 5)
            await asyncio.wait_for(task, 5)
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)


async def test_plan_and_enforce_scope():
    async with qa_client() as client:
        for query, expected in [
            ("你好", "none"),
            ("推荐一下", "none"),
            ("翻译这段话", "auto"),
            ("过去三个月有什么更新？", "get_time"),
            ("验收材料有哪些？", "search_context"),
        ]:
            response = await client.post(DEFAULT + "/plan", json={"query": query, "source_ids": ["unavailable"]})
            assert response.status_code == 200, response.text
            plan = response.json()
            choice = plan["initial_tool_choice"]
            assert (choice["function"]["name"] if isinstance(choice, dict) else choice) == expected
            assert plan["sources"] == []
            assert {t["name"] for t in plan["tools"]} == {"get_time", "get_entity", "search_context"}
            assert "本轮联网已关闭" in plan["system_prompt"]
        call = {"turn_token": plan["turn_token"], "name": "web_search", "arguments": {"query": "missing"}}
        assert (await client.post(DEFAULT + "/execute", json=call)).status_code == 403
        call.update(name="search_context", arguments={"query": "验收"})
        empty = (await client.post(DEFAULT + "/execute", json=call)).json()
        assert empty["citations"] == []
        call.update(name="get_time", arguments={"timezone": 11})
        assert (await client.post(DEFAULT + "/execute", json=call)).status_code == 422
        call.update(arguments={"timezone": "UTC"})
        result = (await client.post(DEFAULT + "/execute", json=call)).json()
        assert "UTC" in result["content"]
        assert (await client.post("/api/v1/agents/wrong/qa/execute", json=call)).status_code == 403
        # Grant cannot authenticate a new request as a user token.
        assert (
            await client.post(
                DEFAULT + "/plan", json={"query": "hi"}, headers={"Authorization": "Bearer " + call["turn_token"]}
            )
        ).status_code == 401


async def test_two_searches_verify_evidence_before_finalization(monkeypatch):
    async with qa_client() as client:
        src = (await client.post("/api/v1/sources", json={"name": "手册"})).json()["id"]
        seen = []

        async def invoke(_self, args, context):
            seen.append(([s.id for s in context.sources], context.persona["search_strategy"], args["query"]))
            n = context.citation_offset + 1
            return ToolResult(
                content=f"[{n}] {args['query']}",
                citations=[
                    {"n": n, "source_id": src, "chunk_id": f"chunk-{n}", "score": 1.0, "revision": 2**60 + 1},
                ],
            )

        monkeypatch.setattr(SearchContextTool, "invoke", invoke)
        plan = (await client.post(DEFAULT + "/plan", json={"query": "验收", "source_ids": [src]})).json()
        evidence = []
        for offset, query in enumerate(["材料", "例外"]):
            response = await client.post(
                DEFAULT + "/execute",
                json={
                    "turn_token": plan["turn_token"],
                    "name": "search_context",
                    "arguments": {"query": query, "source_ids": ["outside-the-turn"]},
                    "citation_offset": offset,
                },
            )
            assert response.status_code == 200, response.text
            result = response.json()
            assert f"[{offset + 1}]" in result["content"]
            assert result["citations"][0]["revision"] == str(2**60 + 1)
            evidence.append({k: result[k] for k in ("receipt", "citations", "external_references")})
        assert seen == [([src], "vector", "材料"), ([src], "vector", "例外")]
        # JS serializes 1.0 as 1.
        evidence[0]["citations"][0]["score"] = 1
        payload = {"turn_token": plan["turn_token"], "output": "材料[1]；例外[2][99]", "evidence": evidence}
        final = await client.post(DEFAULT + "/finalize", json=payload)
        assert final.status_code == 200, final.text
        assert final.json()["output"] == "材料[1]；例外[2]"
        assert [c["chunk_id"] for c in final.json()["citations"]] == ["chunk-1", "chunk-2"]
        new_turn = (await client.post(DEFAULT + "/plan", json={"query": "你好"})).json()["turn_token"]
        assert (await client.post(DEFAULT + "/finalize", json={**payload, "turn_token": new_turn})).status_code == 403
        evidence[0]["citations"][0]["source_id"] = "spoof"
        assert (await client.post(DEFAULT + "/finalize", json=payload)).status_code == 403


async def test_builtin_with_explicit_approval_policy(monkeypatch):
    from sag_api.api.v1 import qa

    base = qa._adapt_tool

    def require_approval(tool, *args, **kwargs):
        adapted = base(tool, *args, **kwargs)
        if adapted.spec.name == "get_time":
            return replace(adapted, spec=replace(adapted.spec, requires_approval=True))
        return adapted

    monkeypatch.setattr(qa, "_adapt_tool", require_approval)
    async with qa_client() as client:
        plan = (await client.post(DEFAULT + "/plan", json={"query": "现在几点"})).json()
        assert next(tool for tool in plan["tools"] if tool["name"] == "get_time")["requires_approval"]
        payload = {"name": "get_time", "arguments": {}, "turn_token": plan["turn_token"]}
        assert (await client.post(DEFAULT + "/execute", json=payload)).status_code == 403
        assert (await client.post(DEFAULT + "/execute", json={**payload, "approved": True})).status_code == 200


async def test_live_stdio_bound_mcp_approval_and_revocation(tmp_path):
    async with qa_client() as client:
        server = tmp_path / "qa_mcp.py"
        server.write_text(
            "from mcp.server.fastmcp import FastMCP\n"
            "server = FastMCP('qa-test')\n"
            "@server.tool()\n"
            "def search(term: str) -> str:\n"
            "    if term == 'missing': raise ValueError('fixture unavailable')\n"
            "    return 'result: ' + term + ' https://example.org/manual'\n"
            "server.run()\n",
            encoding="utf-8",
        )
        agent = (await client.post("/api/v1/agents", json={"name": "QA test"})).json()["id"]
        prefix = f"/api/v1/agents/{agent}"
        response = await client.post(
            prefix + "/bindings",
            json={
                "target_type": "mcp_server",
                "target_id": "research",
                "config": {"name": "research", "command": sys.executable, "args": [str(server)]},
            },
        )
        assert response.status_code == 201, response.text
        binding = response.json()["id"]
        response = await client.post(prefix + "/qa/plan", json={"query": "查找来源", "web_enabled": True})
        assert response.status_code == 200, response.text
        plan = response.json()
        assert plan["initial_tool_choice"] == "required"
        tools = {tool["name"]: tool for tool in plan["tools"]}
        assert {"web_search", "open_webpage"} <= tools.keys()
        name = "mcp__research__search"
        assert tools[name]["requires_approval"]
        call = {"turn_token": plan["turn_token"], "name": name, "arguments": {"term": "knowledge"}}
        assert (await client.post(prefix + "/qa/execute", json=call)).status_code == 403
        call["approved"] = True
        invalid = await client.post(prefix + "/qa/execute", json={**call, "arguments": {"term": 123}})
        assert invalid.status_code == 422, invalid.text
        failure = await client.post(prefix + "/qa/execute", json={**call, "arguments": {"term": "missing"}})
        assert failure.status_code == 200, failure.text
        assert failure.json()["is_error"] and failure.json()["citations"] == []
        assert "fixture unavailable" in failure.json()["content"]
        called = await client.post(prefix + "/qa/execute", json=call)
        assert called.status_code == 200, called.text
        result = called.json()
        assert "result: knowledge" in result["content"]
        receipt = {key: result[key] for key in ("receipt", "citations", "external_references")}
        final = await client.post(
            prefix + "/qa/finalize",
            json={
                "output": "见[手册](https://example.org/manual)。",
                "turn_token": plan["turn_token"],
                "evidence": [receipt],
            },
        )
        assert final.status_code == 200, final.text
        assert final.json()["citations"][0]["mapped"]
        assert (await client.delete(prefix + "/bindings/" + binding)).status_code == 200
        assert (await client.post(prefix + "/qa/execute", json=call)).status_code == 409
