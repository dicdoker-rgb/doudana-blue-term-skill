#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_BASE_URL = 'https://doudana.com/api/v1'
export const realSearchMinQuantity = 50
const queryWaitMs = 45_000
const queryPollMs = 3_000
const chinaDateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
const CONFIG_DIR = join(homedir(), '.doudana')
const CONFIG_FILE = join(CONFIG_DIR, 'config.json')
const REFS_FILE = join(CONFIG_DIR, 'refs.json')

function parseArgs(argv) {
  const positional = []
  const flags = {}
  const repeatable = new Set(['word', 'alternative'])
  function setFlag(key, value) {
    if (repeatable.has(key)) {
      const values = (flags[key] ??= [])
      values.push(value)
    } else {
      flags[key] = value
    }
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const eq = token.indexOf('=')
      if (eq !== -1) {
        setFlag(token.slice(2, eq), token.slice(eq + 1))
      } else {
        const key = token.slice(2)
        const next = argv[i + 1]
        if (next !== undefined && !next.startsWith('--')) {
          setFlag(key, next)
          i += 1
        } else {
          setFlag(key, true)
        }
      }
    } else {
      positional.push(token)
    }
  }
  return { command: positional[0] || 'help', positional: positional.slice(1), flags }
}

export function loadConfig() {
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

export function saveConfig(cfg) {
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + '\n', 'utf8')
  try {
    if (process.platform !== 'win32') chmodSync(CONFIG_FILE, 0o600)
  } catch {
    // ignore chmod issues on non-POSIX filesystems
  }
}

function saveRefs(refs) {
  try {
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(REFS_FILE, JSON.stringify(refs, null, 2) + '\n', 'utf8')
  } catch {
    // non-fatal cache
  }
}

export function resolveVideoRef(raw) {
  const value = String(raw || '').trim()
  if (!value) return ''
  const refMatch = /^#?(\d+)$/u.exec(value)
  if (refMatch && existsSync(REFS_FILE)) {
    try {
      const refs = JSON.parse(readFileSync(REFS_FILE, 'utf8'))
      const found = refs[`#${refMatch[1]}`]
      if (found?.videoId) return found.videoId
    } catch {
      // fall through
    }
  }
  return value
}

export async function apiRequest(cfg, method, path, body, extraHeaders = {}, signal) {
  if (!cfg.apiKey) {
    throw new Error(
      '尚未配置 API Key。请前往 https://doudana.com/ai-assistant 生成密钥，并运行 setup --key ddn_live_xxx'
    )
  }
  const response = await fetch(`${cfg.baseUrl}/${path.replace(/^\/+/, '')}`, {
    method,
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) DoudanaSkill/1.1.6',
      Authorization: `Bearer ${cfg.apiKey}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  })
  const payload = await response.json().catch(() => null)
  signal?.throwIfAborted()
  if (!response.ok) {
    const detail = payload?.detail || `HTTP ${response.status}`
    throw Object.assign(new Error(detail), { status: response.status })
  }
  return payload
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function cleanInline(text) {
  return String(text ?? '—').replace(/`/g, "'").replace(/\s+/g, ' ').trim()
}

