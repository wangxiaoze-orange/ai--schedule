# Relay（ai--schedule）

检测本机智能体，实现一个软件来统一管理与协作。

本地 AI 团队工作台，按 [agent.md](./agent.md) 开发。桌面首版使用 Electron、React、Vite、TypeScript 和 SQLite。

## 启动

需要 Node.js 22.18 或更新版本。

```sh
npm install
npm start
```

首次启动 Electron 可能需要下载平台运行时。只需安装并配置你要用的厂商 CLI。在「新建队友 → 执行引擎」中选择对应引擎，再选择工作目录。目录显示 CLI 检测结果，不代表账号或模型已验证。

原有交互 Demo 可以直接打开根目录的 `index.html`。

## 使用

1. 新建队友，填写名称、职责、执行引擎与头像。
2. 单聊时选择工作目录，或者创建项目群并设置目录、成员和协调者。
3. 发送任务。群消息默认交给协调者，可以通过收件人选择器或消息开头的 `@名称（引擎）` 指定成员。
4. 运行中查看流式回复与工具审批，点击停止可中断。
5. 在完成的回复下点击“交接给队友”，填写下一步任务。Relay 传递原始任务和上一步结果。
6. 点击“保存到项目”保存约定。群内队友后续任务会读取项目记忆。
7. 重新打开应用后发送消息，Relay 使用保存的引擎会话 ID 恢复。引擎不支持恢复时会显示错误，可在队友详情中重新开始会话。

SQLite 存在 Electron 的应用用户数据目录中，macOS 通常为 `~/Library/Application Support/relay-workbench/relay.sqlite`。单聊工作目录与当前页面保存在界面本地存储中。运行进程退出时会取消任务，异常退出后的运行记录标记为中断。

## 当前实现范围

- 队友、项目群、项目记忆、消息与任务持久化。
- 13 个可选引擎，通过 Codex app-server、Claude Agent SDK、Pi RPC 或 ACP 接入。
- 工具审批、流式回复、中断、显式交接和引擎会话 ID 恢复。
- Codex 账号状态与按目录查询 Skill。
- Electron 隔离的预加载桥接，界面通过固定 IPC 方法调用运行层。

当前采用用户确认交接，Leader 自动分派与讨论轮次调度待实现。账号登录由厂商 CLI 完成，应用提供官方说明入口。插件和 MCP 的完整加载与授权清单、复杂工具输入表单待实现。尚未提供安装包。

## 桌面引擎与验收范围

| 引擎 | Relay 启动的本地入口 |
| --- | --- |
| Claude Code | Claude Agent SDK 调用本机 `claude`，沿用用户、项目和本地配置，不覆盖模型 |
| Codex / Pi | `codex app-server` / `pi --mode rpc`（各自的原生协议） |
| DeepSeek Harness / Hermes Agent | `dsh --profile acp` / `hermes acp`（或 `hermes-acp`），是两种不同的引擎 |
| Qwen Code / Kimi Code CLI | `qwen --acp` / `kimi acp` |
| Cursor / Grok Build | `cursor-agent acp` 或可识别为 Cursor 的 `agent acp` / `grok agent stdio`；只有旧二进制 `grok-build` 尝试 `-p`，且必须通过 ACP 握手 |
| OpenCode / Gemini CLI | `opencode acp` / `gemini --experimental-acp` |
| GitHub Copilot CLI / Antigravity | `copilot --acp --stdio` / `agy acp` |

- **安装检测**：Hermes 会另外运行 `hermes acp --check` 或 `hermes-acp --check`，区分没有 CLI 和 ACP 自检失败。Cursor 不会为探测身份而运行未知的 `agent`。
- **实际协议连接**：打开队友详情，选择工作目录并刷新。Claude 查询 MCP 和 Skill；ACP 只做握手，不据此判定已登录。会话恢复按引擎能力选择 `session/resume` 或 `session/load`。Pi 使用自己的会话文件。
- **真实任务验收**：在一个测试目录放入文本文件，让队友读取它，再重开应用追问上一轮内容。需要编辑、审批和中断时分别测试。Relay 当前不向 ACP 引擎提供客户端文件系统或终端能力；不能把能聊天当作文件任务通过。Pi 自身工具不一定触发 Relay 审批。

## 开发检查

```sh
npm test
npm run build
```

自动化测试使用受控 CLI 或 SDK，覆盖流式输出、会话恢复、权限请求、引擎入口识别和运行层交接，不需要厂商账号。

2026-12-08 本机验收：Claude Code 2.1.337 通过 SDK 初始化，当前项目返回 13 个 Skill、0 个 MCP 服务；DeepSeek Harness 0.2.2-rc.5 完成 ACP 握手。本轮未发起模型调用。Codex 的最小真实回复是此前验收结果；其余引擎、真实工具审批与跨引擎交接仍需在安装并配置对应 CLI 后验收。

协议依据 [Codex App Server](https://learn.chatgpt.com/docs/app-server)、[Antigravity ACP](https://antigravity.google/docs/ide/extensions/acp/) 和 [ACP 会话协议](https://agentclientprotocol.com/protocol/v1/session-setup)。

头像沿用原 Demo 中的 Notionists 插画，由 Zoish 创作，经 DiceBear 提供，使用 CC0 1.0。
