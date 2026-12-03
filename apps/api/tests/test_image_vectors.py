"""独立图片向量表（document_images）：过滤规则、模型开关、入库/检索/删除同步测试。"""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

import pytest
from pydantic import ValidationError as PydanticValidationError

from sag_api.core.config import Settings
from sag_api.sag.image_vectors import (
    delete_by_document,
    delete_by_source,
    extract_document_images,
    index_document_images,
    index_document_images_if_enabled,
    is_image_embedding_enabled,
    search_images,
    should_index_image,
)
from sag_api.schemas.search import GlobalSearchRequest, SearchRequest


def _make_png(width: int, height: int) -> bytes:
    """生成最小合法 PNG 字节，仅用于测试尺寸解析与过滤逻辑。"""

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    raw = b"".join(b"\x00" + b"\x00\x00\x00" * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


class _FakeMultimodalAdapter:
    def __init__(self, vectors_by_hint: dict[str, list[float]]) -> None:
        self.vectors_by_hint = vectors_by_hint
        self.calls: list[list[dict[str, str]]] = []

    async def batch_generate_multimodal(self, items: list[dict[str, str]]) -> list[list[float]]:
        self.calls.append(items)
        results: list[list[float]] = []
        for item in items:
            text = item.get("text", "")
            matched = None
            for key, vec in self.vectors_by_hint.items():
                if key in text:
                    matched = vec
                    break
            results.append(matched or [0.0, 0.0, 0.0, 1.0])
        return results

    async def close(self) -> None:
        return None


def test_model_compatibility_switch():
    vl_settings = Settings(
        _env_file=None,
        embedding_model="qwen3-vl-embedding",
        embedding_base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        embedding_api_key="sk-test",
    )
    text_settings = Settings(
        _env_file=None,
        embedding_model="Qwen/Qwen3-Embedding-4B",
        embedding_base_url="https://api.302ai.cn/v1",
        embedding_api_key="sk-test",
    )

    assert is_image_embedding_enabled(vl_settings) is True
    assert is_image_embedding_enabled(text_settings) is False


@pytest.mark.asyncio
async def test_text_only_model_skips_image_indexing_silently(tmp_path: Path):
    text_settings = Settings(
        _env_file=None,
        data_dir=str(tmp_path / "engine"),
        upload_dir=str(tmp_path / "uploads"),
        embedding_model="Qwen/Qwen3-Embedding-4B",
    )
    count = await index_document_images_if_enabled(
        settings=text_settings,
        source_id="src-1",
        document_id="doc-1",
        markdown="![](a.assets/images/page_1_image_0.png)",
    )
    assert count == 0


def test_should_index_image_filters_equations_icons_and_non_raster(tmp_path: Path):
    good = tmp_path / "page_2_image_8.png"
    good.write_bytes(_make_png(400, 300))

    eq = tmp_path / "page_10_equation_8.png"
    eq.write_bytes(_make_png(400, 300))

    tiny = tmp_path / "page_1_icon.png"
    tiny.write_bytes(_make_png(48, 48))

    strip = tmp_path / "page_1_divider.png"
    strip.write_bytes(_make_png(900, 90))

    svg = tmp_path / "diagram.svg"
    svg.write_text("<svg></svg>", encoding="utf-8")

    assert should_index_image(str(good), good.name) is True
    assert should_index_image(str(eq), eq.name) is False
    assert should_index_image(str(tiny), tiny.name) is False
    assert should_index_image(str(strip), strip.name) is False
    assert should_index_image(str(svg), svg.name) is False


def test_extract_document_images_collects_heading_and_caption_and_skips_equations(tmp_path: Path):
    upload_dir = tmp_path / "uploads"
    assets_dir = "doc.pdf.parsed.mineru-v1.assets"
    img_dir = upload_dir / "src-1" / assets_dir / "images"
    img_dir.mkdir(parents=True)
    (img_dir / "page_2_image_8.png").write_bytes(_make_png(320, 240))
    (img_dir / "page_4_equation_0.png").write_bytes(_make_png(320, 240))

    markdown = (
        "## 1. 弹体坐标系\n\n"
        f"![]({assets_dir}/images/page_2_image_8.png)\n\n"
        "图1-1 弹体坐标系描述的姿态角\n\n"
        f"![]({assets_dir}/images/page_4_equation_0.png)\n"
    )
    candidates = extract_document_images(markdown, upload_dir=str(upload_dir), source_id="src-1")

    assert len(candidates) == 1
    assert candidates[0].image_path == "page_2_image_8.png"
    assert candidates[0].heading == "1. 弹体坐标系"
    assert candidates[0].caption == "图1-1 弹体坐标系描述的姿态角"
    assert candidates[0].image_url == f"/api/v1/sources/src-1/assets/{assets_dir}/images/page_2_image_8.png"


@pytest.mark.asyncio
async def test_lancedb_image_index_search_reprocess_and_delete_sync(tmp_path: Path):
    data_dir = str(tmp_path / "engine")
    upload_dir = tmp_path / "uploads"
    assets_dir = "book.pdf.parsed.mineru-v1.assets"

    fixtures = (
        ("src-1", "page_2_image_8.png"),
        ("src-1", "page_3_image_5.png"),
        ("src-2", "page_9_image_1.png"),
    )
    for sid, fname in fixtures:
        target = upload_dir / sid / assets_dir / "images" / fname
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(_make_png(300, 200))

    adapter = _FakeMultimodalAdapter(
        {
            "姿态角": [1.0, 0.0, 0.0, 0.0],
            "速度坐标系": [0.0, 1.0, 0.0, 0.0],
            "发动机": [0.0, 0.0, 1.0, 0.0],
        }
    )

    md_doc1 = (
        "## 坐标系\n\n"
        f"![]({assets_dir}/images/page_2_image_8.png)\n图1-1 弹体坐标系描述的姿态角\n\n"
        f"![]({assets_dir}/images/page_3_image_5.png)\n图1-3 弹体坐标系与速度坐标系\n"
    )
    md_doc2 = f"## 动力\n\n![]({assets_dir}/images/page_9_image_1.png)\n图2-1 发动机结构\n"

    assert (
        await index_document_images(
            data_dir=data_dir,
            upload_dir=str(upload_dir),
            source_id="src-1",
            document_id="doc-1",
            markdown=md_doc1,
            adapter=adapter,
        )
        == 2
    )
    assert (
        await index_document_images(
            data_dir=data_dir,
            upload_dir=str(upload_dir),
            source_id="src-2",
            document_id="doc-2",
            markdown=md_doc2,
            adapter=adapter,
        )
        == 1
    )

    # 独立图片通道检索 + source_ids 过滤
    hits = await search_images(data_dir, [0.99, 0.1, 0.0, 0.0], source_ids=["src-1"], top_k=2)
    assert len(hits) == 2
    assert hits[0].document_id == "doc-1"
    assert "page_2_image_8.png" in hits[0].image_url
    assert hits[0].score > hits[1].score

    # 重处理 doc-1：旧记录应被替换，不产生重复脏数据
    md_doc1_v2 = f"## 坐标系\n\n![]({assets_dir}/images/page_2_image_8.png)\n图1-1 弹体坐标系描述的姿态角\n"
    assert (
        await index_document_images(
            data_dir=data_dir,
            upload_dir=str(upload_dir),
            source_id="src-1",
            document_id="doc-1",
            markdown=md_doc1_v2,
            adapter=adapter,
        )
        == 1
    )
    hits_after_reprocess = await search_images(data_dir, [1.0, 0.0, 0.0, 0.0], source_ids=["src-1"], top_k=5)
    assert len(hits_after_reprocess) == 1

    # 删除文档同步清理
    delete_by_document(data_dir, "doc-1")
    assert await search_images(data_dir, [1.0, 0.0, 0.0, 0.0], source_ids=["src-1"], top_k=5) == []
    assert len(await search_images(data_dir, [0.0, 0.0, 1.0, 0.0], source_ids=["src-2"], top_k=5)) == 1

    # 删除信源同步清理
    delete_by_source(data_dir, "src-2")
    assert await search_images(data_dir, [0.0, 0.0, 1.0, 0.0], top_k=5) == []


def test_search_request_accepts_query_or_image_attachment():
    assert SearchRequest(query="弹体坐标系").query == "弹体坐标系"
    assert SearchRequest(image_attachment_id="abc123.jpg").image_attachment_id == "abc123.jpg"
    assert GlobalSearchRequest(image_attachment_id="abc123.jpg", image_top_k=3).image_top_k == 3
    with pytest.raises(PydanticValidationError):
        SearchRequest(query="   ")
    with pytest.raises(PydanticValidationError):
        GlobalSearchRequest(query="")
