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
- 用户发来抖音视频链接、分享口令，或明确要求复查时，用 `doudana_query` 发起新一轮。同一个视频再次发来也复查。明确要看已有结果用 `doudana_video`，批量巡检用 `doudana_videos`。
- **如果使用 CLI 脚本**：直接运行当前技能目录下的 `scripts/doudana.mjs`（无 Node 时换 `scripts/doudana.py`）：
  ```bash
  node "<技能目录>/scripts/doudana.mjs" <command> [options]
  ```
- **首次未绑定密钥**（`401` 或提示未配置）：先自我介绍（4项能力：关注巡检、口令测词、定时监控、真人搜补量），并引导前往 `https://doudana.com/ai-assistant` 生成 `ddn_live_xxx` 密钥，拿到后运行 `setup --key ddn_live_xxx` 绑定并提醒余额状态（若余额 `< ¥5.00`，提示“查词免费，用定时或真人搜请前往 `https://doudana.com/points` 充值”）。
- 用户已给出目标词就直接提交。没给词时先按原词复查，若接口提示该视频还没有配置目标词，读 `doudana_words`，列出当前品牌的主词请用户选，选好后沿用刚发的视频。只有选词会跨品牌时才请用户指出品牌。多主词核验用同品牌的 `words` 一次提交，备选词自动计入命中。只保存新主词和备选词用 `doudana_add_word`。
- 查词时指定一个新词，站点会同时保存它。收到多个未保存的词时，按用户的意思添加，成功后再提交同一轮查询。

## 2. 极速输出规范（直接复用 `summaryMarkdown`，不复读冗余信息）
1. 最终回答直接展示工具的 Markdown。视频、目标词和状态之后，依次显示互动、采集时间和实际出词比例；较上次同目标的变化由工具标在数字旁。巡检默认每条一行，展开本页时传 `details: true`。参见 [播报模板](references/templates.md)。
2. 等待统一说「查询中」。对话里先用 `wait: false` 提交（CLI 用 `--no-wait`）；收到任务编号后发进度消息「已提交，查询中。」，马上按这个编号用 `doudana_query_status` 或 `resumeCommand` 继续等。暂时读不到时也用原编号续查。同一轮只提交一次，约 90 秒仍无结果时给出任务编号。用户只想提交或看当前进度时，可返回当时状态。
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
