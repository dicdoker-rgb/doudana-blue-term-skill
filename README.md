# 抖达那蓝词助手 Skill（Doudana Blue-Term & Real-Search Skill）

一键让你的 AI 助手（**腾讯 WorkBuddy / Claude Code / Cursor / Codex / OpenClaw**）随时查询你关注的抖音视频评论区置顶蓝词（「大家都在搜」）命中率、即时测蓝词、按需补真人搜。

- **高可读性结构化报表**：内置可视化进度条、红黄绿三色预警标签与诊断卡片约束，告别杂乱 JSON 文本。
- **零依赖开箱即用**：内置 `Node.js` 与 `Python 3` 标准库双脚本，Windows / macOS / Linux 无需安装任何第三方包。
- **口令自动清洗**：支持直接丢入抖音分享口令文本或短链，自动剥离追踪参数并执行 20 次独立真机采样。
- **安全消费护栏**：支持按密钥分配权限与每日消费熔断上限，真人搜下单强制先出报价单、用户确认后再扣费。

---

## AI 助手输出效果预览

### 1. 日常一句话巡检：「查看我关注的视频今天蓝词情况」

> ### 📊 抖达那蓝词监控巡检总览
> **关注视频**：共 **3** 条 ｜ 🟢 **稳定命中**：1 条 ｜ 🟡 **波动预警**：1 条 ｜ 🔴 **掉词未出**：1 条
>
> | # | 状态 | 视频标题 / 作者 | 目标蓝词 | 20次真机命中率 | 实际评论区置顶出词（完整全量） | 互动数据 (赞/评/藏/转) |
> | :-: | :--- | :--- | :--- | :--- | :--- | :--- |
> | 1 | 🟢 稳定 | **男性过了55岁记好2个方法**<br>@大刘医生 | `联苯乙酸凝胶` | `██████████` **100%** (20/20) | `联苯乙酸凝胶` (20) | 👍1,249 · 💬87 · ⭐609 · ↗️212 |
> | 2 | 🟡 波动 | **查出肝硬化先别绝望**<br>@王玉娟医生 | `肝硬化腹水是怎么形成的` | `████░░░░░░` **40%** (8/20) | `肝硬化腹水是怎么形成的` (8)<br>`肝硬化早期症状有哪些` (7)<br>`门脉高压解决办法` (3)<br>`门静脉高压可以恢复吗` (2) | 👍67 · 💬6 · ⭐16 · ↗️1 |
> | 3 | 🔴 掉词 | **慢性荨麻疹反复发作怎么办**<br>@皮肤科主任 | `依巴斯汀片` | `░░░░░░░░░░` **0%** (0/20) | `慢性荨麻疹怎么断根` (12)<br>`荨麻疹最快止痒方法` (3)<br>未出蓝词 (5) | 👍312 · 💬41 · ⭐98 · ↗️19 |
>
> 🚨 **异常提醒**：`#3` 当前目标词 **0% 未命中**，`#2` 处于 **40%** 多词竞争波动期。如需复查或给 `#3` 测算真人搜补量报价，请直接告诉我。

### 2. 真人搜补量二次确认卡片：「给 #2 报 20 次真人搜价格」

> ### 🧾 真人搜补量 · 下单前确认单
> | 项目 | 详情 |
> | :--- | :--- |
> | **目标作品** | 查出肝硬化先别绝望，它不是绝症...（@王玉娟医生） |
> | **搜索目标词** | `肝硬化腹水是怎么形成的` |
> | **真人搜单价** | `¥0.40` / 次 |
> | **拟下单数量** | **20 次**（剩余可下额度：10,000 次） |
> | **预计扣费合计** | **¥8.00** |
> | **当前账户余额** | `¥56.00`（✅ 余额充足） |
>
> ⚠️ **请回复「确认下单」**，我将立即为您提交这笔 **¥8.00** 的真人搜订单；未确认前不会产生任何扣费。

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

## 开放 API 接口一览（`https://doudana.com/api/v1`）

所有请求携带请求头 `Authorization: Bearer ddn_live_xxx`：

| 方法与路径 | 所需权限 | 说明 |
| :--- | :--- | :--- |
| `GET /account` | `blue:read` | 查询账户余额、单价、当前密钥今日消耗与可用品牌词库 |
| `GET /blue-terms/videos` | `blue:read` | 分页获取关注视频列表、命中率 `hitRatePercent` 与四维互动 |
| `GET /blue-terms/videos/:videoId` | `blue:read` | 获取单条视频历史采样记录、定时计划与真人搜概况 |
| `POST /blue-terms/queries` | `blue:query` | 提交抖音口令/链接执行 20 次真机蓝词采样 |
| `GET /blue-terms/queries/:runId` | `blue:read` | 查询单轮蓝词采样状态与出词分布 |
| `POST /blue-terms/schedules` | `blue:query` | 开启或更新定时蓝词监控 |
| `GET /real-search/videos/:videoId` | `blue:read` | 查询视频真人搜单价、剩余额度与历史订单 |
| `POST /real-search/orders` | `real_search:order` | 提交真人搜订单（需携带 `Idempotency-Key: <UUID>`） |
