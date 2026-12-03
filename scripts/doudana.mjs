#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const DEFAULT_BASE_URL = 'https://doudana.com/api/v1'
const CONFIG_DIR = join(homedir(), '.doudana')
const CONFIG_FILE = join(CONFIG_DIR, 'config.json')

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const eq = token.indexOf('=')
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1)
      } else {
        const key = token.slice(2)
        const next = argv[i + 1]
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next
          i += 1
        } else {
          flags[key] = true
        }
      }
    } else {
      positional.push(token)
    }
  }
  return { command: positional[0] || 'help', positional: positional.slice(1), flags }
}

function loadConfig() {
  let fileCfg = {}
  if (existsSync(CONFIG_FILE)) {
    try {
      fileCfg = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'))
    } catch {
      fileCfg = {}
    }
  }
  return {
    apiKey: process.env.DOUDANA_API_KEY || fileCfg.apiKey || '',
    baseUrl: (process.env.DOUDANA_BASE_URL || fileCfg.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, ''),
  }
}

function saveConfig(cfg) {
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + '\n', 'utf8')
  try {
    if (process.platform !== 'win32') chmodSync(CONFIG_FILE, 0o600)
  } catch {
    // ignore chmod issues on non-POSIX filesystems
  }
}

async function apiRequest(cfg, method, path, body, extraHeaders = {}) {
  if (!cfg.apiKey) {
    throw new Error(
      '尚未配置 API Key。请前往 https://doudana.com/ai-assistant 生成密钥，并运行 setup --key ddn_live_xxx'
    )
  }
  const response = await fetch(`${cfg.baseUrl}/${path.replace(/^\/+/, '')}`, {
    method,
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) DoudanaSkill/1.0',
      Authorization: `Bearer ${cfg.apiKey}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = payload?.detail || `HTTP ${response.status}`
    throw new Error(detail)
  }
  return payload
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function cleanInline(text) {
  return String(text ?? '—').replace(/`/g, "'").replace(/\s+/g, ' ').trim()
}

function pctText(part, total) {
  if (!total || total <= 0) return '0%'
  const val = Math.round((part / total) * 1000) / 10
  return Number.isInteger(val) ? `${val}%` : `${val.toFixed(1)}%`
}

function formatEngagementLine(eng) {
  if (!eng) return '- **互动数据**：暂无'
  return `- **互动数据**：👍 点赞 \`${eng.likes ?? '0'}\` · 💬 评论 \`${eng.comments ?? '0'}\` · ⭐ 收藏 \`${eng.favorites ?? '0'}\` · ↗️ 分享 \`${eng.shares ?? '0'}\``
}

function statusText(checking, rate, fallbackStatus) {
  if (checking) return '⏳ 采集中'
  if (rate == null) return `⚪ ${fallbackStatus || '待查'}`
  if (rate >= 80) return `🟢 稳定命中（**${rate}%**）`
  if (rate > 0) return `🟡 波动命中（**${rate}%**）`
  return '🔴 掉词未命中（**0%**）'
}

function extractTermRatios(dist) {
  if (!dist) return []
  if (Array.isArray(dist.terms) && dist.terms.some((t) => typeof t.ratio === 'string')) {
    const list = dist.terms.map((t) => ({
      word: t.word,
      ratio: t.ratio,
      isAbsent: false,
    }))
    if (dist.absentPercent && dist.absentPercent > 0) {
      list.push({
        word: '未出蓝词',
        ratio: dist.absentRatio || `${dist.absentPercent}%`,
        isAbsent: true,
      })
    }
    return list
  }
  if (!dist.sampleCount || dist.sampleCount <= 0) return []
  const total = dist.sampleCount
  const list = (dist.terms || []).map((t) => ({
    word: t.word,
    ratio: pctText(t.count, total),
    isAbsent: false,
  }))
  if (dist.absentCount > 0) {
    list.push({
      word: '未出蓝词',
      ratio: pctText(dist.absentCount, total),
      isAbsent: true,
    })
  }
  return list
}

