# 抖达那蓝词助手 Skill（Doudana Blue-Term & Real-Search Skill）

一键让你的 AI 助手（**腾讯 WorkBuddy / Claude Code / Cursor / Codex / OpenClaw**）随时查询你关注的抖音视频评论区置顶蓝词（「大家都在搜」）命中率、即时测蓝词、按需补真人搜。

- **零依赖开箱即用**：内置 `Node.js` 与 `Python 3` 标准库双脚本，Windows / macOS / Linux 无需安装任何第三方包。
- **口令自动清洗**：支持直接丢入抖音分享口令文本或短链，自动剥离追踪参数并执行 20 次独立真机采样。
- **安全消费护栏**：支持按密钥分配权限与每日积分熔断上限，真人搜下单强制先报价、用户确认后再扣费。

---

## 快速开始（3 步接入）

### 第 1 步：获取专属 API Key
登录 [抖达那工作台 · AI 助手与开放接口](https://doudana.com/ai-assistant)，点击 **「一键生成专属 Key」** 获取 `ddn_live_xxx` 密钥。

### 第 2 步：安装技能包

#### 方式 A：腾讯 WorkBuddy 桌面端导入（推荐运营同学）
1. 点击下载最新技能包 👉 [**doudana-blue-term-skill.zip**](https://github.com/dicdoker-rgb/doudana-blue-term-skill/releases/latest/download/doudana-blue-term-skill.zip)
2. 打开 WorkBuddy → 左侧 **「技能（Skills）」** → 点击 **「添加技能」**，将 `.zip` 压缩包拖入即可完成安装。
3. 在对话框发送一句话完成绑定：
   > 将我的抖达那 API Key 配置为 `ddn_live_你的密钥`，并帮我查看当前关注的视频蓝词情况。

#### 方式 B：Claude Code / Cursor / Codex / 命令行一键安装
直接把下面这句话发给你的 AI 助手：
```text
请从 https://github.com/dicdoker-rgb/doudana-blue-term-skill 安装 doudana-blue-term 技能，并将我的 API Key 配置为 ddn_live_你的密钥
```
或手动克隆至技能目录：
```bash
git clone https://github.com/dicdoker-rgb/doudana-blue-term-skill.git ~/.claude/skills/doudana-blue-term
node ~/.claude/skills/doudana-blue-term/scripts/doudana.mjs setup --key "ddn_live_你的密钥"
```

---

## 常用自然语言提问示例

- **日常巡检**：「帮我查一下我在抖达那关注的所有视频，列出目标蓝词、最新命中率和互动数据，标出掉词的视频。」
- **即时测词**：「帮我查一下这条抖音口令的『联苯乙酸凝胶』蓝词出没出：`7.43 复制打开抖音... https://v.douyin.com/xxxx/`」
- **真人搜补量**：「给未命中的那条视频报个 20 次真人搜的价格，我确认后再帮我下单。」

---

## 开放 API 接口一览（`https://doudana.com/api/v1`）

所有请求携带请求头 `Authorization: Bearer ddn_live_xxx`：

| 方法与路径 | 所需权限 | 说明 |
| :--- | :--- | :--- |
| `GET /account` | `blue:read` | 查询积分余额、单价、可用品牌与目标词库 |
| `GET /blue-terms/videos` | `blue:read` | 分页获取关注视频列表、命中率 `hitRatePercent` 与四维互动 |
| `GET /blue-terms/videos/:videoId` | `blue:read` | 获取单条视频历史采样记录、定时计划与真人搜概况 |
| `POST /blue-terms/queries` | `blue:query` | 提交抖音口令/链接执行 20 次真机蓝词采样 |
| `GET /blue-terms/queries/:runId` | `blue:read` | 查询单轮蓝词采样状态与出词分布 |
| `POST /blue-terms/schedules` | `blue:query` | 开启或更新定时蓝词监控 |
| `GET /real-search/videos/:videoId` | `blue:read` | 查询视频真人搜单价、剩余额度与历史订单 |
| `POST /real-search/orders` | `real_search:order` | 提交真人搜订单（需携带 `Idempotency-Key: <UUID>`） |
