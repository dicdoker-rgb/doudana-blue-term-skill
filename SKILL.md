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
- 用户发来抖音视频链接、分享口令，或要求复查时，先用 `doudana_query_quote` 报价，再用 `doudana_query` 发起新一轮。重复发来同一视频也重新报价。明确要看已有结果用 `doudana_video`，批量巡检用 `doudana_videos`。
- **如果使用 CLI 脚本**：直接运行当前技能目录下的 `scripts/doudana.mjs`（无 Node 时换 `scripts/doudana.py`）：
  ```bash
  node "<技能目录>/scripts/doudana.mjs" <command> [options]
  ```
- **首次未绑定密钥**（`401` 或提示未配置）时，简介关注巡检、口令测词、定时监控与真人搜，再引导前往 `https://doudana.com/ai-assistant` 获取密钥并用 `setup --key ddn_live_xxx` 绑定。
- 用户已给出目标词时直接使用。没给词时先沿用原词，若接口提示没有配置目标词，读 `doudana_words`，列出当前品牌的主词请用户选，选好后沿用刚发的视频。只有选词会跨品牌时才请用户指出品牌。多主词核验用同品牌的 `words` 一次提交，备选词自动计入命中。只保存新主词和备选词用 `doudana_add_word`。
- 查词时指定一个新词，站点会同时保存它。收到多个未保存的词时，按用户的意思添加，成功后再提交同一轮查询。

## 2. 极速输出规范（直接复用 `summaryMarkdown`，不复读冗余信息）
1. 最终回答直接展示工具的 Markdown。视频、目标词和状态之后，依次显示互动、采集时间和实际出词比例；较上次同目标的变化由工具标在数字旁。巡检默认每条一行，展开本页时传 `details: true`。参见 [播报模板](references/templates.md)。
2. 等待统一说「查询中」。对话里先用 `wait: false` 提交（CLI 用 `--no-wait`）；收到任务编号后发进度消息「已提交，查询中。」，马上按这个编号用 `doudana_query_status` 或 `resumeCommand` 继续等。暂时读不到时也用原编号续查。同一轮只提交一次，约 90 秒仍无结果时给出任务编号。用户只想提交或看当前进度时，可返回当时状态。
3. 展示时用 `#1`、`#2` 指代视频。出词统计使用百分比。
4. **蓝词查询**先报价。每个账号的每条视频首查免费，复查按后台配置收费。本轮价格为 0 可直接提交；有费用时，先展示人民币金额与余额，请用户明确确认。按本次报价传 `expectedPriceCents`（CLI 用 `--expected-price-cents`）。价格变动时重新报价和确认。资金变动请求有不明确的网络结果时，使用同一次操作编号重试。
5. **定时监控**用 `doudana_schedule_quote` 确认总时长、查询间隔和费用，每满 24 小时折成 1 天。用户确认后用 `doudana_schedule` 提交同样的参数和 `expectedPriceCents`。已有任务启停只用任务编号。
6. **真人搜**新订单每笔至少 50 次，报价默认 50 次。先用 `doudana_real_search_quote` 展示目标词、次数、单价和预计扣费。用户明确同意后，提交报价返回的视频编号、次数、目标词和单价，并传入 `confirm: true` 与本次操作编号。单价或目标词变化时重新报价并确认。提交结果不明确时用原操作编号和参数重试。

## 3. 常用 CLI 子命令速查
- `setup --key "ddn_live_xxx"` — 绑定密钥并输出自我介绍与余额/充值提醒
- `account` — 查看账户余额、单价参考与充值提醒
- `videos [--page 1] [--status matched|unmatched|checking|failed] [--q "词"] [--details]` — 关注视频巡检
- `words [--page 1]` — 查看主词、备选词和品牌
- `add-word --word "主词" [--brand "品牌"] [--alternative "备选词"]...` — 保存目标词
- `query-quote --video-id <id>` 或 `query-quote --url "抖音口令或链接"` — 本轮报价
- `query --video-id <id> --expected-price-cents <分> [--no-wait]` — 按报价提交新查询
- `query --video-id '#1' --word "主词 A" --word "主词 B"` — 同一轮查多个已保存的同品牌主词，定时监控同样支持重复传 `--word`
- `query-status --run-id <任务编号> [--no-wait]` — 续查指定任务的结果
- `schedule-quote --days 1 --hours 6 --interval 60` → 确认后 `schedule --video-id <id> --word "词" --days 1 --hours 6 --interval 60 --expected-price-cents <分>`
- `schedule-toggle --id <id> --enabled false` — 暂停原定时监控
- `real-search-quote --video-id <id> --quantity 50` → 确认后 `real-search-order --video-id <id> --quantity 50 --unit-price-cents <报价单价分> --target-word "报价目标词" --confirm --idempotency-key <操作UUID>`
（仅需脚本二次读取全量原始 JSON 字段时追加 `--json`）
