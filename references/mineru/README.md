# Reference

> 来源：https://opendatalab.github.io/MinerU/reference/

## SDK and HTTP interfaces

| Interface | When to use it | Reference |
| --- | --- | --- |
| Python SDK | Parse locally or connect to a service from Python and receive a `ParseResult` | [Examples and parameters](python-sdk.md) |
| Tasks API | Submit one or more files, track their status, cancel work, and download per-file results | [First HTTP request](first-http-request.md) · [Fields, states, and errors](tasks-api.md) |
| file-parse | Upload one file to the separate service, wait for an attachment, or resume with a request ID | [Form fields and recovery](synchronous-file-parse.md) |

## Outputs and developer reference

[Output formats](output-file-format.md) lists downloads by interface, ZIP members, and how to save assets. The [developer reference](developer-reference.md) links to the Middle JSON specification, detailed CLI and SDK contracts, architecture, and maintenance decisions.

## Releases and migration

See the [changelog](changelog.md), [3.x → 4.0](migration-to-4-0.md), [4.0.x → 4.1](migration-to-4-1.md), and [legacy platform guides](legacy-platforms.md).