function wordKey(value) {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

function readWordNames(values) {
  const names = new Map()
  for (const value of values) {
    if (typeof value !== 'string' || !wordKey(value)) {
      throw new Error('每个目标词都需要填写名称。')
    }
    const key = wordKey(value)
    if (!names.has(key)) names.set(key, value.trim())
  }
  return names
}

async function targetWordFields(cfg, { word, words, brand, brandId }) {
  const brandFields = {
    ...(brand ? { brand } : {}),
    ...(brandId ? { brandId } : {}),
  }
  if (words === undefined) {
    if (word === undefined) return brandFields
    const [name] = readWordNames([word]).values()
    return { word: name, ...brandFields }
  }
  if (word !== undefined || !Array.isArray(words) || words.length === 0) {
    throw new Error('请用 word 指定单个目标词，或用 words 指定一组目标词。')
  }
  const names = readWordNames(words)
  const account = await apiRequest(cfg, 'GET', 'account')
  const brands = account.brands.filter((item) =>
    (!brandId || item.id === brandId.trim().toLowerCase()) &&
    (!brand || item.name.trim().toLowerCase() === brand.trim().toLowerCase())
  )
  if (!brands.length) throw new Error('找不到指定品牌，请查看账号关联的品牌。')
  const matches = brands.map((item) => ({
    name: item.name,
    words: new Map(account.words
      .filter((entry) => entry.brandId === item.id)
      .map((entry) => [wordKey(entry.word), entry.id])),
  }))
  const missing = [...names].filter(([key]) =>
    !matches.some((item) => item.words.has(key))
  ).map(([, name]) => name)
  if (missing.length) {
    throw new Error('目标词尚未保存：' + missing.join('、') + '。请先添加。')
  }
  const candidates = matches.filter((item) =>
    [...names.keys()].every((key) => item.words.has(key))
  )
  if (!candidates.length) throw new Error('请选同一品牌下的目标词。')
  if (candidates.length > 1) {
    throw new Error('多个品牌都有这些目标词，请指定品牌：' +
      candidates.map((item) => item.name).join('、') + '。')
  }
  return { wordIds: [...names.keys()].map((key) => candidates[0].words.get(key)) }
}

function formatWord(word) {
  const alternatives = word.alternatives.map(cleanInline).join('、')
  return cleanInline(word.word) + (alternatives ? '（备选词 ' + alternatives + '）' : '')
}

function pctText(part, total) {
  if (!total || total <= 0) return '0%'
  const val = Math.round((part / total) * 1000) / 10
  return Number.isInteger(val) ? `${val}%` : `${val.toFixed(1)}%`
}

function signedDelta(change, suffix = '', approximate = false) {
  if (!Number.isFinite(change) || change === 0) return ''
  return ` **(${approximate ? '约 ' : ''}${change > 0 ? '+' : ''}${change}${suffix})**`
}

function formatEngagementLine(engagement, comparison) {
  const metrics = [
    ['likes', '👍 点赞'],
    ['comments', '💬 评论'],
    ['favorites', '⭐ 收藏'],
    ['shares', '↗️ 分享'],
  ]
  const values = metrics.map(([key, label]) => {
    const value = engagement?.[key]
    const known = value != null && value !== ''
    const delta = known
      ? signedDelta(comparison?.engagement?.[key], '', comparison?.approximateEngagement?.includes(key))
      : ''
    return `${label} \`${known ? value : '—'}\`${delta}`
  })
  return '- **互动数据**：' + values.join(' · ')
}

function statusText(rate, fallbackStatus) {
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

function renderSingleVideoBlock({
  index, title, author, url, target, rate, fallbackStatus, engagement, termRatios,
  statusOverride, capturedAt, comparison,
}) {
  const prefix = index != null ? `#${index} ` : ''
  const authorPart = author ? `@${cleanInline(author)} · ` : ''
  const linkPart = url ? `[查看作品](${url})` : ''
  const metaParen = authorPart || linkPart ? `（${authorPart}${linkPart}）` : ''
  const delta = rate == null ? '' : signedDelta(comparison?.hitRatePoints, ' 个百分点')
  const status = statusOverride ?? (statusText(rate, fallbackStatus) + delta)
  const line1 = `**${prefix}《${cleanInline(title)}》**${metaParen} ｜ **目标词**：\`${cleanInline(target || '未设')}\` ｜ **状态**：${status}`
  const line2 = formatEngagementLine(engagement, comparison)
  const time = Number.isFinite(capturedAt)
    ? [`- **采集时间**：${chinaDateTime.format(capturedAt)}`]
    : []
  const termLines = termRatios.length
    ? termRatios.map((item, idx) =>
        item.isAbsent
          ? `- **未出蓝词** —— **${item.ratio}**`
          : `- **出词 ${idx + 1}**：\`${cleanInline(item.word)}\` —— **${item.ratio}**`
      )
    : ['- **出词情况**：暂无出词记录']
  return [line1, line2, ...time, ...termLines].join('\n')
}

export function renderVideosMarkdown(res, { details = false } = {}) {
  const items = res.items || []
  const header = `### 关注视频蓝词（第 ${res.page ?? 1} / ${res.pageCount ?? 1} 页 · 当前 ${items.length} 条 / 共 ${res.total ?? items.length} 条）`
  if (!items.length) return `${header}\n\n没有符合条件的监控视频。`

  const blocks = items.map((it, idx) => {
    const state = it.checking || isPendingStatus(it.status) ? '查询中' : it.status || '待查'
    const rate = it.hitRatePercent
    const status = rate == null ? state : `${state} ${rate}%`
    if (!details) {
      return `- **#${idx + 1}** 《${cleanInline(it.title)}》 · 目标词 \`${cleanInline(it.target || '未设')}\` · ${status}`
    }
    return renderSingleVideoBlock({
      index: idx + 1,
      title: it.title,
      author: it.author,
      url: it.url,
      target: it.target,
      statusOverride: status,
      engagement: it.engagement,
      termRatios: extractTermRatios(it.distribution),
    })
  })
  return details
    ? `${header}\n\n---\n\n${blocks.join('\n\n---\n\n')}`
    : `${header}\n\n${blocks.join('\n')}`
}

export function buildVideoRefs(items) {
  const refs = {}
  ;(items || []).forEach((it, idx) => {
    refs[`#${idx + 1}`] = {
      videoId: it.id,
      target: it.target || null,
    }
  })
  return refs
}

export function renderQueryMarkdown(res) {
  if (res.checking) return res.submitted ? '已提交，查询中。' : '查询中。'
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
    rate,
    fallbackStatus: run?.status,
    engagement: result?.engagement,
    capturedAt: result?.capturedAt,
    comparison: res.comparison,
    termRatios: extractTermRatios(result),
  })
  const reason = run?.failureReason ? `\n- **失败原因**：${cleanInline(run.failureReason)}` : ''
  return `### 🎯 抖音评论区置顶蓝词 · 核验播报\n\n${block}${reason}`
}

