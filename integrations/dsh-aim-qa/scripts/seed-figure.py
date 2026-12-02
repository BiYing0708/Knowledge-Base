"""Seed one published, indexed figure in check-api.mjs's disposable database."""

import asyncio
import base64
import json
import os
from pathlib import Path
from uuid import uuid4

if Path.cwd().resolve() != Path(os.environ["AIM_TEST_DIRECTORY"]).resolve():
    raise RuntimeError("Figure setup requires the smoke test's temporary directory")

from sag_api.core.config import settings
from sag_api.core.db import SessionLocal, dispose_db
from sag_api.db.models import Document, Job, Source
from sag_api.enums import DocumentStatus, JobStatus, JobType
from sag_api.sag import EngineManager
# Test fixture for a completed publication, as in test_document_published_content.
from zleap.sag.db.models import Article, ArticleParseStatus, DataSource, SourceChunk


async def seed():
    assert settings.database_url == "sqlite+aiosqlite:///./smoke.db"
    assert settings.upload_dir == "./uploads"
    source_id, config_id, document_id, publication, chunk_id, operation = [uuid4().hex for _ in range(6)]
    raw = Path("uploads", source_id, f"{document_id}_读者手册.pdf").resolve()
    parsed = Path(f"{raw}.parsed.mineru.md")
    image = parsed.with_suffix(".assets") / "images" / "clock.png"
    image.parent.mkdir(parents=True)
    png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+c7eMAAAAASUVORK5CYII="
    image.write_bytes(base64.b64decode(png))
    markdown = f"# 借阅流程\n读者借阅流程示意图\n![流程图]({image.parent.parent.name}/images/clock.png)"
    parsed.write_text(markdown, encoding="utf-8")
    manager = EngineManager(settings)
    try:
        await manager.provision(config_id)
        engine_session = await manager.get_sag_session_factory(config_id)
        async with engine_session() as session:
            await session.merge(DataSource(id=config_id, name="读者手册"))
            session.add(Article(id=publication, data_source_id=config_id, document_id=document_id,
                                title="读者手册", content=markdown, status="COMPLETED", parse_status=ArticleParseStatus.COMPLETED))
            session.add(SourceChunk(id=chunk_id, source_id=publication, source_type="ARTICLE", data_source_id=config_id,
                                    rank=1, content=markdown))
            await session.commit()
        async with SessionLocal() as session:
            session.add(Source(id=source_id, name="读者手册", sag_source_config_id=config_id))
            await session.flush()
            session.add(Document(id=document_id, source_id=source_id, filename=raw.name, storage_path=str(raw),
                                 sag_source_id=publication, published_operation_id=operation, status=DocumentStatus.READY))
            await session.flush()
            session.add(Job(type=JobType.PROCESS_DOCUMENT, status=JobStatus.SUCCEEDED, source_id=source_id,
                            document_id=document_id, payload={"process_request": {"context": {"operation_id": operation}},
                                                             "parsed_artifact": {"path": str(parsed)}}))
            await session.commit()
    finally:
        await manager.aclose_all()
        await dispose_db()
    return {"source": source_id, "chunk": chunk_id, "publication": publication, "png": png}


if __name__ == "__main__":
    print(json.dumps(asyncio.run(seed())))
