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
      throw new Error('请提供以 ddn_live_ 开头的有效抖达那 API Key。')
    }
    const cfg = { apiKey: key, baseUrl }
    const account = await apiRequest(cfg, 'GET', 'account')
    saveConfig(cfg)
    console.log(
      JSON.stringify(
        {
          configured: true,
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
    console.log(JSON.stringify(res, null, 2))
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
    console.log(JSON.stringify(res, null, 2))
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

    if (!flags.wait) {
      console.log(JSON.stringify(submitted, null, 2))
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
    console.log(JSON.stringify(latest, null, 2))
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
    const totalPoints = quote.unitPrice != null ? quote.unitPrice * quantity : null
    const fmtYuan = (cents) => (cents == null ? null : `¥${(cents / 100).toFixed(2)}`)
    console.log(
      JSON.stringify(
        {
          videoId,
          targetWord: quote.target,
          unitPriceCents: quote.unitPrice,
          unitPriceYuan: fmtYuan(quote.unitPrice),
          requestedQuantity: quantity,
          estimatedTotalCents: totalPoints,
          estimatedTotalYuan: fmtYuan(totalPoints),
          remainingQuota: quote.remaining,
          currentBalanceCents: quote.balance,
          currentBalanceYuan: fmtYuan(quote.balance),
          canAfford: totalPoints !== null ? quote.balance >= totalPoints : false,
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
        '安全拦截：真人搜下单会扣除账户积分，请先运行 real-search-quote 向用户确认数量与积分，获得明确同意后再添加 --confirm 参数执行。'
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
