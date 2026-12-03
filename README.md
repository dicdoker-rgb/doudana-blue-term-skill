# Doudana 蓝词助手 Skill（CLI 技能 + 原生 MCP Server）

一键让你的 AI 助手（**腾讯 WorkBuddy / Claude Code / Cursor / OpenClaw / Codex**）随时查询你关注的抖音视频评论区置顶蓝词（「大家都在搜」）展现占比、即时测蓝词、按需补真人搜。

- **双模极速接入**：同时支持 **原生 MCP Server（一轮直出，零路径探测，推荐提速用）** 与 **标准 `SKILL.md` CLI 技能包**。
- **开箱即用引导礼**：首次安装或绑定密钥时自动输出中文自我介绍、能力清单与当前账户余额/充值提醒。
- **极简高可读播报**：按单条视频逐行清晰呈现「标题 + 目标词状态 → 互动数据 → 全部实际出词与占比」，无冗余 JSON 拖慢模型生成。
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
配置 MCP 后，AI 无需检索目录与拼命令，**一次工具调用直接返回完整蓝词播报**。

---

## 输出效果示例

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
| `POST /blue-terms/queries` | `blue:query` | 提交抖音口令/链接执行真机蓝词核验 |
| `GET /blue-terms/queries/:runId` | `blue:read` | 查询单轮蓝词核验状态与各词占比 |
| `POST /blue-terms/schedules` | `blue:query` | 开启或更新定时蓝词监控 |
| `GET /real-search/videos/:videoId` | `blue:read` | 查询视频真人搜单价、剩余额度与余额 |
| `POST /real-search/orders` | `real_search:order` | 提交真人搜订单（需携带 `Idempotency-Key: <UUID>`） |