function renderSingleVideoBlock({ index, title, author, url, target, checking, rate, fallbackStatus, engagement, termRatios }) {
  const prefix = index != null ? `#${index} ` : ''
  const authorPart = author ? `@${cleanInline(author)} · ` : ''
  const linkPart = url ? `[查看作品](${url})` : ''
  const metaParen = authorPart || linkPart ? `（${authorPart}${linkPart}）` : ''
  const line1 = `**${prefix}《${cleanInline(title)}》**${metaParen} ｜ **目标词**：\`${cleanInline(target || '未设')}\` ｜ **状态**：${statusText(checking, rate, fallbackStatus)}`
  const line2 = formatEngagementLine(engagement)
  const termLines = termRatios.length
    ? termRatios.map((item, idx) =>
        item.isAbsent
          ? `- **未出蓝词** —— **${item.ratio}**`
          : `- **出词 ${idx + 1}**：\`${cleanInline(item.word)}\` —— **${item.ratio}**`
      )
    : ['- **出词情况**：暂无出词记录']
  return [line1, line2, ...termLines].join('\n')
}

function sanitizeVideoForAgent(it) {
  const termRatios = extractTermRatios(it.distribution).map(({ word, ratio }) => ({ word, ratio }))
  return {
    id: it.id,
    title: it.title,
    author: it.author,
    url: it.url,
    target: it.target,
    status: it.status,
    checking: it.checking,
    targetHitRatio: it.hitRatePercent != null ? `${it.hitRatePercent}%` : null,
    hitRatePercent: it.hitRatePercent,
    termRatios,
    engagement: it.engagement,
    lastCheckedAt: it.lastCheckedAt,
  }
}

function renderVideosMarkdown(res) {
  const items = res.items || []
  let stable = 0
  let warning = 0
  let dropped = 0
  let pending = 0
  for (const it of items) {
    if (it.checking || it.hitRatePercent == null) pending += 1
    else if (it.hitRatePercent >= 80) stable += 1
    else if (it.hitRatePercent > 0) warning += 1
    else dropped += 1
  }

  const summaryHeader =
    `### 📊 关注视频蓝词播报（当前页 ${items.length} 条 / 总计 ${res.total ?? items.length} 条 ｜ 🟢 稳定 ${stable} · 🟡 波动 ${warning} · 🔴 掉词 ${dropped}` +
    (pending ? ` · ⏳ 待查 ${pending}` : '') +
    '）'

  const blocks = items.map((it, idx) =>
    renderSingleVideoBlock({
      index: idx + 1,
      title: it.title,
      author: it.author,
      url: it.url,
      target: it.target,
      checking: it.checking,
      rate: it.hitRatePercent,
      fallbackStatus: it.status,
      engagement: it.engagement,
      termRatios: extractTermRatios(it.distribution),
    })
  )

  if (!blocks.length) {
    return `${summaryHeader}\n\n当前暂无关注的监控视频。`
  }
  return `${summaryHeader}\n\n---\n\n${blocks.join('\n\n---\n\n')}`
}

function renderQueryMarkdown(res) {
  const run = res.run
  const result = run?.result
  const rate =
    result?.targetHitPercent != null
      ? result.targetHitPercent
      : result && result.sampleCount > 0
        ? Math.round((result.correctCount / result.sampleCount) * 1000) / 10
        : null
  const block = renderSingleVideoBlock({
    index: null,
    title: res.title,
    author: res.author,
    url: res.url,
    target: run?.target,
    checking: res.checking,
    rate,
    fallbackStatus: run?.status,
    engagement: result?.engagement,
    termRatios: extractTermRatios(result),
  })
  return `### 🎯 抖音评论区置顶蓝词 · 核验播报\n\n${block}`
}