function isPendingStatus(status) {
  return ['排队中', '采集中', '查询中', 'queued', 'pending', 'checking', 'running'].includes(status)
}

function queryIsPending(query) {
  return isPendingStatus(query.run?.status)
}

function formatQueryResult(query, fullJson, { submitted, pollError, pollRetryable } = {}) {
  const checking = queryIsPending(query)
  const followup = {
    ...(checking ? { resumeCommand: 'query-status --run-id ' + query.id } : {}),
    ...(pollError ? { pollError } : {}),
    ...(pollRetryable ? { pollRetryable: true } : {}),
  }
  const status = checking ? '查询中' : query.run?.status ?? null
  const summary = renderQueryMarkdown({ ...query, checking, submitted })
  const summaryMarkdown = pollError ? summary + '\n\n读取进度失败：' + cleanInline(pollError) : summary
  if (fullJson) return { summaryMarkdown, ...query, checking, status, ...followup }
  return {
    summaryMarkdown,
    id: query.id,
    videoId: query.videoId,
    checking,
    status,
    ...followup,
  }
}

function getQueryStatus(cfg, runId, videoId, signal = AbortSignal.timeout(30_000)) {
  if (typeof runId !== 'string' || !runId.trim()) {
    throw new Error('请通过 --run-id 提供蓝词查询任务 ID。')
  }
  const suffix = videoId ? `?videoId=${encodeURIComponent(videoId)}` : ''
  const path = `blue-terms/queries/${encodeURIComponent(runId.trim())}${suffix}`
  return apiRequest(cfg, 'GET', path, undefined, {}, signal)
}

function readQueryWaitMs(value) {
  const duration = Number(value ?? queryWaitMs)
  if (!Number.isSafeInteger(duration) || duration < 1) {
    throw new Error('等待时长必须是大于 0 的整数毫秒。')
  }
  return duration
}

