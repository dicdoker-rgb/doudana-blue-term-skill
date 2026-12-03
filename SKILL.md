---
name: doudana-blue-term
description: 查询与管理 Doudana 抖音视频评论区置顶蓝词（大家都在搜）监控及真人搜下单。当用户查看关注视频蓝词、检查掉词、测抖音口令/链接蓝词比例、管理定时监控或下真人搜时使用。
metadata:
  openclaw:
    requires:
      anyBins: ["node", "python3", "python"]
---

# Doudana 蓝词监控与真人搜助手

## 1. 调用方式（优先快路径）
- **如果当前环境已挂载 Doudana MCP 工具**（`doudana_account`、`doudana_videos`、`doudana_query`、`doudana_real_search_quote`、`doudana_real_search_order`）：**直接调用 MCP 工具**，不要再开终端执行脚本，最快一轮出结果。
- **如果使用 CLI 脚本**：直接运行当前技能目录下的 `scripts/doudana.mjs`（无 Node 时换 `scripts/doudana.py`）：
  ```bash
  node "<技能目录>/scripts/doudana.mjs" <command> [options]
  ```
- **首次未绑定密钥**（`401` 或提示未配置）：先自我介绍（4项能力：关注巡检、口令测词、定时监控、真人搜补量），并引导前往 `https://doudana.com/ai-assistant` 生成 `ddn_live_xxx` 密钥，拿到后运行 `setup --key ddn_live_xxx` 绑定并提醒余额状态（若余额 `< ¥5.00`，提示“查词免费，用定时或真人搜请前往 `https://doudana.com/points` 充值”）。

## 2. 极速输出规范（直接复用 `summaryMarkdown`，不复读冗余信息）
1. **直接展示返回里的 `summaryMarkdown`**：脚本默认只返回精简的 `summaryMarkdown` 与编号索引 `refs`（如 `#1` 对应 `videoId`），**直接按 `summaryMarkdown` 原样输出**并在末尾补 1~2 句针对掉词/波动视频的操作建议即可（详细示例见按需阅读的 [references/templates.md](references/templates.md)）。
2. **禁止项**：严禁输出原始 JSON、严禁把 36 位 `videoId` 放进正文字段（可用 `#1`、`#2` 指代）、严禁出现具体采样/样本数字（只写百分比 `%`）、**严禁缩略或省略任何蓝词与视频标题**。
3. **计费口径**：平台统一采用人民币「账户余额（`¥X.XX`）」结算，**严禁出现“积分”字样**。
4. **真人搜安全铁律**：严禁未经用户明确确认直接执行下单！必须先调用 `real-search-quote` 展示报价确认单，等用户回复确认后才加 `--confirm` 下单。

## 3. 常用 CLI 子命令速查
- `setup --key "ddn_live_xxx"` — 绑定密钥并输出自我介绍与余额/充值提醒
- `account` — 查看账户余额、单价参考与充值提醒
- `videos [--page 1] [--status matched|unmatched|checking|failed] [--q "词"]` — 关注视频逐条播报
- `query --url "抖音口令或链接" --word "目标蓝词" --wait`（或 `--video-id <id> --wait`）— 即时查蓝词
- `schedule --url "链接" --word "词" --interval 60` / `schedule-toggle --id <id> --enabled false`
- `real-search-quote --video-id <id> --quantity 20` → 确认后 `real-search-order --video-id <id> --quantity 20 --confirm`
（仅需脚本二次读取全量原始 JSON 字段时追加 `--json`）