function renderAccountWelcomeMarkdown(account, isFirstSetup = false) {
  const userName = escapeInlineName(account?.user?.name || account?.user?.username || '用户')
  const balanceCents = Number(account?.balanceCents ?? 0)
  const balanceYuan = account?.balanceYuan || '¥0.00'
  const scheduleYuan = account?.pricing?.blueTermScheduleYuan || '¥1.00'
  const realSearchYuan = account?.pricing?.realSearchUnitYuan || '待定'
  const lowBalance = balanceCents < 500
  const titleLine = isFirstSetup
    ? '### 👋 绑定成功！我是您的 Doudana 蓝词监控与真人搜助手'
    : '### 👋 Doudana 蓝词监控与真人搜助手 · 账户概览'

  const lines = [
    titleLine,
    '',
    '已为您接通 Doudana 真机蓝词监测系统，以后无需来回切换网页，在这里用自然语言就能随时使唤我：',
    '- **📊 关注列表日常巡检**：随时汇总关注视频的目标蓝词命中占比、掉词预警与全部真实出词分布；',
    '- **🎯 丢链接/口令即时测词**：直接发我一条抖音分享口令或作品链接，真机实时核验评论区置顶出词；',
    '- **⏱️ 定时监控管理**：一键为重点视频开启、调整或暂停定时蓝词追踪；',
    '- **🚀 真人搜补量下单**：对掉词或低占比视频，先帮您报价确认，确认后再从余额下单。',
    '',
    `- **绑定账号**：\`${userName}\``,
    `- **账户余额**：\`${balanceYuan}\` ｜ **收费参考**：即时查蓝词 **免费** · 定时监控 \`${scheduleYuan}\`/轮 · 真人搜 \`${realSearchYuan}\`/次`,
  ]

  if (lowBalance) {
    lines.push(
      `- **💡 余额与充值提醒**：当前余额仅 \`${balanceYuan}\`。**查看关注列表与即时查蓝词完全免费**；如需使用定时监控或真人搜补量，请先前往 [Doudana · 余额充值](https://doudana.com/points) 充值，以免任务无法开启。`
    )
  } else {
    lines.push('- **✅ 账户状态**：余额充足，各项查词、定时监控与真人搜下单均可正常使用。')
  }

  lines.push('', '💬 **现在就能对我说**：*“帮我查一下我关注的视频今天蓝词情况”*，或直接发一段抖音口令给我！')
  return lines.join('\n')
}

function escapeInlineName(text) {
  return String(text ?? '').replace(/`/g, "'").replace(/\s+/g, ' ').trim()
}

function renderQuoteMarkdown(q) {
  const affordText = q.canAfford
    ? '✅ 余额充足'
    : '❌ 余额不足，请前往 [Doudana · 余额充值](https://doudana.com/points) 充值'
  return [
    '### 🧾 真人搜补量 · 下单前确认单',
    `- **搜索目标词**：\`${q.targetWord || '未设置'}\``,
    `- **单价与数量**：\`${q.unitPriceYuan || '—'}\` / 次 × **${q.requestedQuantity} 次**（该作品剩余可下额度：${q.remainingQuota ?? '—'} 次）`,
    `- **预计扣费合计**：**${q.estimatedTotalYuan || '—'}**`,
    `- **当前账户余额**：\`${q.currentBalanceYuan || '—'}\`（${affordText}）`,
    '',
    `> ⚠️ **请回复「确认下单」**，我将立即为您提交这笔 **${q.estimatedTotalYuan || ''}** 的真人搜订单；未回复确认前不会扣费。`,
  ].join('\n')
}