function retryableStatusError(error) {
  return error instanceof TypeError || error?.name === 'TimeoutError' || error?.status === 429 || error?.status >= 500
}

async function waitForQuery(cfg, initial, deadline, fullJson, submitted = false) {
  let latest = initial
  let pollError
  let pollRetryable = false
  while (queryIsPending(latest) && performance.now() + queryPollMs < deadline) {
    await sleep(queryPollMs)
    const remaining = Math.floor(deadline - performance.now())
    if (remaining <= 0) break
    const signal = AbortSignal.timeout(Math.min(remaining, 30_000))
    try {
      latest = await getQueryStatus(cfg, initial.id, initial.videoId, signal)
      pollError = undefined
      pollRetryable = false
    } catch (error) {
      if (signal.aborted && remaining <= 30_000) break
      pollError = error instanceof Error ? error.message : String(error)
      pollRetryable = signal.aborted || retryableStatusError(error)
      if (!pollRetryable) break
    }
  }
  return formatQueryResult(latest, fullJson, { submitted, pollError, pollRetryable })
}

function formatCents(value) {
  if (!Number.isSafeInteger(value)) return '—'
  const cents = BigInt(value)
  const magnitude = cents < 0n ? -cents : cents
  return `${cents < 0n ? '-' : ''}¥${magnitude / 100n}.${String(magnitude % 100n).padStart(2, '0')}`
}

function readInteger(value, label) {
  const number =
    typeof value === 'string' && /^\d+$/u.test(value)
      ? Number(value)
      : value
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`请提供有效的${label}。`)
  }
  return number
}

function scheduleDuration(params) {
  const enteredDays = readInteger(params.days ?? 0, '监控天数')
  const enteredHours = readInteger(params.hours ?? 0, '监控小时数')
  const intervalMinutes = readInteger(params.intervalMinutes ?? 60, '查询间隔')
  const totalHours = enteredDays * 24 + enteredHours
  if (!Number.isSafeInteger(totalHours) || totalHours < 1) {
    throw new Error('请填写至少 1 小时的监控时长。')
  }
  if (intervalMinutes < 1 || totalHours < intervalMinutes / 60) {
    throw new Error('查询间隔需为正数且不超过监控时长。')
  }
  return { days: Math.floor(totalHours / 24), hours: totalHours % 24, intervalMinutes }
}

function queryQuoteInput(params) {
  const videoId = resolveVideoRef(params.videoId)
  const url = typeof params.url === 'string' ? params.url.trim() : ''
  if (Boolean(videoId) === Boolean(url)) {
    throw new Error('请提供一个视频编号或抖音作品链接。')
  }
  return videoId ? { videoId } : { url }
}

function renderServiceQuote(title, priceCents, balanceCents, detail) {
  return [
    `### ${title}报价`,
    ...(detail ? [detail] : []),
    `- **本次费用**：**${priceCents === 0 ? '免费' : formatCents(priceCents)}**`,
    `- **当前余额**：${formatCents(balanceCents)}`,
    ...(priceCents > balanceCents ? ['- **余额不足**'] : []),
  ].join('\n')
}

export function renderAccountWelcomeMarkdown(account, isFirstSetup = false) {
  const userName = cleanInline(account?.user?.name || account?.user?.username || '用户')
  const balanceCents = Number(account?.balanceCents ?? 0)
  const balanceYuan = account?.balanceYuan || '¥0.00'
  const service = account.servicePricing
  const queryPrice = Number.isSafeInteger(service?.queryPriceCents)
    ? `首查免费，后续 ${formatCents(service.queryPriceCents)}/次`
    : '以查询报价为准'
  const monitorPrice = service?.monitorDayPriceCents != null && service?.monitorHourPriceCents != null
    ? `${formatCents(service.monitorDayPriceCents)}/天、${formatCents(service.monitorHourPriceCents)}/小时`
    : '暂未配置'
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
    `- **账户余额**：\`${balanceYuan}\` ｜ **收费参考**：蓝词查询 ${queryPrice} · 定时监控 ${monitorPrice} · 真人搜 \`${realSearchYuan}\`/次`,
  ]

  if (lowBalance) {
    lines.push(
      `- **💡 余额与充值提醒**：当前余额仅 \`${balanceYuan}\`。查询费用以本次报价为准，余额不足时可前往 [Doudana · 余额充值](https://doudana.com/points)。`
    )
  }

  lines.push('', '💬 **现在就能对我说**：*“帮我查一下我关注的视频今天蓝词情况”*，或直接发一段抖音口令给我！')
  return lines.join('\n')
}

