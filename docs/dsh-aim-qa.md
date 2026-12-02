# AIM 问答插件 0.2.3 安装与使用指南

在 DeepSeek Harness（DSH）的聊天框里直接问「请根据知识库说明验收需要哪些材料」即可。模型可按需调用 `aim_knowledge_qa`，让 AIM 按网页端助手配置检索、出图并校验引用。普通聊天及工作区操作照常使用 DSH。输入 `/aim 问题` 可明确要求走 AIM，使用指定助手、信源或联网选项。适配并验证的宿主版本为 **DeepSeek Harness 0.2.2-rc.5**。

## 先选你的安装方式

| 你的情况 | 从哪里开始 |
| --- | --- |
| 单位或团队已经提供 AIM 服务 | 向管理员获取 AIM 的 HTTPS 地址，确认已开通问答接口。完成「安装 DSH 插件」和「连接团队 AIM」，然后验证。 |
| 电脑上已运行配套 AIM，且只有一个启用的 AIM 账号 | 安装 DSH 插件，用同一系统用户启动两个应用，直接发送 `/aim --status`。 |
| 第一次在自己电脑上部署 AIM，或负责给团队升级服务 | 先按「管理员部署与升级」准备后端，再安装 DSH 插件。团队里的其他用户只需安装客户端并登录各自账号。 |

解压发布包，保留 `dsh-aim-qa-0.2.3.tgz` 的压缩格式。这个文件交给 DSH 安装。「安装与使用.html」可离线阅读，`dsh-aim-qa.md` 是同一份指南的 Markdown 版。四个 `.patch` 文件供 AIM 管理员按版本选用，`SHA256SUMS.txt` 供核对文件完整性。

## 安装 DSH 插件

