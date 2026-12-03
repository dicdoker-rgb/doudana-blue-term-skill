---
name: doudana-blue-term
description: 查询与管理抖达那（Doudana）抖音视频评论区置顶蓝词（大家都在搜）监控及真人搜补量订单。当用户要求查看关注的视频蓝词情况、检查蓝词是否掉词、查询抖音分享口令或视频链接的蓝词命中率、设置蓝词定时监控，或为视频下真人搜订单时使用此技能。
---

# 抖达那蓝词监控与真人搜助手（Doudana Blue-Term Skill）

通过抖达那开放接口（`https://doudana.com/api/v1`），让 AI 助手随时帮您查询关注视频的评论区置顶蓝词（「大家都在搜」）20 次真机采样命中率、四维互动数据，并按需下达真人搜订单。

## 1. 运行环境与脚本选择

本技能提供**零第三方依赖**的双运行时脚本，优先使用 `node` 执行 `scripts/doudana.mjs`；若当前环境无 Node.js，可改用 `python3` / `python` 执行同目录的 `scripts/doudana.py`（参数完全一致）：

```bash
node "<技能目录>/scripts/doudana.mjs" <command> [options]
# 或
python "<技能目录>/scripts/doudana.py" <command> [options]
```

配置文件默认保存在用户本机 `~/.doudana/config.json`（也可通过环境变量 `DOUDANA_API_KEY` 传入）。

## 2. 首次绑定 API Key

当用户提供 `ddn_live_` 开头的 API Key 时，立即运行：

```bash
node "<技能目录>/scripts/doudana.mjs" setup --key "ddn_live_xxx"
```

- 该命令会将密钥安全保存至 `~/.doudana/config.json`，并自动调用 `/account` 验证连通性、返回当前积分余额与可用品牌词库。
- 若未配置密钥或返回 `401`，请引导用户登录 `https://doudana.com/ai-assistant` 点击 **「一键生成专属 Key」**。

## 3. 核心操作指令

### 3.1 查看账户余额、单价与目标词库
```bash
node "<技能目录>/scripts/doudana.mjs" account
```

### 3.2 查询我关注的视频蓝词情况（日常巡检首选）
```bash
# 查看全部关注视频（含命中率 hitRatePercent、实际出词 terms、四维互动数据）
node "<技能目录>/scripts/doudana.mjs" videos

# 按状态筛选：matched（已命中）| unmatched（未命中）| checking（采集中）| failed（失败）
node "<技能目录>/scripts/doudana.mjs" videos --status unmatched

# 按关键词搜索标题/作者/蓝词
node "<技能目录>/scripts/doudana.mjs" videos --q "联苯乙酸凝胶"
```

**汇报规范**：向用户展示关注视频列表时，请清晰整理为表格，包含：**视频标题/作者**、**目标蓝词**、**最新状态与命中率（如 `20/20 · 100%`）**、**实际出现的置顶词**、**点赞/评论/收藏**，并重点标出掉词或未命中的视频。

### 3.3 即时查询某条抖音视频/口令的蓝词（20 次真机采样）
支持直接传入完整的**抖音分享口令文本**、`v.douyin.com` 短链或 `douyin.com/video/...` 长链（服务端会自动剥离口令与追踪参数）：

```bash
# 新视频或指定目标词即时查询，--wait 会自动等待真机采样完成（约 5~35 秒）
node "<技能目录>/scripts/doudana.mjs" query --url "7.43 复制打开抖音... https://v.douyin.com/xxxx/" --word "联苯乙酸凝胶" --wait

# 对关注列表中已有的视频重新查词（无需重复传 word）
node "<技能目录>/scripts/doudana.mjs" query --video-id "<videoId>" --wait
```

### 3.4 查看单条视频历史记录与真人搜进度
```bash
node "<技能目录>/scripts/doudana.mjs" video --video-id "<videoId>"
```

### 3.5 开启或启停定时蓝词监控
```bash
# 开启定时监控（interval 支持 15 / 30 / 60 / 120 / 360 / 720 / 1440 分钟）
node "<技能目录>/scripts/doudana.mjs" schedule --url "<链接或口令>" --word "联苯乙酸凝胶" --interval 60

# 暂停或恢复定时任务
node "<技能目录>/scripts/doudana.mjs" schedule-toggle --id "<scheduleId>" --enabled false
```

### 3.6 真人搜报价与下单（严格执行二次确认！）

> **安全红线**：真人搜下单会消耗用户账户积分。**在任何情况下，禁止未经用户明确同意直接执行 `real-search-order`！**
> 必须严格按以下两步执行：
> 1. 先运行 `real-search-quote` 获取当前单价、目标蓝词、剩余可下额度与账户余额，向用户汇报**视频标题、目标词、拟下单数量、预计消耗总积分**；
> 2. 收到用户明确回复「确认 / 下单」后，再携带 `--confirm` 执行下单。

```bash
# 第一步：获取真人搜报价（不扣费）
node "<技能目录>/scripts/doudana.mjs" real-search-quote --video-id "<videoId>" --quantity 20

# 第二步：用户明确确认后提交订单（自动生成 UUID 幂等键防重扣）
node "<技能目录>/scripts/doudana.mjs" real-search-order --video-id "<videoId>" --quantity 20 --confirm
```
