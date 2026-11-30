# Changelog

> **开发起点**：AIM Knowledge Base 于 **2026-11-24** 基于 [Zleap-AI/SAG](https://github.com/Zleap-AI/SAG) 的 [`cc784f5`](https://github.com/Zleap-AI/SAG/commit/cc784f54203b6b2e169cf4c3100a4f158712a888) 开始独立开发。该提交是 SAG **v1.9.2** 后的第 2 个提交（`v1.9.2-2-gcc784f5`），也是首个 AIM 提交 [`eb71426`](https://github.com/boyanilu/AIM-Knowledge-Base/commit/eb714268e5cb6e2c3adf3c342494c12546876e55) 的父提交。
>
> 本文件仅记录 AIM Knowledge Base 的后续变更，不包含 SAG 的历史更新记录。

本项目遵循语义化版本。AIM Knowledge Base 的后续版本及安装包将在 [Releases](https://github.com/boyanilu/AIM-Knowledge-Base/releases) 发布。

## Unreleased

- Added pure-text embedding support for `qwen3-vl-embedding`. Switching embedding models requires rebuilding existing knowledge-base vectors even when their dimensions remain unchanged.