export function renderQuoteMarkdown(q) {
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

export async function runAction(command, params = {}) {
  const cfg = loadConfig()
  if (params.baseUrl) cfg.baseUrl = String(params.baseUrl).replace(/\/+$/, '')
  if (params.apiKey) cfg.apiKey = String(params.apiKey).trim()
  const fullJson = Boolean(params.json)

  if (command === 'setup') {
    const key = String(params.key || '').trim()
    const baseUrl = String(params.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
    if (!key.startsWith('ddn_live_')) {
      throw new Error('请提供以 ddn_live_ 开头的有效 Doudana API Key。')
    }
    const isFirstSetup = !existsSync(CONFIG_FILE)
    const nextCfg = { apiKey: key, baseUrl }
    const account = await apiRequest(nextCfg, 'GET', 'account')
    saveConfig(nextCfg)
    if (fullJson) {
      return {
        summaryMarkdown: renderAccountWelcomeMarkdown(account, true),
        configured: true,
        isFirstSetup,
        configFile: CONFIG_FILE,
        baseUrl,
        account,
      }
    }
    return {
      summaryMarkdown: renderAccountWelcomeMarkdown(account, true),
      configured: true,
      balanceYuan: account.balanceYuan,
      brands: (account.brands || []).map((b) => b.name),
    }
  }

  if (command === 'account') {
    const res = await apiRequest(cfg, 'GET', 'account')
    if (fullJson) {
      return { summaryMarkdown: renderAccountWelcomeMarkdown(res, false), ...res }
    }
    return {
      summaryMarkdown: renderAccountWelcomeMarkdown(res, false),
      balanceYuan: res.balanceYuan,
      brands: (res.brands || []).map((b) => b.name),
      wordCount: (res.words || []).length,
    }
  }

  if (command === 'words') {
    const paramsPage = new URLSearchParams({ page: String(params.page ?? 1) })
    const res = await apiRequest(cfg, 'GET', 'blue-terms/words?' + paramsPage)
    const lines = res.items.map((item) =>
      '- ' + formatWord(item) + (item.brand ? ' · ' + cleanInline(item.brand) : '')
    )
    const summaryMarkdown = [
      '目标词共 ' + res.total + ' 个 · 第 ' + res.page + '/' + res.pageCount + ' 页',
      ...lines,
    ].join('\n')
    if (fullJson) return { summaryMarkdown, ...res }
    return { summaryMarkdown, page: res.page, pageCount: res.pageCount, total: res.total }
  }

  if (command === 'add-word') {
    if (params.words !== undefined || typeof params.word !== 'string' || !wordKey(params.word)) {
      throw new Error('添加目标词时请指定一个主词。')
    }
    const body = { word: params.word.trim() }
    if (params.brand) body.brand = params.brand
    if (params.brandId) body.brandId = params.brandId
    if (params.alternatives !== undefined) {
      if (!Array.isArray(params.alternatives) ||
          !params.alternatives.every((value) => typeof value === 'string' && value.trim())) {
        throw new Error('每个备选词都需要填写名称。')
      }
      if (params.alternatives.length) body.alternatives = params.alternatives.join(',')
    }
    const saved = await apiRequest(cfg, 'POST', 'blue-terms/words', body)
    return { summaryMarkdown: '已保存目标词 ' + formatWord(saved), ...saved }
  }

  if (command === 'videos') {
    const qsParams = new URLSearchParams()
    if (params.page) qsParams.set('page', String(params.page))
    if (params.status) qsParams.set('status', String(params.status))
    if (params.view) qsParams.set('view', String(params.view))
    if (params.q) qsParams.set('q', String(params.q))
    const qs = qsParams.toString()
    const res = await apiRequest(cfg, 'GET', 'blue-terms/videos' + (qs ? `?${qs}` : ''))
    const refs = buildVideoRefs(res.items)
    saveRefs(refs)
    const summaryMarkdown = renderVideosMarkdown(res, { details: fullJson || Boolean(params.details) })
    if (fullJson) {
      return { summaryMarkdown, refs, ...res }
    }
    return {
      summaryMarkdown,
      page: res.page,
      pageCount: res.pageCount,
      total: res.total,
      refs,
    }
  }

  if (command === 'video') {
    const videoId = resolveVideoRef(params.videoId)
    if (!videoId) throw new Error('请通过 --video-id 提供视频 UUID 或序号（如 #1）。')
    return apiRequest(cfg, 'GET', `blue-terms/videos/${encodeURIComponent(videoId)}`)
  }

  if (command === 'query-quote') {
    const quote = await apiRequest(cfg, 'POST', 'blue-terms/query-quote', queryQuoteInput(params))
    return {
      summaryMarkdown: renderServiceQuote('蓝词查询', quote.priceCents, quote.balanceCents),
      ...quote,
    }
  }

  if (command === 'query-status') {
    const runId = typeof params.runId === 'string' ? params.runId.trim() : ''
    if (!runId) throw new Error('请通过 --run-id 提供蓝词查询任务 ID。')
    const timeout = params.wait === false ? 30_000 : readQueryWaitMs(params.timeoutMs)
    const deadline = performance.now() + timeout
    let snapshot
    try {
      snapshot = await getQueryStatus(cfg, runId, undefined, AbortSignal.timeout(Math.min(timeout, 30_000)))
    } catch (error) {
      const pollError = error instanceof Error ? error.message : String(error)
      return {
        summaryMarkdown: '未能读取任务状态：' + cleanInline(pollError),
        id: runId,
        checking: null,
        status: null,
        resumeCommand: 'query-status --run-id ' + runId,
        pollError,
        ...(retryableStatusError(error) ? { pollRetryable: true } : {}),
      }
    }
    return params.wait === false
      ? formatQueryResult(snapshot, fullJson)
      : waitForQuery(cfg, snapshot, deadline, fullJson)
  }

  if (command === 'query') {
    const timeout = params.wait === false ? 0 : readQueryWaitMs(params.timeoutMs)
    const body = { ...await targetWordFields(cfg, params), fresh: true }
    if (params.url) body.url = String(params.url)
    if (params.videoId) body.videoId = resolveVideoRef(params.videoId)
    if (params.expectedPriceCents !== undefined) {
      body.expectedPriceCents = readInteger(params.expectedPriceCents, '已确认金额（分）')
    }
    const requestId = params.idempotencyKey || randomUUID()

    const submitted = await apiRequest(cfg, 'POST', 'blue-terms/queries', body, {
      'Idempotency-Key': requestId,
    })

    if (timeout > 0 && queryIsPending(submitted)) {
      params.onQueryAccepted?.({ id: submitted.id, status: '查询中', checking: true })
    }
    return timeout === 0
      ? formatQueryResult(submitted, fullJson, { submitted: true })
      : waitForQuery(cfg, submitted, performance.now() + timeout, fullJson, true)
  }

  if (command === 'schedule-quote') {
    const duration = scheduleDuration(params)
    const account = await apiRequest(cfg, 'GET', 'account')
    const { monitorDayPriceCents, monitorHourPriceCents } = account.servicePricing ?? {}
    if (monitorDayPriceCents == null || monitorHourPriceCents == null) {
      throw new Error('定时监控暂未定价。')
    }
    const priceCents = duration.days * monitorDayPriceCents + duration.hours * monitorHourPriceCents
    if (!Number.isSafeInteger(priceCents)) throw new Error('监控时长超出可报价范围。')
    const detail = `- **监控时长**：${duration.days} 天 ${duration.hours} 小时 · 每 ${duration.intervalMinutes} 分钟查询一轮`
    return {
      summaryMarkdown: renderServiceQuote('定时监控', priceCents, account.balanceCents, detail),
      ...duration,
      priceCents,
      balanceCents: account.balanceCents,
      free: priceCents === 0,
    }
  }

  if (command === 'schedule') {
    if (params.expectedPriceCents === undefined) {
      throw new Error('请先获取定时监控报价并确认金额。')
    }
    const expectedPriceCents = readInteger(params.expectedPriceCents, '已确认金额（分）')
    const duration = scheduleDuration(params)
    const body = {
      ...await targetWordFields(cfg, params),
      ...queryQuoteInput(params),
      ...duration,
      expectedPriceCents,
    }
    return apiRequest(cfg, 'POST', 'blue-terms/schedules', body, {
      'Idempotency-Key': params.idempotencyKey || randomUUID(),
    })
  }

  if (command === 'schedule-toggle') {
    const id = String(params.id || '').trim()
    if (!id) throw new Error('请提供定时任务 ID。')
    return apiRequest(cfg, 'PATCH', `blue-terms/schedules/${encodeURIComponent(id)}`, {
      enabled: params.enabled === true || String(params.enabled) === 'true',
    })
  }

  if (command === 'real-search-quote') {
    const videoId = resolveVideoRef(params.videoId)
    if (!videoId) throw new Error('请通过 --video-id 提供视频 UUID 或序号（如 #1）。')
    const quantity = readInteger(params.quantity ?? realSearchMinQuantity, '真人搜次数')
    if (quantity < realSearchMinQuantity) {
      throw new Error(`真人搜每笔至少 ${realSearchMinQuantity} 次。`)
    }
    const quote = await apiRequest(cfg, 'GET', `real-search/videos/${encodeURIComponent(videoId)}`)
    if (Number.isSafeInteger(quote.remaining) && quote.remaining < realSearchMinQuantity) {
      throw new Error(`这条视频还可下单 ${quote.remaining} 次，真人搜每笔至少 ${realSearchMinQuantity} 次。`)
    }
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
    if (fullJson) return { summaryMarkdown: renderQuoteMarkdown(payload), ...payload }
    return {
      summaryMarkdown: renderQuoteMarkdown(payload),
      videoId,
      targetWord: payload.targetWord,
      unitPriceCents: payload.unitPriceCents,
      requestedQuantity: quantity,
      canAfford: payload.canAfford,
      estimatedTotalCents: payload.estimatedTotalCents,
      estimatedTotalYuan: payload.estimatedTotalYuan,
    }
  }

  if (command === 'real-search-order') {
    if (params.confirm !== true && String(params.confirm) !== 'true') {
      throw new Error(
        '真人搜下单会扣除账户余额。请先报价，确认目标词、数量和预计扣费，获得用户同意后再传 --confirm。'
      )
    }
    const videoId = resolveVideoRef(params.videoId)
    const quantity = readInteger(params.quantity, '真人搜次数')
    if (!videoId || quantity < 1) {
      throw new Error('请提供有效的 --video-id 与正整数 --quantity。')
    }
    const target = params.targetWord
    if (typeof target !== 'string' || !target.trim() || params.unitPriceCents === undefined) {
      throw new Error('请先获取真人搜报价，提供用户已确认的单价和目标词。')
    }
    const unitPrice = readInteger(params.unitPriceCents, '已确认的真人搜单价（分）')
    if (unitPrice < 1) throw new Error('真人搜单价必须大于 0 分。')
    if (quantity < realSearchMinQuantity && !params.idempotencyKey) {
      throw new Error(`真人搜每笔至少 ${realSearchMinQuantity} 次。`)
    }
    const requestId = params.idempotencyKey || randomUUID()
    try {
      return await apiRequest(
        cfg,
        'POST',
        'real-search/orders',
        { videoId, quantity, unitPrice, target },
        { 'Idempotency-Key': requestId }
      )
    } catch (error) {
      if (error.status === 409 && /(?:单价|目标词)已变化/u.test(error.message)) {
        throw Object.assign(new Error('真人搜单价或目标词已变化，请重新报价，并让用户确认新报价后再提交。'), { status: 409 })
      }
      throw error
    }
  }

  throw new Error(`未知子命令: ${command}，运行 help 查看支持的命令。`)
}

async function cliMain() {
  const { command, positional, flags } = parseArgs(process.argv.slice(2))
  if (command === 'help' || flags.help) {
    console.log(
      JSON.stringify(
        {
          skill: 'doudana-blue-term',
          commands: [
            'setup --key <ddn_live_xxx>',
            'account',
            'words [--page 1] [--json]',
            'add-word --word <主词> [--brand <品牌>] [--alternative <备选词>]...',
            'videos [--page 1] [--status matched|unmatched|checking|failed] [--q <词>] [--details] [--json]',
            'video --video-id <#1|uuid>',
            'query-quote --url <口令或链接> | --video-id <#1|uuid>',
            'query [--url <口令或链接>] [--video-id <#1|uuid>] [--word <词>]... [--brand <品牌>] [--expected-price-cents <分>] [--no-wait]',
            'query-status --run-id <任务 ID> [--no-wait]',
            'schedule-quote [--days <天>] [--hours <小时>] [--interval 60]',
            'schedule [--url <链接>] [--video-id <#1|uuid>] --word <词>... [--days <天>] [--hours <小时>] [--interval 60] --expected-price-cents <分>',
            'schedule-toggle --id <scheduleId> --enabled <true|false>',
            `real-search-quote --video-id <#1|uuid> [--quantity ${realSearchMinQuantity}]`,
            'real-search-order --video-id <#1|uuid> --quantity <N> --unit-price-cents <分> --target-word <目标词> --confirm [--idempotency-key <UUID>]',
          ],
        },
        null,
        2
      )
    )
    return
  }

  const result = await runAction(command, {
    key: flags.key ?? positional[0],
    baseUrl: flags['base-url'],
    apiKey: typeof flags.key === 'string' && command !== 'setup' ? flags.key : undefined,
    page: flags.page,
    status: flags.status,
    view: flags.view,
    q: flags.q,
    details: Boolean(flags.details),
    videoId: flags['video-id'] ?? (['video', 'query-quote', 'real-search-quote', 'real-search-order'].includes(command) ? positional[0] : undefined),
    url: flags.url,
    word: flags.word?.length === 1 ? flags.word[0] : undefined,
    words: flags.word?.length > 1 ? flags.word : undefined,
    alternatives: flags.alternative,
    brand: flags.brand,
    brandId: flags['brand-id'],
    wait: !flags['no-wait'] && flags.wait !== 'false',
    timeoutMs: flags['timeout-ms'],
    runId: flags['run-id'],
    intervalMinutes: flags.interval,
    days: flags.days,
    hours: flags.hours,
    expectedPriceCents: flags['expected-price-cents'],
    id: flags.id ?? (command === 'schedule-toggle' ? positional[0] : undefined),
    enabled: flags.enabled,
    quantity: flags.quantity,
    unitPriceCents: flags['unit-price-cents'],
    targetWord: flags['target-word'],
    confirm: flags.confirm,
    idempotencyKey: flags['idempotency-key'],
    json: Boolean(flags.json),
  })
  console.log(JSON.stringify(result, null, 2))
}

const isEntrypoint =
  process.argv[1] &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])
if (isEntrypoint) {
  cliMain().catch((err) => {
    console.error(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }, null, 2))
    process.exit(1)
  })
}
