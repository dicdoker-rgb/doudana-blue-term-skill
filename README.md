# 抖达那蓝词助手 Skill（Doudana Blue-Term & Real-Search Skill）

一键让你的 AI 助手（**腾讯 WorkBuddy / Claude Code / Cursor / Codex / OpenClaw**）随时查询你关注的抖音视频评论区置顶蓝词（「大家都在搜」）展现占比、即时测蓝词、按需补真人搜。

- **横向多列百分比报表**：自动展开多列完整展示每一个置顶出词全文与展现比例，不截断词名、不堆砌底层杂乱字段。
- **零依赖开箱即用**：内置 `Node.js` 与 `Python 3` 标准库双脚本，Windows / macOS / Linux 无需安装任何第三方包。
- **口令自动清洗**：支持直接丢入抖音分享口令文本或短链，自动剥离追踪参数并完成真机核验。
- **安全消费护栏**：支持按密钥分配权限与每日消费熔断上限，真人搜下单强制先出报价单、用户确认后再从账户余额扣费。

---

## AI 助手输出效果预览

### 1. 日常一句话巡检：「查看我关注的视频今天蓝词情况」

> ### 📊 抖达那蓝词监控巡检总览
> **关注视频**：共 **3** 条 ｜ 🟢 **稳定**：1 条 ｜ 🟡 **波动**：1 条 ｜ 🔴 **掉词**：1 条
>
> | # | 状态 | 视频标题 / 作者 | 目标蓝词 | 目标词占比 | 置顶出词 1 | 置顶出词 2 | 置顶出词 3 | 置顶出词 4 | 互动 (赞/评/藏/转) |
> | :-: | :-: | :--- | :--- | :-: | :--- | :--- | :--- | :--- | :--- |
> | 1 | 🟢 稳定 | **男性过了55岁记好2个方法** · @大刘医生 | `联苯乙酸凝胶` | **100%** | 联苯乙酸凝胶 **100%** | — | — | — | 👍1,249 · 💬87 · ⭐609 · ↗️212 |
> | 2 | 🟡 波动 | **查出肝硬化先别绝望** · @王玉娟医生 | `肝硬化腹水是怎么形成的` | **40%** | 肝硬化腹水是怎么形成的 **40%** | 肝硬化早期症状有哪些 **35%** | 门脉高压解决办法 **15%** | 门静脉高压可以恢复吗 **10%** | 👍67 · 💬6 · ⭐16 · ↗️1 |
> | 3 | 🔴 掉词 | **慢性荨麻疹反复发作怎么办** · @皮肤科主任 | `依巴斯汀片` | **0%** | 慢性荨麻疹怎么断根 **60%** | 荨麻疹最快止痒方法 **15%** | 未出蓝词 **25%** | — | 👍312 · 💬41 · ⭐98 · ↗️19 |
>
> 🚨 **异常提醒**：`#3` 目标词当前占比 **0%**，`#2` 目标词占比 **40%**（与 `肝硬化早期症状有哪些` 35% 分流）。如需复查或给 `#3` 测算真人搜补量报价，请直接告诉我。

### 2. 真人搜补量二次确认卡片：「给 #2 报 20 次真人搜价格」

> ### 🧾 真人搜补量 · 下单前确认单
> | 项目 | 详情 |
> | :--- | :--- |
> | **目标作品** | 查出肝硬化先别绝望（@王玉娟医生） |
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
| `GET /blue-terms/videos` | `blue:read` | 分页获取关注视频列表、目标词占比 `hitRatePercent` 与各出词分布 |
| `GET /blue-terms/videos/:videoId` | `blue:read` | 获取单条视频历史核验记录、定时计划与真人搜概况 |
| `POST /blue-terms/queries` | `blue:query` | 提交抖音口令/链接执行真机蓝词核验 |
| `GET /blue-terms/queries/:runId` | `blue:read` | 查询单轮蓝词核验状态与各词占比 |
| `POST /blue-terms/schedules` | `blue:query` | 开启或更新定时蓝词监控 |
| `GET /real-search/videos/:videoId` | `blue:read` | 查询视频真人搜单价、剩余额度与历史订单 |
| `POST /real-search/orders` | `real_search:order` | 提交真人搜订单（需携带 `Idempotency-Key: <UUID>`） |
