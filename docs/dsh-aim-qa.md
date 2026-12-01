# 在 DeepSeek Harness 里使用 AIM 问答

在 DeepSeek Harness 的聊天框输入 `/aim 问题`。当前会话选中的 DSH 模型生成工具参数并回答。AIM API 根据所选助手和本轮输入决定工具范围，执行知识检索、网页或 MCP 调用，并校正最后的引用。

## 1. 准备 AIM API

需要含本插件配套接口的 AIM 后端。先在 AIM 网页中确认可以登录、选择助手并检索已发布的资料。使用本功能时，原有的知识库、嵌入模型和检索配置仍由这一套后端管理。

* 如果从本功能分支启动，后端源码已包含配套接口。
* 如果使用交付包附带的 `aim-qa-backend.patch`，在与本次开发基线 `1304a00` 兼容的 AIM 源码目录中运行下面的命令。先检查补丁能否干净应用，再执行应用。若已从本功能分支启动，跳过这一步。

```powershell
git apply --check C:\path\to\aim-qa-backend.patch
git apply C:\path\to\aim-qa-backend.patch
```

按项目方式重新启动该版本的 API。示例适用于本机源码部署，在仓库根目录执行。已有部署应沿用自己的数据库、存储、访问地址和本地配置。

```powershell
cd apps/api
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
uv sync --frozen --extra dev --python 3.12
uv run uvicorn sag_api.main:app --host 127.0.0.1 --port 8000
```

## 2. 给 DSH 配置 AIM 登录身份

另开 PowerShell，设置 AIM 地址，并用与网页相同的身份登录。以下命令把令牌留在当前进程环境中。可以使用环回 HTTP 地址或远程 HTTPS 地址。普通 `dsh-sag` 的本机连接器令牌只用于知识操作，这里需要 AIM 用户登录令牌。

```powershell
$env:AIM_QA_BASE_URL = 'http://127.0.0.1:8000'
$aimBase = $env:AIM_QA_BASE_URL.TrimEnd('/')
$auth = Invoke-RestMethod "$aimBase/api/v1/auth/status"
if ($auth.mode -eq 'local') {
    $login = @{ name = (Read-Host 'AIM 网页使用的名字') }
} else {
    $credential = Get-Credential -Message '输入 AIM 登录邮箱和密码'
    $login = @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password }
}
$env:AIM_QA_TOKEN = (Invoke-RestMethod -Method Post -Uri "$aimBase/api/v1/auth/login" `
    -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes(($login | ConvertTo-Json)))).access_token
Remove-Variable login,credential -ErrorAction SilentlyContinue
$headers = @{ Authorization = "Bearer $env:AIM_QA_TOKEN" }
Invoke-RestMethod "$aimBase/api/v1/auth/me" -Headers $headers | Select-Object name
```

不要把令牌粘贴进聊天框。出现 HTTP 401 时重新登录，并从带有新环境变量的终端重启 DSH。

## 3. 安装插件

兼容目标为 DeepSeek Harness `0.2.2-rc.5`。在上一步的 PowerShell 里，把 `$pkg` 改为下载的 tarball 的绝对路径。如果已将 `dsh` 加入 PATH，可把 `$dsh` 设为 `'dsh'`。

```powershell
$dsh = 'D:\Program Files\Deepseek Harness\resources\runtime\cli\bin\dsh.cmd'
$pkg = (Resolve-Path 'C:\path\to\dsh-aim-qa-0.1.0.tgz').Path
& $dsh --version
& $dsh plugin --profile web add $pkg
& $dsh --profile web
```

在新打开的 Harness 网页选择一个已配置的、支持工具调用的模型。先发送 `/aim --help`，再发送 `/aim 你好`。如果使用桌面应用，先正常打开一次桌面应用以初始化 `desktop` profile，再完全退出。随后在同一 PowerShell 里安装并启动桌面应用，使它继承 AIM 环境变量。

```powershell
& $dsh plugin --profile desktop add $pkg
& 'D:\Program Files\Deepseek Harness\DeepSeek Harness.exe'
```

## 4. 提问、限定范围和联网

| 在聊天框中输入 | 作用 |
| --- | --- |
| `/aim 你好` | 验证连接和模型，首轮不检索 |
| `/aim --source SOURCE_ID 验收需要哪些材料？请给出处。` | 把这一轮的知识范围限定到指定信源；可重复写 `--source` |
| `/aim --source SOURCE_ID 那有哪些例外？` | 在同一 DSH 会话中追问，并继续限定该信源 |
| `/aim --agent AGENT_ID 总结两份规程对复核的要求` | 使用指定 AIM 助手的配置及信源绑定；省略时使用默认助手 |
| `/aim --web 过去三个月发布了哪些更新？请核实来源。` | 只在本轮开放助手配置的外部工具 |
| `/aim --cancel` | 停止当前会话中的 AIM 问答 |

使用以下 PowerShell 命令查询真实 ID。把表中的占位符换成返回的 `id`。显式指定的来源只对本轮生效。需要在追问时继续限定范围，就再带一次 `--source`。

```powershell
Invoke-RestMethod "$aimBase/api/v1/agents" -Headers $headers | ForEach-Object { $_ } | Select-Object id,name
Invoke-RestMethod "$aimBase/api/v1/sources" -Headers $headers | ForEach-Object { $_ } | Select-Object id,name
```

开启联网后，模型可按策略使用 AIM 网页端配置的 `web_search`、`open_webpage` 及当前助手所绑定的 MCP。搜索服务仍需在 AIM 端完成配置。遇到 MCP 审批，先查看插件展示的工具名和参数，再在同一会话输入插件提示的 `/aim --approve ID` 或 `/aim --reject ID`。已经开始的远程副作用由对应工具负责；取消后不要自动重发写入操作。

审批等待时限为 5 分钟。每次执行远端 MCP 工具时，AIM 会重新连接并校验当前助手的绑定。若远端服务要求连续两次调用必须使用同一条 MCP 连接，此版本不能维持那种会话状态。

插件支持文本提问。同一 DSH 会话保存已完成的问答，按 AIM 实例、用户和助手区分上下文；每次保留的历史上限为最近 20 对问答。切换 DSH 会话即可开始独立对话。回答完成后一次显示校正后的正文、来源和工具记录。内部引用附带知识库、原文片段及分块 ID，网页来源附带链接。

## 5. 核对回答

* 用同一助手、同一知识库和同一轮联网设置在两端各问一次。检查首轮调用、检索分块与引用；不同模型可能生成不同的检索词和措辞。
* 要求查库时，插件会校验模型是否实际提交了指定的工具调用。若模型连续两次跳过或调用不在范围内的工具，该轮会报错。可以换用支持工具调用的 DSH 模型。
* 库中查不到时，检查文档是否已发布、选中的信源 ID 和该助手的绑定。内置网页检索未配置时，在 AIM 网页端先验证同一联网问题。
* HTTP 404 时，确认连接的是刚更新的后端，且 `/docs` 列出了 `/api/v1/agents/{agent_id}/qa/plan`。HTTP 401 时重新获取用户登录令牌。

## 卸载

在实际安装的 profile 中移除插件，随后重启 DSH。

```powershell
& $dsh plugin --profile web remove dsh-aim-qa
```
