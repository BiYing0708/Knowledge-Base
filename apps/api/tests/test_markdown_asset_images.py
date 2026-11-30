"""文档解析缓存图片（*.assets/images/*）的路径重写与安全读取测试。"""

from __future__ import annotations

from types import SimpleNamespace
from urllib.parse import quote

from sag_api.parsing.mineru_artifacts import (
    resolve_source_asset_image,
    rewrite_api_image_links,
)
from sag_api.tools.builtin import _format_sections


def test_rewrite_api_image_links_handles_chinese_parens_spaces_and_html():
    assets = "fbc3_导弹总体设计导论（刘新建）第一章.pdf.parsed.mineru-v1-standard-auto.assets"
    markdown = (
        f"![图1-1]({assets}/images/page_2_image_8.jpg)\n\n"
        '<table><tr><td><img src="my%20doc.pdf.parsed.mineru-v1.assets/images/sub/fig_1.png"></td></tr></table>\n\n'
        "![ext](https://example.com/a.png)\n"
        "![already](/api/v1/sources/s1/assets/a.assets/images/b.jpg)\n"
        "![bad](../secret.assets/images/a.jpg)\n"
        "![non_asset](plain_dir/images/a.jpg)\n"
    )

    rewritten = rewrite_api_image_links(markdown, "src-123")

    expected_assets = quote(assets, safe="")
    assert f"![图1-1](/api/v1/sources/src-123/assets/{expected_assets}/images/page_2_image_8.jpg)" in rewritten
    assert (
        '<img src="/api/v1/sources/src-123/assets/my%20doc.pdf.parsed.mineru-v1.assets/images/sub/fig_1.png">'
        in rewritten
    )
    assert "![ext](https://example.com/a.png)" in rewritten
    assert "![already](/api/v1/sources/s1/assets/a.assets/images/b.jpg)" in rewritten
    assert "![bad](../secret.assets/images/a.jpg)" in rewritten
    assert "![non_asset](plain_dir/images/a.jpg)" in rewritten


def test_resolve_source_asset_image_enforces_confinement_and_extensions(tmp_path):
    upload_dir = tmp_path / "uploads"
    assets_dir = "doc.pdf.parsed.mineru-v1.assets"
    img = upload_dir / "src-1" / assets_dir / "images" / "page_1.jpg"
    img.parent.mkdir(parents=True)
    img.write_bytes(b"jpeg-bytes")

    secret = upload_dir / "src-1" / assets_dir / "middle.json"
    secret.write_text("{}", encoding="utf-8")

    outside = upload_dir / "src-2" / assets_dir / "images" / "other.jpg"
    outside.parent.mkdir(parents=True)
    outside.write_bytes(b"other-bytes")

    resolved = resolve_source_asset_image(str(upload_dir), "src-1", assets_dir, "page_1.jpg")
    assert resolved is not None and resolved.endswith("page_1.jpg")

    # 越界、非 .assets 目录、非图片后缀全部拒绝
    assert resolve_source_asset_image(str(upload_dir), "src-1", assets_dir, "../middle.json") is None
    assert resolve_source_asset_image(str(upload_dir), "src-1", assets_dir, "../../../../other.jpg") is None
    assert resolve_source_asset_image(str(upload_dir), "src-1", "not_assets", "page_1.jpg") is None
    assert resolve_source_asset_image(str(upload_dir), "../src-2", assets_dir, "other.jpg") is None
    assert resolve_source_asset_image(str(upload_dir), "src-1", assets_dir, "missing.jpg") is None


def test_format_sections_rewrites_asset_image_links_for_agent_context():
    section = SimpleNamespace(
        source_config_id="cfg-1",
        chunk_id="chk-1",
        heading="1.2.1 坐标系",
        content="如图：\n\n![](doc.pdf.parsed.mineru-v1.assets/images/page_2_image_8.jpg)\n",
    )
    source_refs = {"cfg-1": SimpleNamespace(id="src-42", name="导弹总体设计")}

    formatted = _format_sections([section], source_refs=source_refs)

    assert "/api/v1/sources/src-42/assets/doc.pdf.parsed.mineru-v1.assets/images/page_2_image_8.jpg" in formatted
