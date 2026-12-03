---
name: doudana-blue-term
description: 查询与管理 Doudana 抖音视频评论区置顶蓝词。适用于关注巡检、按一个或多个目标词核验视频、管理目标词和备选词、定时监控及真人搜下单。
metadata:
  openclaw:
    requires:
      anyBins: ["node", "python3", "python"]
---

# Doudana 蓝词监控与真人搜助手

## 1. 调用方式（优先快路径）
- 已挂载 Doudana MCP 时直接使用 MCP 工具。只查已有结果用 `doudana_videos` 或 `doudana_video`，发起新一轮核验才用 `doudana_query`。
- **如果使用 CLI 脚本**：直接运行当前技能目录下的 `scripts/doudana.mjs`（无 Node 时换 `scripts/doudana.py`）：
  ```bash
  node "<技能目录>/scripts/doudana.mjs" <command> [options]
  ```
- **首次未绑定密钥**（`401` 或提示未配置）：先自我介绍（4项能力：关注巡检、口令测词、定时监控、真人搜补量），并引导前往 `https://doudana.com/ai-assistant` 生成 `ddn_live_xxx` 密钥，拿到后运行 `setup --key ddn_live_xxx` 绑定并提醒余额状态（若余额 `< ¥5.00`，提示“查词免费，用定时或真人搜请前往 `https://doudana.com/points` 充值”）。
- 看词库或选词用 `doudana_words`，只保存新主词和备选词用 `doudana_add_word`。需要按多个主词查同一条视频时，把同品牌已保存的主词一次传给 `doudana_query` 的 `words`。备选词自动参与命中。若有品牌歧义，请用户选品牌。已有视频复查可以省略目标词。
- 查词时指定一个新词，站点会同时保存它。收到多个未保存的词时，按用户的意思添加，成功后再提交同一轮查询。

## 2. 极速输出规范（直接复用 `summaryMarkdown`，不复读冗余信息）
1. 直接展示工具摘要。巡检默认每条视频一行。要看一条就用 `doudana_video`，用户要展开本页才传 `details: true`。详细模式完整展示标题、出词和占比。模板见 [references/templates.md](references/templates.md)。
2. 新核验默认等待结果。工具返回「排队中」或「查询中」时，继续用该任务编号调用 `doudana_query_status`，CLI 用返回的 `resumeCommand`。完成或失败后再给最终结果，同一轮只提交一次。超过约 90 秒仍无结果时，告知当前进度和任务编号。用户明确只要提交或查看当前进度时才传 `wait: false`（CLI 用 `--no-wait`）。
3. 展示时用 `#1`、`#2` 指代视频。出词统计使用百分比。
4. **计费口径**：平台统一采用人民币「账户余额（`¥X.XX`）」结算，**严禁出现“积分”字样**。
5. **真人搜下单**：先调用 `real-search-quote` 展示报价，得到用户明确确认后才加 `--confirm` 下单。

## 3. 常用 CLI 子命令速查
- `setup --key "ddn_live_xxx"` — 绑定密钥并输出自我介绍与余额/充值提醒
- `account` — 查看账户余额、单价参考与充值提醒
- `videos [--page 1] [--status matched|unmatched|checking|failed] [--q "词"] [--details]` — 关注视频巡检
- `words [--page 1]` — 查看主词、备选词和品牌
- `add-word --word "主词" [--brand "品牌"] [--alternative "备选词"]...` — 保存目标词
- `query --url "抖音口令或链接" --word "目标蓝词" [--no-wait]` 或 `query --video-id <id>` — 提交并等待新查询
- `query --video-id '#1' --word "主词 A" --word "主词 B"` — 同一轮查多个已保存的同品牌主词，定时监控同样支持重复传 `--word`
- `query-status --run-id <任务编号> [--no-wait]` — 续查指定任务的结果
- `schedule --url "链接" --word "词" --interval 60` / `schedule-toggle --id <id> --enabled false`
- `real-search-quote --video-id <id> --quantity 20` → 确认后 `real-search-order --video-id <id> --quantity 20 --confirm`
（仅需脚本二次读取全量原始 JSON 字段时追加 `--json`）