async function main() {
  const { command, positional, flags } = parseArgs(process.argv.slice(2))

  if (command === 'help' || flags.help) {
    console.log(
      JSON.stringify(
        {
          skill: 'doudana-blue-term',
          commands: [
            'setup --key <ddn_live_xxx> [--base-url https://doudana.com/api/v1]',
            'account',
            'videos [--page 1] [--status matched|unmatched|checking|failed] [--view all|scheduled|temporary] [--q <keyword>]',
            'video --video-id <uuid>',
            'query [--url <口令或链接>] [--video-id <uuid>] [--word <目标蓝词>] [--brand <品牌名>] [--wait]',
            'schedule [--url <口令或链接>] [--video-id <uuid>] --word <目标蓝词> [--interval 60]',
            'schedule-toggle --id <scheduleId> --enabled <true|false>',
            'real-search-quote --video-id <uuid> [--quantity 20]',
            'real-search-order --video-id <uuid> --quantity <N> --confirm',
          ],
        },
        null,
        2
      )
    )
    return
  }

  if (command === 'setup') {
    const key = String(flags.key || positional[0] || '').trim()
    const baseUrl = String(flags['base-url'] || DEFAULT_BASE_URL)
      .trim()
      .replace(/\/+$/, '')
    if (!key.startsWith('ddn_live_')) {
      throw new Error('请提供以 ddn_live_ 开头的有效 Doudana API Key。')
    }
    const isFirstSetup = !existsSync(CONFIG_FILE)
    const cfg = { apiKey: key, baseUrl }
    const account = await apiRequest(cfg, 'GET', 'account')
    saveConfig(cfg)
    console.log(
      JSON.stringify(
        {
          summaryMarkdown: renderAccountWelcomeMarkdown(account, true),
          configured: true,
          isFirstSetup,
          configFile: CONFIG_FILE,
          baseUrl,
          account,
        },
        null,
        2
      )
    )
    return
  }

  const cfg = loadConfig()
  if (typeof flags['base-url'] === 'string') {
    cfg.baseUrl = flags['base-url'].replace(/\/+$/, '')
  }
  if (typeof flags.key === 'string') {
    cfg.apiKey = flags.key.trim()
  }

  if (command === 'account') {
    const res = await apiRequest(cfg, 'GET', 'account')
    console.log(
      JSON.stringify(
        {
          summaryMarkdown: renderAccountWelcomeMarkdown(res, false),
          ...res,
        },
        null,
        2
      )
    )
    return
  }

  if (command === 'videos') {
    const params = new URLSearchParams()
    if (flags.page) params.set('page', String(flags.page))
    if (flags.status) params.set('status', String(flags.status))
    if (flags.view) params.set('view', String(flags.view))
    if (flags.q) params.set('q', String(flags.q))
    const qs = params.toString()
    const res = await apiRequest(cfg, 'GET', 'blue-terms/videos' + (qs ? `?${qs}` : ''))
    console.log(
      JSON.stringify(
        {
          summaryMarkdown: renderVideosMarkdown(res),
          total: res.total,
          page: res.page,
          pageCount: res.pageCount,
          items: (res.items || []).map(sanitizeVideoForAgent),
        },
        null,
        2
      )
    )
    return
  }

  if (command === 'video') {
    const videoId = String(flags['video-id'] || positional[0] || '').trim()
    if (!videoId) throw new Error('请通过 --video-id 提供视频 UUID。')
    const res = await apiRequest(cfg, 'GET', `blue-terms/videos/${encodeURIComponent(videoId)}`)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (command === 'query') {
    const body = {}
    if (typeof flags.url === 'string') body.url = flags.url
    if (typeof flags['video-id'] === 'string') body.videoId = flags['video-id']
    if (typeof flags.word === 'string') body.word = flags.word
    if (typeof flags.brand === 'string') body.brand = flags.brand
    if (typeof flags['brand-id'] === 'string') body.brandId = flags['brand-id']
    const requestId = typeof flags['idempotency-key'] === 'string' ? flags['idempotency-key'] : randomUUID()

    const submitted = await apiRequest(cfg, 'POST', 'blue-terms/queries', body, {
      'Idempotency-Key': requestId,
    })

    const stripRawCounts = (q) => {
      const dist = q.run?.result
      const termRatios = extractTermRatios(dist).map(({ word, ratio }) => ({ word, ratio }))
      const targetHitRatio =
        dist?.targetHitRatio ??
        (dist && dist.sampleCount > 0 ? pctText(dist.correctCount, dist.sampleCount) : null)
      return {
        summaryMarkdown: renderQueryMarkdown(q),
        id: q.id,
        videoId: q.videoId,
        title: q.title,
        author: q.author,
        url: q.url,
        checking: q.checking,
        target: q.run?.target ?? null,
        status: q.run?.status ?? null,
        targetHitRatio,
        termRatios,
        engagement: dist?.engagement ?? null,
      }
    }

    if (!flags.wait) {
      console.log(JSON.stringify(stripRawCounts({ ...submitted, checking: true }), null, 2))
      return
    }

    const timeoutMs = Number(flags['timeout-ms'] || 120_000)
    const started = Date.now()
    let latest = submitted
    while (Date.now() - started < timeoutMs) {
      await sleep(4_000)
      latest = await apiRequest(
        cfg,
        'GET',
        `blue-terms/queries/${encodeURIComponent(submitted.id)}?videoId=${encodeURIComponent(submitted.videoId)}`
      )
      if (!latest.checking) break
    }
    console.log(JSON.stringify(stripRawCounts(latest), null, 2))
    return
  }

  if (command === 'schedule') {
    const body = {
      intervalMinutes: Number(flags.interval || 60),
    }
    if (typeof flags.url === 'string') body.url = flags.url
    if (typeof flags['video-id'] === 'string') body.videoId = flags['video-id']
    if (typeof flags.word === 'string') body.word = flags.word
    if (typeof flags.brand === 'string') body.brand = flags.brand
    if (typeof flags['brand-id'] === 'string') body.brandId = flags['brand-id']
    const res = await apiRequest(cfg, 'POST', 'blue-terms/schedules', body)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (command === 'schedule-toggle') {
    const id = String(flags.id || positional[0] || '').trim()
    if (!id) throw new Error('请通过 --id 提供定时任务 UUID。')
    const enabled = String(flags.enabled) === 'true'
    const res = await apiRequest(cfg, 'PATCH', `blue-terms/schedules/${encodeURIComponent(id)}`, {
      enabled,
    })
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (command === 'real-search-quote') {
    const videoId = String(flags['video-id'] || positional[0] || '').trim()
    if (!videoId) throw new Error('请通过 --video-id 提供视频 UUID。')
    const quantity = Number(flags.quantity || 20)
    const quote = await apiRequest(cfg, 'GET', `real-search/videos/${encodeURIComponent(videoId)}`)
    const totalCents = quote.unitPrice != null ? quote.unitPrice * quantity : null
    const fmtYuan = (cents) => (cents == null ? null : `¥${(cents / 100).toFixed(2)}`)
    const payload = {
      videoId,
      targetWord: quote.target,
      unitPriceCents: quote.unitPrice,
      unitPriceYuan: fmtYuan(quote.unitPrice),
      requestedQuantity: quantity,
      estimatedTotalCents: totalCents,
      estimatedTotalYuan: fmtYuan(totalCents),
      remainingQuota: quote.remaining,
      currentBalanceCents: quote.balance,
      currentBalanceYuan: fmtYuan(quote.balance),
      canAfford: totalCents !== null ? quote.balance >= totalCents : false,
    }
    console.log(
      JSON.stringify(
        {
          summaryMarkdown: renderQuoteMarkdown(payload),
          ...payload,
        },
        null,
        2
      )
    )
    return
  }

  if (command === 'real-search-order') {
    if (flags.confirm !== true && flags.confirm !== 'true') {
      throw new Error(
        '安全拦截：真人搜下单会扣除账户余额，请先运行 real-search-quote 向用户确认数量与金额，获得明确同意后再添加 --confirm 参数执行。'
      )
    }
    const videoId = String(flags['video-id'] || positional[0] || '').trim()
    const quantity = Number(flags.quantity)
    if (!videoId || !Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error('请提供有效的 --video-id 与正整数 --quantity。')
    }
    const requestId = typeof flags['idempotency-key'] === 'string' ? flags['idempotency-key'] : randomUUID()
    const res = await apiRequest(
      cfg,
      'POST',
      'real-search/orders',
      { videoId, quantity },
      { 'Idempotency-Key': requestId }
    )
    console.log(JSON.stringify(res, null, 2))
    return
  }

  throw new Error(`未知子命令: ${command}，运行 help 查看支持的命令。`)
}

main().catch((err) => {
  console.error(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }, null, 2))
  process.exit(1)
})