先安装 DSH 并完成模型配置。在普通 DSH 聊天里发送一句问候，确认模型可以回答。桌面和 Web 使用独立的插件配置，选择你实际打开的那一个。首次安装时 DSH 的包管理器可能需要联网下载依赖。[DeepSeek Harness 项目](https://github.com/deepseek-ai/deepseek-harness)

**Windows 桌面版。** 在解压目录中打开 PowerShell。以下命令优先使用 PATH 里的 CLI。如果提示输入路径，可从桌面快捷方式打开 DSH 的安装位置，在主程序旁进入 `resources\runtime\cli\bin`，复制 `dsh.cmd` 的完整路径。

```powershell
$dshCmd = Get-Command dsh.cmd -ErrorAction SilentlyContinue
if ($dshCmd) {
    $dsh = $dshCmd.Source
} else {
    $dsh = (Read-Host '请输入 DSH 安装目录中 dsh.cmd 的完整路径').Trim('"')
}
& $dsh --version
```

确认输出为 `0.2.2-rc.5`。在同一窗口继续执行，桌面版安装目标为 `desktop`。

```powershell
$pkg = (Resolve-Path -LiteralPath '.\dsh-aim-qa-0.2.3.tgz').Path
& $dsh plugin --profile desktop add $pkg
if ($LASTEXITCODE -eq 0) { & $dsh plugin --profile desktop list }
```

列表应包含 **`dsh-aim-qa@0.2.3`**。正常退出 DSH，再打开桌面版。本机单用户可直接从桌面图标启动。团队用户按下一节从带登录信息的终端启动。升级旧插件也使用相同的 `add` 命令。

**DSH Web。** 如果用 Windows，把上段两个 `desktop` 都改为 `web`，安装后用 `& $dsh --profile web` 启动。使用 macOS 或 Linux 的命令行时，在解压目录中执行以下命令。Web 界面由本机的 DSH 进程提供。

```sh
dsh --version
dsh plugin --profile web add ./dsh-aim-qa-0.2.3.tgz
dsh plugin --profile web list
dsh --profile web
```

## 连接 AIM

**本机单用户。** 使用同一台电脑、同一操作系统用户运行 DSH 和 AIM 后端。在 AIM 网页用自己的名字登录一次。后端启用 `SAG_AUTH_MODE=local`、`SAG_DSH_LOCAL_QA_ENABLED=true`，且仅有一个启用账号时，插件会自动取得本机短期问答凭据。默认 API 地址是 `http://127.0.0.1:8000`。首次创建账号后可等约 15 秒，再发送 `/aim --status`。

**连接团队 AIM。** 请向管理员确认服务的 **HTTPS 根地址** 和自己的 AIM 登录方式。插件读取启动 DSH 的进程环境中的 `AIM_QA_BASE_URL`、`AIM_QA_TOKEN`。前者填根地址（保留部署前缀，不追加 `/api/v1`），后者使用个人 AIM 登录令牌，两者均按用户配置。DSH 的模型账号在 DSH 中单独设置。

以下是 **Windows + AIM 邮箱密码登录** 的完整示例。先正常退出已运行的 DSH 桌面应用，在 PowerShell 中运行。凭据窗口的用户名填 AIM 登录邮箱。登录成功后，令牌仅设置在当前终端及随后启动的 DSH 进程中。

```powershell
$aimAddress = (Read-Host '请输入管理员提供的 AIM HTTPS 根地址').Trim().TrimEnd('/')
$uri = [uri]$aimAddress
if (-not $uri.IsAbsoluteUri -or $uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.Query -or $uri.Fragment) {
    throw '请输入完整的 AIM HTTPS 根地址'
}
$account = Get-Credential -Message '使用自己的 AIM 登录邮箱和密码'
$login = @{ email = $account.UserName; password = $account.GetNetworkCredential().Password }
try {
    $response = Invoke-RestMethod -Method Post -Uri "$aimAddress/api/v1/auth/login" `
        -ContentType 'application/json' -MaximumRedirection 0 -ErrorAction Stop `
        -Body ([Text.Encoding]::UTF8.GetBytes(($login | ConvertTo-Json -Compress)))
    if (-not $response.access_token) { throw 'AIM 未返回登录令牌' }
    $env:AIM_QA_BASE_URL = $aimAddress
    $env:AIM_QA_TOKEN = $response.access_token
} finally {
    Remove-Variable login,account,response -ErrorAction SilentlyContinue
}
```

桌面用户接着从**同一 PowerShell 窗口**启动 DSH 主程序。Web 用户在同一窗口运行 `& $dsh --profile web`。令牌过期后，重新登录并重启 DSH。使用组织提供的其他登录方式时，可按管理员说明获取个人令牌，再设置相同的两个环境变量。

```powershell
$dshExe = (Read-Host '请输入 DSH 桌面主程序 .exe 的完整路径').Trim('"')
Start-Process -FilePath $dshExe
```

本机自动登录只适用于环回直连。容器内后端、独立系统服务、多人共用服务适合使用团队登录方式。分发时发送本发布包即可，每位接收者使用自己的账号和知识库。

## 第一次提问与日常使用

在 DSH 里选择支持工具调用的模型，启用 **Native（原生工具）** 模式。在聊天框中逐条发送以下问题，分别检查身份、模型与知识库。

| 在聊天框输入 | 如何判断成功 |
| --- | --- |
| `/aim --status` | 显示「AIM 已连接，问答身份已验证」。这一步单独验证 AIM 连接。 |
| `/aim 现在几点？` | 正文逐段出现。展开活动区，可看到 `aim_get_time` 的调用和结果。 |
| `根据知识库，验收时需要提交哪些材料？请注明出处。` | 先在 AIM 中选用含相应资料的助手或信源。也可把问题换成自己资料里的内容。有引用时，回答下方出现「引用 N」。 |

使用已解析出插图的文档时，可发送 `请在知识库中显示手册里的登记表示例图，并说明图意`。回答中的知识库图片在正文生成完毕后作为 DSH 原生图片显示，点击可放大，重新打开同一会话也能查看。支持 PNG、JPEG、WebP、GIF，单张图片遵循 DSH 的附件大小限制。旧回答没有保存图片附件，需重新提问。

展开活动区，看到 `aim_knowledge_qa` 即表示这次普通消息已进入 AIM 流程。自然语言入口由模型决定，若特定模型没有选中它，输入 `/aim` 可直接进入同一流程。默认助手和本轮信源权限适用于这次检索，显式联网仍使用 `/aim --web`。

点击 **引用 N** 可按内部、外部来源查看正文对应的编号、标题和证据摘要。长摘要可以展开。内部来源的「原文」展示本轮检索到的原始分块快照，较早后端只提供摘录时显示「原文摘录」。外部来源的「原文」打开对应网页。0.2.2 以前的历史回答保留原有形式。

| 命令 | 用法 |
| --- | --- |
| `/aim --agent AGENT_ID 问题` | 使用指定 AIM 助手。省略时使用默认助手。 |
| `/aim --source SOURCE_ID 问题` | 指定本轮信源，可重复写 `--source`。示例中的 ID 换成自己有权使用的实际 ID。 |
| `/aim --web 问题` | 允许本轮使用助手配置的联网工具，默认关闭联网。 |
| `/aim 继续说明上一条的例外情形` | 在同一会话、同一 AIM 身份和助手下继续追问。 |
| `/aim --cancel`、`/aim --help` | 停止本轮，或查看帮助。也可用 DSH 的停止按钮。 |

活动区会保留工具调用及结果，有公开思考事件的模型还会显示相应记录。外部 MCP 工具按 DSH 审批窗口逐次确认。检索到的资料会作为上下文交给当前 DSH 模型，团队应选择获准处理该知识库资料的模型服务。

## 管理员部署与升级

**已有兼容服务的团队只需由管理员操作一次。** 在运行服务的 AIM 源码目录中工作。下表里的版本指**后端安装过哪一版配套接口**，它与每台电脑上的 DSH 插件版本可以不同。

| AIM 后端现状 | 操作 |
| --- | --- |
| 已部署本插件 0.2.3 配套后端 | 直接安装客户端并验证。 |
| 已部署 0.2.2 配套后端 | 应用 `aim-qa-images.patch` 并重启 AIM，再升级 DSH 插件。 |
| 已部署 0.2.0 或 0.2.1 配套后端 | 应用 `aim-qa-passages.patch` 并重启，即可使用原始分块全文和对话插图。 |
| 已部署 0.1.0 配套后端 | 应用 `aim-qa-backend-upgrade.patch` 并重启。 |
| 全新安装，或项目基线 `1304a00` 未安装插件问答接口 | 在该基线上应用 `aim-qa-backend.patch`。 |
| 自有分支或其他 AIM 版本 | 先确认是否已有接口，对对应补丁执行 `git apply --check`。有冲突时由维护者比对后再合入。 |

**从零准备本机 AIM。** 需要 Git、Python 3.12、uv。运行 AIM 网页还需 Node.js 24 和 npm。若已有 AIM 源码及数据，可直接在原部署上选择对应补丁，保留现用的 `.env`、数据目录和索引配置。新部署可从以下已验证提交创建本地安装分支。[AIM Knowledge Base 项目](https://github.com/boyanilu/AIM-Knowledge-Base)

```powershell
git clone https://github.com/boyanilu/AIM-Knowledge-Base.git
Set-Location AIM-Knowledge-Base
git switch -c local/aim-qa-022 1304a0095a2680e9dbb161f8969640e68987f0eb
```

**应用补丁。** 在 AIM 仓库根目录执行，按上表选择一个补丁，输入该文件解压后的完整路径。

```powershell
$patch = (Read-Host '请输入选定 .patch 文件的完整路径').Trim('"')
git apply --check -- $patch
if ($LASTEXITCODE -eq 0) { git apply -- $patch }
```

**启动 API。** 新部署在仓库根目录执行以下命令。首次启动前按 `apps/api/.env.example` 填好本部署的模型、嵌入和存储设置。升级中的服务使用原先的工作目录、启动方式及数据。下面的启动命令绑定本机地址；团队部署使用组织现有的 HTTPS 服务入口和密码认证。

```powershell
Set-Location apps/api
if (-not (Test-Path -LiteralPath '.env')) { Copy-Item -LiteralPath '.env.example' -Destination '.env' }
# 在此处完成 .env 的本地配置后继续
uv sync --frozen --extra dev --python 3.12
uv run uvicorn sag_api.main:app --host 127.0.0.1 --port 8000
```

**首次登录与索引。** 开发部署在第二个终端从仓库根目录运行以下命令。浏览器打开 `http://localhost:3000` 并登录。按 AIM 网页流程导入一份资料，等处理完成，再用该资料中的问题测试引用。

```powershell
Set-Location apps/web
npm ci
npm run dev
```

## 故障排查与卸载

| 现象 | 处理方法 |
| --- | --- |
| 输入 `/aim` 找不到命令 | 用 `plugin --profile desktop list` 或 `plugin --profile web list` 核对正在使用的配置和版本，然后正常退出并重新启动 DSH。 |
| 状态提示找不到本机 AIM 连接 | 检查 API 是否运行、是否以同一系统用户启动、AIM 是否恰有一个启用账号。Windows 可以执行 `Test-Path "$env:APPDATA\AIM\dsh-qa.json"` 检查文件是否存在。多实例可通过后端 `SAG_DSH_QA_PROFILE` 与插件 `AIM_QA_PROFILE` 指定同一个私有文件，`SAG_DSH_PUBLIC_URL` 设置为实际环回地址。 |
| 状态返回 401 或 404 | 401 时重新登录并从相同终端启动 DSH。404 时请管理员核对服务根地址、助手 ID，以及部署的 OpenAPI 中是否存在 `/api/v1/agents/{agent_id}/qa/plan`。 |
| `DeepSeek Messages transport failed` | DSH 会按模型提供方策略重试。先查 `/aim --status`，再发一条普通 DSH 消息作对照。若普通消息也失败，检查 DSH 模型账号、服务地址和网络。 |
| 可以问答，但没有「引用 N」 | 用新会话提问已索引资料中的具体问题。在活动区确认有知识库工具调用，并核对助手能访问目标信源。时间、问候等回答通常没有来源卡。 |
| 显示「插图暂不可用」 | 确认后端和插件均已升级到 0.2.3，再发一条新问题。若仍失败，在 AIM 网页检查同一已发布文档的插图能否打开，并核对 DSH 的图片格式和大小限制。 |
| 只看到「原文摘录」，或仍显示旧命令结果行 | 在新问答上核对插件版本并重启相应 DSH profile。完整原文需要后端部署 0.2.2 的分块补丁。 |

卸载桌面插件，在安装时使用的 PowerShell 窗口执行以下命令，再正常重启 DSH。Web 用户将 `desktop` 替换为 `web`。

```powershell
& $dsh plugin --profile desktop remove dsh-aim-qa
```
