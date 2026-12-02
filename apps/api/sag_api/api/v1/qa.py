"""Policy and evidence for DSH turns. The caller owns model generation and history."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import math
import mimetypes
import re
from contextlib import AsyncExitStack, asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import uuid4

import jwt
from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import FileResponse
from jsonschema import validators
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from referencing import Registry
from sqlalchemy.ext.asyncio import AsyncSession

from sag_agent import CancellationToken
from sag_agent import ToolContext as RuntimeContext
from sag_api.core.config import settings
from sag_api.core.db import get_session
from sag_api.core.deps import get_engine_manager, get_tool_registry
from sag_api.core.errors import ConflictError, ForbiddenError, NotFoundError, UpstreamError, ValidationError
from sag_api.db.models import User
from sag_api.parsing.mineru_artifacts import image_destinations
from sag_api.sag import EngineManager
from sag_api.services import agent_domain
from sag_api.services.agent_tooling import (
    _adapt_tool,
    _enabled_tool_names,
    _initial_tool_choice,
    build_run_messages,
    finalize_run_answer,
)
from sag_api.services.document_service import published_asset_image
from sag_api.services.qa_local import qa_user
from sag_api.tools import ToolContext, ToolRegistry
from sag_api.tools.builtin import WebSearchTool, knowledge_search_strategy
from sag_api.tools.mcp import MCPToolExecutionError, open_agent_mcp_tools

router = APIRouter(prefix="/agents/{agent_id}/qa", tags=["agents"])
Db = Annotated[AsyncSession, Depends(get_session)]
Actor = Annotated[User, Depends(qa_user)]
Engine = Annotated[EngineManager, Depends(get_engine_manager)]
Tools = Annotated[ToolRegistry, Depends(get_tool_registry)]
Id = Annotated[str, StringConstraints(min_length=1, max_length=256)]
TurnToken = Annotated[str, StringConstraints(min_length=1, max_length=131072)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Plan(Input):
    query: str = Field(min_length=1, max_length=4000)
    source_ids: list[Id] = Field(default_factory=list, max_length=8)
    web_enabled: bool = False

    @field_validator("query")
    @classmethod
    def require_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("问题不能为空")
        return value


class Execute(Input):
    turn_token: TurnToken
    name: Id
    arguments: dict[str, Any]
    approved: bool = Field(default=False, strict=True)
    citation_offset: int = Field(default=0, ge=0, le=1000000)


class Evidence(Input):
    receipt: str = Field(min_length=1, max_length=128)
    citations: list[dict[str, Any]] = Field(default_factory=list)
    external_references: list[dict[str, Any]] = Field(default_factory=list)


class Finalize(Input):
    turn_token: TurnToken
    output: str
    evidence: list[Evidence] = Field(default_factory=list)


class QuestionImage(Input):
    turn_token: TurnToken
    url: str = Field(min_length=1, max_length=8192)
    ticket: str = Field(pattern=r"^[0-9a-f]{64}$")


def _asset_parts(url: str):
    if not url.startswith("/api/v1/sources/") or len(url) > 8192:
        return None
    parts = urlsplit(url)
    match = re.fullmatch(r"/api/v1/sources/([^/]+)/assets/([^/]+)/images/(.+)", parts.path)
    query = parse_qs(parts.query, keep_blank_values=True)
    if not match or parts.fragment or set(query) - {"publication"} or len(query.get("publication", [])) > 1:
        return None
    return (*map(unquote, match.groups()), next(iter(query.get("publication", [])), None))


def _image_ticket(turn_id: str, url: str) -> str:
    data = _json_bytes(["qa-image-v1", turn_id, url])
    return hmac.new(settings.secret_key.encode(), data, hashlib.sha256).hexdigest()


@router.post("/image")
async def question_image(agent_id: str, body: QuestionImage, user: Actor, session: Db, engine: Engine):
    grant = _grant(body.turn_token, user, agent_id)
    parts = _asset_parts(body.url)
    if not parts or not hmac.compare_digest(body.ticket, _image_ticket(grant["jti"], body.url)):
        raise ForbiddenError("图片未出现在本轮检索结果中")
    source_id, assets_dir, image_path, publication = parts
    agent = await agent_domain.get_agent(session, grant["agent"])
    sources = await agent_domain.resolve_sources(session, agent, grant["scope"])
    source = next((s for s in sources if s.id == source_id and s.id in grant["sources"]), None)
    if source is None:
        raise ForbiddenError("当前问答无权读取该信源")
    path = await published_asset_image(
        session, source, publication, assets_dir, image_path, upload_dir=settings.upload_dir, engine_manager=engine,
    )
    if path is None:
        raise NotFoundError("本轮引用的图片已不可用")
    return FileResponse(path, media_type=mimetypes.guess_type(path)[0] or "application/octet-stream",
                        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


def _json_bytes(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()


def _wire_evidence(value):
    """Preserve large integers exactly across the JavaScript JSON boundary."""
    if isinstance(value, int) and abs(value) > (1 << 53) - 1:
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValidationError("引用数据包含非有限数值")
        if value.is_integer():
            return _wire_evidence(int(value))
    if isinstance(value, list):
        return [_wire_evidence(item) for item in value]
    if isinstance(value, dict):
        return {key: _wire_evidence(item) for key, item in value.items()}
    return value


def _receipt(turn_id: str, citations: list, references: list) -> str:
    try:
        data = _json_bytes(["dsh-qa-evidence-v1", turn_id, citations, references])
    except (ValueError, OverflowError, RecursionError) as error:
        raise ValidationError("引用数据不是可编码的 JSON") from error
    return hmac.new(settings.secret_key.encode(), data, hashlib.sha256).hexdigest()


def _grant(token: str, user: User, agent_id: str) -> dict:
    try:
        claims = jwt.decode(token, settings.secret_key, algorithms=["HS256"], audience="dsh-qa-turn-v1")
    except jwt.InvalidTokenError as error:
        raise ForbiddenError("问答轮次已过期或无效，请重新发起提问") from error
    if claims["sub"] != user.id or claims["route"] != agent_id:
        raise ForbiddenError("问答轮次归属不匹配")
    return claims


def _binding_digest(specs) -> str:
    # The grant is visible to the caller. Never embed MCP headers, commands or environment.
    return hmac.new(
        settings.secret_key.encode(), _json_bytes(sorted(specs, key=_json_bytes)), hashlib.sha256
    ).hexdigest()


@asynccontextmanager
async def _mounted_mcp(specs):
    # Close transports normally before propagating an HTTP/domain error. Otherwise
    # MCP/AnyIO wraps it in nested task-group errors and a 422/403 becomes a 500.
    stack = AsyncExitStack()
    try:
        try:
            async with asyncio.timeout(settings.agent_tool_timeout_seconds):
                bundle = await stack.enter_async_context(open_agent_mcp_tools(specs))
        except TimeoutError as error:
            raise UpstreamError("MCP 服务发现超时") from error
        yield bundle
    finally:
        await stack.aclose()


@router.post("/plan")
async def plan(request: Request, agent_id: str, body: Plan, user: Actor, session: Db, engine: Engine, registry: Tools):
    return await _while_connected(request, _plan(agent_id, body, user, session, engine, registry))


async def _plan(
    agent_id: str, body: Plan, user: User, session: AsyncSession, engine: EngineManager, registry: ToolRegistry
):
    agent = (
        await agent_domain.get_default_agent(session)
        if agent_id == "default"
        else await agent_domain.get_agent(session, agent_id)
    )
    sources = await agent_domain.resolve_sources(session, agent, body.source_ids)
    specs = await agent_domain.resolve_mcp_specs(session, agent) if body.web_enabled else []
    names = _enabled_tool_names(agent, has_sources=bool(sources), knowledge_only=not body.web_enabled)
    context = ToolContext(engine, sources, agent.persona or {}, agent)
    async with _mounted_mcp(specs) as bundle:
        mounted = [registry.get(name) for name in names if registry.has(name)] + list(bundle.tools)
        tools = tuple(_adapt_tool(tool, context, []) for tool in mounted)
        mcp_names = [tool.meta.name for tool in bundle.tools]
        tool_names = [tool.spec.name for tool in tools]
        if len(set(tool_names)) != len(tool_names):
            raise ConflictError("当前 Agent 存在重名工具，请检查 MCP 绑定名称")
        policy = _initial_tool_choice(
            body.query, tools, knowledge_only=not body.web_enabled, scoped=bool(body.source_ids)
        )
        base = agent_domain.build_ask_context(agent=agent, query=body.query)
        messages = build_run_messages(
            base.messages,
            names=names,
            sources=sources,
            scoped=bool(body.source_ids),
            knowledge_only=not body.web_enabled,
            warnings=bundle.warnings,
            web_search_configured=body.web_enabled and WebSearchTool.configured(),
        )
        claims = {
            "aud": "dsh-qa-turn-v1",
            "sub": user.id,
            "agent": agent.id,
            "route": agent_id,
            "jti": uuid4().hex,
            "exp": datetime.now(UTC) + timedelta(hours=1),
            "scope": body.source_ids,
            "sources": [source.id for source in sources],
            "web": body.web_enabled,
            "tools": tool_names,
            "mcp": mcp_names,
            "bindings": _binding_digest(specs),
            "retrieval": {
                "search_strategy": knowledge_search_strategy(context.persona, getattr(engine, "_settings", settings)),
                "top_k": context.persona.get("top_k"),
            },
        }
        return {
            "turn_token": jwt.encode(claims, settings.secret_key, algorithm="HS256"),
            "tools": [
                {
                    "name": t.spec.name,
                    "description": t.spec.description,
                    "parameters": t.spec.parameters,
                    "requires_approval": t.spec.requires_approval or t.spec.name in mcp_names,
                }
                for t in tools
            ],
            "initial_tool_choice": policy,
            "max_turns": max(1, int(settings.agent_max_steps)),
            "system_prompt": messages[0]["content"],
            "sources": [{"id": s.id, "name": s.name} for s in sources],
            "warnings": bundle.warnings,
        }


async def _ignore_progress(_progress):
    pass


@router.post("/execute")
async def execute(
    request: Request, agent_id: str, body: Execute, user: Actor, session: Db, engine: Engine, registry: Tools
):
    grant = _grant(body.turn_token, user, agent_id)
    cancellation = CancellationToken()
    return await _while_connected(request, _execute(grant, body, session, engine, registry, cancellation), cancellation)


async def _while_connected(request, operation, cancellation=None):
    # FastAPI has consumed the JSON body. A cancelled DSH fetch now closes this
    # connection; stop awaiting the outstanding tool and unwind its MCP session.
    async def disconnected():
        while (await request.receive())["type"] != "http.disconnect":
            continue

    work = asyncio.create_task(operation)
    closed = asyncio.create_task(disconnected())
    try:
        done, _ = await asyncio.wait((work, closed), return_when=asyncio.FIRST_COMPLETED)
        if work in done:
            return work.result()
        return Response(status_code=499)
    finally:
        if cancellation is not None:
            cancellation.cancel()
        closed.cancel()
        work.cancel()
        await asyncio.gather(work, closed, return_exceptions=True)


async def _execute(grant, body, session, engine, registry, cancellation):
    if body.name not in grant["tools"]:
        raise ForbiddenError("该工具未获本轮授权")
    remote = body.name in grant["mcp"]
    if remote and (not body.approved or not grant["web"]):
        raise ForbiddenError("远端工具调用需要用户对本次调用的明确批准")

    agent = await agent_domain.get_agent(session, grant["agent"])
    sources = await agent_domain.resolve_sources(session, agent, grant["scope"])
    sources = [source for source in sources if source.id in grant["sources"]]
    specs = await agent_domain.resolve_mcp_specs(session, agent) if remote else []
    if remote and not hmac.compare_digest(_binding_digest(specs), grant["bindings"]):
        raise ConflictError("MCP 绑定已变更，请重新提问")
    names = _enabled_tool_names(agent, has_sources=bool(sources), knowledge_only=not grant["web"])
    context = ToolContext(engine, sources, {**(agent.persona or {}), **grant["retrieval"]}, agent)
    async with _mounted_mcp(specs) as bundle:
        if remote:
            matching = [tool for tool in bundle.tools if tool.meta.name == body.name]
            if len(matching) != 1:
                raise ConflictError("已授权的 MCP 工具发生变化或暂时不可用")
            host_tool = matching[0]
        else:
            if body.name not in names or not registry.has(body.name):
                raise ForbiddenError("当前 Agent 已停用该工具")
            host_tool = registry.get(body.name)

        citations: list[dict] = []
        tool = _adapt_tool(host_tool, context, citations, citation_offset=body.citation_offset, include_passages=True)
        if tool.spec.requires_approval and not body.approved:
            raise ForbiddenError("该工具调用需要用户明确批准")
        schema = dict(tool.spec.parameters)
        # Local references resolve in the tool schema. External references never trigger network I/O.
        validator = validators.validator_for(schema)(schema, registry=Registry())
        try:
            error = next(validator.iter_errors(body.arguments), None)
        except Exception as exc:
            raise ValidationError("工具参数定义无效或存在不可解析的引用") from exc
        if error is not None:
            raise ValidationError(f"无效的 {body.name} 工具参数：{error.message}")
        runtime_context = RuntimeContext(grant["jti"], uuid4().hex, context, cancellation, _ignore_progress)
        try:
            async with asyncio.timeout(tool.spec.timeout_seconds or settings.agent_tool_timeout_seconds):
                result = await tool.execute(body.arguments, runtime_context)
        except MCPToolExecutionError as exc:
            # A completed MCP call explicitly reported an application error.
            # Let the model use that result in its next step, as on the web.
            return {
                "content": exc.remote_message,
                "is_error": True,
                "citations": [],
                "external_references": [],
                "details": {"code": exc.code},
            }
        except TimeoutError as exc:
            raise UpstreamError(f"工具 {body.name} 执行超时") from exc
        except Exception as exc:
            raise UpstreamError(f"工具 {body.name} 执行失败") from exc
        citations = _wire_evidence(citations)
        references = _wire_evidence(list(result.artifacts.get("external_references", [])))
        images = {}
        if body.name == "search_context" and not remote and citations:
            for url in image_destinations(result.content):
                parts = _asset_parts(url)
                if parts and parts[0] in grant["sources"] and url not in images:
                    images[url] = _image_ticket(grant["jti"], url)
        return {
            "content": result.content,
            "images": images,
            "citations": citations,
            "external_references": references,
            "receipt": _receipt(grant["jti"], citations, references),
            "details": dict(result.details),
        }


@router.post("/finalize")
async def finalize(agent_id: str, body: Finalize, user: Actor):
    grant = _grant(body.turn_token, user, agent_id)
    citations, references = [], []
    for item in body.evidence:
        expected = _receipt(grant["jti"], item.citations, item.external_references)
        if not hmac.compare_digest(item.receipt.encode(), expected.encode()):
            raise ForbiddenError("引用来源与本轮取证记录不匹配")
        for citation in item.citations:
            if citation.get("n") != len(citations) + 1:
                raise ValidationError("引用序号不连续，请按工具执行顺序提交本轮证据")
            citations.append(citation)
        references.extend(item.external_references)
    output, citations = finalize_run_answer(body.output, citations, references)
    return {"output": output, "citations": citations}
