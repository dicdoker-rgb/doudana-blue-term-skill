# Doudana 蓝词助手 Skill（CLI 技能 + 原生 MCP Server）

一键让你的 AI 助手（**腾讯 WorkBuddy / Claude Code / Cursor / OpenClaw / Codex**）随时查询你关注的抖音视频评论区置顶蓝词（「大家都在搜」）展现占比、即时测蓝词、按需补真人搜。

- **两种接入方式**：支持原生 MCP Server 和标准 `SKILL.md` CLI 技能包。
- **开箱即用引导礼**：首次安装或绑定密钥时自动输出中文自我介绍、能力清单与当前账户余额/充值提醒。
- **巡检与详情**：关注列表默认每条一行，点开一条可查看完整出词、占比和互动数据。
- **零依赖跨平台**：内置 `Node.js`（含 CLI + MCP Server）与 `Python 3` 标准库脚本，无需 `npm install` / `pip install`。

---

## 快速开始（国内直连高速下载，不卡 GitHub）

### 第 1 步：获取专属 API Key
登录 [Doudana 工作台 · AI 助手与开放接口](https://doudana.com/ai-assistant)，点击 **「一键生成专属 Key」** 获取 `ddn_live_xxx` 密钥。

### 第 2 步：一键安装（3 种方式任选其一）

#### 方式 A：腾讯 WorkBuddy 拖拽安装
1. 点击高速直连下载 👉 [**doudana-blue-term-skill.zip（官网高速镜像）**](https://doudana.com/downloads/doudana-blue-term-skill.zip)（备用：[GitHub Release](https://github.com/dicdoker-rgb/doudana-blue-term-skill/releases/latest/download/doudana-blue-term-skill.zip)）
2. 打开 WorkBuddy → **「技能（Skills）」** → **「添加技能」**，把 `.zip` 拖入即可。
3. 发送一句话绑定密钥：
   > 帮我绑定 Doudana API Key：`ddn_live_你的密钥`，然后介绍一下你的功能并查一下我关注的视频蓝词情况。

#### 方式 B：Windows / macOS 一条命令全自动安装
**Windows PowerShell：**
```powershell
irm https://doudana.com/downloads/install.ps1 | iex
```
**macOS / Linux：**
```bash
curl -fsSL https://doudana.com/downloads/install.sh | bash
```

#### 方式 C：配置为原生 MCP Server（速度最快、不废话）
安装完成后，在 WorkBuddy / Claude Desktop / Cursor 的 MCP 设置中加入：
```json
{
  "mcpServers": {
    "doudana": {
      "command": "node",
      "args": ["你的用户目录/.workbuddy/skills/doudana-blue-term/scripts/mcp.mjs"]
    }
  }
}
```
在 Codex 可用 `codex mcp add doudana -- node "<技能目录>/scripts/mcp.mjs"` 注册本地 MCP，并用 `codex mcp get doudana` 核对配置。技能复用本机已绑定的 Doudana 密钥。

### 查询和巡检

- `doudana_videos` 查看关注列表。用 `doudana_video` 查看一条的详细结果，或传 `details: true` 展开本页。CLI 对应 `videos --details`。
- `doudana_query_quote` 查看蓝词查询费用。每个账号的每条视频首查免费，复查按后台设置的单价收费。付费时确认金额后再传给 `doudana_query.expectedPriceCents`。CLI 对应 `query-quote` 和 `--expected-price-cents`。
- `doudana_query` 提交真机核验。等待时统一显示「查询中」。直接调用默认等待约 45 秒，传 `wait: false` 或 CLI 的 `--no-wait` 可先拿任务编号，再用 `doudana_query_status` 或 `query-status --run-id <任务编号>` 续查同一轮。
- 再次发送同一视频链接会发起新一轮。播报包含北京时间、互动、出词比例，以及较上次同目标词有效结果的变化。
- `doudana_words` 分页查看账号的主词、备选词和品牌。`doudana_add_word` 保存一个新主词，可同时填写多个备选词。账号有多个品牌时可以指定品牌。
- 查同一条视频的多个词时，把已保存的同品牌主词传给 `doudana_query` 的 `words` 数组。定时监控使用相同选词规则。每个主词下的备选词自动计入命中。
- `doudana_schedule_quote` 按天和小时报价，例如 30 小时按 1 天 6 小时计算。指定每轮查询的间隔，确认时长和总价后，用 `doudana_schedule` 下单。CLI 对应 `schedule-quote` 和 `schedule`。
- `doudana_real_search_quote` 获取真人搜的目标词、单价和预计扣费。新订单每笔至少 50 次，报价默认 50 次。用户确认后，向 `doudana_real_search_order` 传入报价的视频编号、次数、`unitPriceCents`、`targetWord` 和 `confirm: true`。遇到单价或目标词变化，重新报价并请用户确认。

对话示例

- 「列一下我的目标词。」
- 「给福邦添加目标词 A，备选词填 A1 和 A2。」
- 「用 A 和 B 一起查 #1，查完告诉我结果。」

---

## 单条视频详情示例

> **#2 《查出肝硬化先别绝望，它不是绝症，是可以长期管控的慢性肝病》**（@王玉娟医生 · [查看作品](https://www.douyin.com/video/...)） ｜ **目标词**：`肝硬化腹水是怎么形成的` ｜ **状态**：🟡 波动命中（**40%**）
> - **互动数据**：👍 点赞 `67` · 💬 评论 `6` · ⭐ 收藏 `16` · ↗️ 分享 `1`
> - **出词 1**：`肝硬化腹水是怎么形成的` —— **40%**
> - **出词 2**：`肝硬化早期症状有哪些` —— **35%**
> - **出词 3**：`门脉高压解决办法` —— **15%**
> - **出词 4**：`门静脉高压可以恢复吗` —— **10%**

---

## 开放 API 接口一览（`https://doudana.com/api/v1`）

| 方法与路径 | 所需权限 | 说明 |
| :--- | :--- | :--- |
| `GET /account` | `blue:read` | 查询账户余额、单价与绑定品牌 |
| `GET /blue-terms/videos` | `blue:read` | 分页获取关注视频、目标词占比与全部出词分布 |
| `GET /blue-terms/videos/:videoId` | `blue:read` | 获取单条视频历史核验与真人搜概况 |
| `GET /blue-terms/words` | `blue:read` | 分页查看账号的目标词和备选词 |
| `POST /blue-terms/words` | `blue:query` | 保存目标词，接口用逗号分隔的字符串传递备选词 |
| `POST /blue-terms/query-quote` | `blue:read` | 按视频编号或抖音作品链接查询本次费用和余额 |
| `POST /blue-terms/queries` | `blue:query` | 提交真机核验；收费时须提供已确认的 `expectedPriceCents` 和 `Idempotency-Key` |
| `GET /blue-terms/queries/:runId` | `blue:read` | 查询单轮蓝词核验状态与各词占比 |
| `POST /blue-terms/schedules` | `blue:query` | 创建定时监控订单，传 `days`、`hours`、`intervalMinutes`、已确认的 `expectedPriceCents` 和 `Idempotency-Key` |
| `GET /real-search/videos/:videoId` | `blue:read` | 查询视频真人搜目标词、单价、剩余额度与余额 |
| `POST /real-search/orders` | `real_search:order` | 提交真人搜订单，新订单 `quantity` 至少 50 次。传 `videoId`、`quantity`、已确认的 `unitPrice`（分）和 `target`，并携带 `Idempotency-Key` 请求头 |
