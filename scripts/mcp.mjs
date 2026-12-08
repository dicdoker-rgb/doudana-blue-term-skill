#!/usr/bin/env node
import { createInterface } from 'node:readline'
import { realSearchMinQuantity, renderQueryMarkdown, runAction } from './doudana.mjs'

const SERVER_INFO = {
  name: 'doudana-blue-term',
  version: '1.1.6',
}

const BRAND_FIELDS = {
  brand: { type: 'string', description: '品牌名称，多品牌账号可指定' },
  brandId: { type: 'string', description: '品牌 UUID，可用品牌名称或编号指定' },
}

const TARGET_WORDS = {
  type: 'array',
  items: { type: 'string' },
  minItems: 1,
  description: '同一品牌下已添加的主目标词列表，与 word 二选一',
}

const QUERY_WAIT = {
  type: 'boolean',
  default: true,
  description: '默认等待本轮结果。用户只要任务编号或当前进度时传 false。',
}

const QUOTE_VIDEO = {
  url: { type: 'string', description: '抖音分享口令、短链或作品长链' },
  videoId: { type: 'string', description: '已关注视频 UUID 或列表序号（如 #1）' },
}

const SCHEDULE_DURATION = {
  days: { type: 'integer', minimum: 0, description: '监控天数' },
  hours: { type: 'integer', minimum: 0, description: '监控小时数，每满 24 小时折合 1 天' },
  intervalMinutes: { type: 'integer', minimum: 1, description: '每轮查询的间隔分钟数，默认 60' },
}

const EXPECTED_PRICE = {
  type: 'integer',
  minimum: 0,
  description: '已确认的报价金额，单位为人民币分。报价为 0 可以直接提交；正数必须先取得用户确认。',
}

const IDEMPOTENCY_KEY = {
  type: 'string',
  format: 'uuid',
  description: '本次操作编号，网络结果不明确时使用原编号重试',
}

const TOOLS = [
  {
    name: 'doudana_setup',
    description: '首次绑定 Doudana API Key 并验证连通性，返回自我介绍、当前余额与充值提醒。',
    inputSchema: {
      type: 'object',
      properties: {
        apiKey: { type: 'string', description: '以 ddn_live_ 开头的 Doudana API Key' },
      },
      required: ['apiKey'],
    },
  },
  {
    name: 'doudana_account',
    description: '查询 Doudana 当前账户余额、各服务收费标准、充值提醒及绑定品牌。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'doudana_words',
    description: '查看账号已保存的目标词、所属品牌和可接受的备选词。',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, description: '页码，默认 1' },
      },
    },
  },
  {
    name: 'doudana_add_word',
    description: '保存一个主目标词，可同时指定可计入命中的备选词。',
    inputSchema: {
      type: 'object',
      properties: {
        word: { type: 'string', description: '主目标词' },
        alternatives: {
          type: 'array',
          items: { type: 'string' },
          description: '可接受的备选词，每个词单独一项',
        },
        ...BRAND_FIELDS,
      },
      required: ['word'],
    },
  },
  {
    name: 'doudana_videos',
    description: '只读巡检已关注视频的目标词命中和采集状态。默认每条视频一行，指定 details=true 展开本页全部出词和互动数据。',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, description: '页码，默认 1' },
        status: {
          type: 'string',
          enum: ['matched', 'unmatched', 'checking', 'failed'],
          description: '可选按状态筛选',
        },
        q: { type: 'string', description: '按视频标题、作者或蓝词筛选' },
        details: { type: 'boolean', description: '是否展开本页每条视频的详细数据，默认 false' },
      },
    },
  },
  {
    name: 'doudana_video',
    description: '用户明确要求查看已有结果时，读取指定关注视频最近有效的蓝词结果、完整出词和互动数据。收到新的作品链接、分享口令或复查请求时用 doudana_query。',
    inputSchema: {
      type: 'object',
      properties: {
        videoId: { type: 'string', description: '视频 UUID 或最近一次关注列表中的序号（如 #1）' },
      },
      required: ['videoId'],
    },
  },
  {
    name: 'doudana_query_quote',
    description: '只读查询某条视频本次蓝词查询的费用和余额；传入 URL 或视频编号之一。',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: QUOTE_VIDEO },
  },
  {
    name: 'doudana_query',
    description: '提交新一轮蓝词核验。重复发送同一作品也是新一轮。先用 doudana_query_quote 取得报价，有费用时让用户确认金额，再提交。查询中用 doudana_query_status 和当前任务编号继续。',
    inputSchema: {
      type: 'object',
      properties: {
        ...QUOTE_VIDEO,
        word: { type: 'string', description: '单个目标蓝词，与 words 二选一。已有监控视频按原目标复查时可省略' },
        words: TARGET_WORDS,
        ...BRAND_FIELDS,
        expectedPriceCents: EXPECTED_PRICE,
        idempotencyKey: IDEMPOTENCY_KEY,
        wait: QUERY_WAIT,
      },
    },
  },
  {
    name: 'doudana_query_status',
    description: '用已有任务编号继续读取同一轮蓝词核验，完成后按核验播报格式返回完整出词和互动。需要查看当前进度时传 wait=false。',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string', description: 'doudana_query 返回的核验任务编号' },
        wait: QUERY_WAIT,
      },
      required: ['runId'],
    },
  },
  {
    name: 'doudana_schedule_quote',
    description: '按天和小时计算定时监控订单报价，只读取价格和余额。需要填写监控时长，查询间隔是另一项设置。',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: SCHEDULE_DURATION },
  },
  {
    name: 'doudana_schedule',
    description: '新建定时监控订单。先报价，再根据用户确认的时长、查询间隔和金额提交。传 scheduleId 和 enabled 时只启停已有定时任务。',
    inputSchema: {
      type: 'object',
      properties: {
        ...QUOTE_VIDEO,
        word: { type: 'string', description: '单个目标蓝词，与 words 二选一' },
        words: TARGET_WORDS,
        ...BRAND_FIELDS,
        ...SCHEDULE_DURATION,
        expectedPriceCents: EXPECTED_PRICE,
        idempotencyKey: IDEMPOTENCY_KEY,
        scheduleId: { type: 'string', description: '若是启停已有任务，传 scheduleId + enabled' },
        enabled: { type: 'boolean', description: '开启或暂停已有定时任务' },
      },
    },
  },
  {
    name: 'doudana_real_search_quote',
    description: '获取真人搜目标词、单价、预计扣费和账户余额。下单前先让用户确认报价。',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        videoId: { type: 'string', description: '视频 UUID 或关注列表序号（如 #1）' },
        quantity: {
          type: 'integer',
          minimum: realSearchMinQuantity,
          default: realSearchMinQuantity,
          description: '拟下单真人搜次数',
        },
      },
      required: ['videoId'],
    },
  },
  {
    name: 'doudana_real_search_order',
    description: '按用户已确认的目标词、单价和数量提交真人搜订单并扣费。先调用报价工具，用户明确同意后传 confirm=true。',
    inputSchema: {
      type: 'object',
      properties: {
        videoId: { type: 'string', description: '视频 UUID 或关注列表序号（如 #1）' },
        quantity: {
          type: 'integer',
          minimum: 1,
          description: `用户确认的真人搜次数，新单至少 ${realSearchMinQuantity} 次。已有订单重试时使用原次数和操作编号。`,
        },
        unitPriceCents: { type: 'integer', minimum: 1, description: '用户确认的报价单价，单位为人民币分' },
        targetWord: { type: 'string', minLength: 1, description: '用户确认的报价目标词' },
        confirm: { type: 'boolean', description: '必须由用户明确同意后再传 true' },
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ['videoId', 'quantity', 'unitPriceCents', 'targetWord', 'confirm'],
    },
  },
]

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

async function handleToolCall(name, args = {}, progressToken) {
  let result
  switch (name) {
    case 'doudana_setup':
      result = await runAction('setup', { key: args.apiKey })
      break
    case 'doudana_account':
      result = await runAction('account', {})
      break
    case 'doudana_words':
      result = await runAction('words', { page: args.page })
      break
    case 'doudana_add_word':
      result = await runAction('add-word', {
        word: args.word,
        alternatives: args.alternatives,
        brand: args.brand,
        brandId: args.brandId,
      })
      break
    case 'doudana_videos':
      result = await runAction('videos', {
        page: args.page,
        status: args.status,
        q: args.q,
        details: args.details === true,
      })
      break
    case 'doudana_video': {
      const video = await runAction('video', { videoId: args.videoId })
      const latest = video.selected
      const run = {
        ...latest,
        status: latest?.status ?? video.status,
        result: {
          ...latest?.result,
          engagement: latest?.result?.engagement ?? video.engagement,
        },
      }
      const summaryMarkdown = renderQueryMarkdown({ ...video, run, checking: false })
      result = {
        summaryMarkdown: video.checking
          ? `${summaryMarkdown}\n\n另有一轮核验正在查询。`
          : summaryMarkdown,
      }
      break
    }
    case 'doudana_query_quote':
      result = await runAction('query-quote', { url: args.url, videoId: args.videoId })
      break
    case 'doudana_query': {
      const wantsProgress =
        args.wait !== false &&
        (typeof progressToken === 'string' || Number.isInteger(progressToken))
      result = await runAction('query', {
        url: args.url,
        videoId: args.videoId,
        word: args.word,
        words: args.words,
        brand: args.brand,
        brandId: args.brandId,
        expectedPriceCents: args.expectedPriceCents,
        idempotencyKey: args.idempotencyKey,
        wait: args.wait,
        onQueryAccepted: wantsProgress
          ? ({ id, checking }) => {
              if (!checking) return
              send({
                jsonrpc: '2.0',
                method: 'notifications/progress',
                params: {
                  progressToken,
                  progress: 1,
                  message: `已提交，查询中。任务编号 ${id}`,
                },
              })
            }
          : undefined,
      })
      break
    }
    case 'doudana_query_status':
      result = await runAction('query-status', {
        runId: args.runId,
        wait: args.wait,
      })
      break
    case 'doudana_schedule_quote':
      result = await runAction('schedule-quote', {
        days: args.days,
        hours: args.hours,
        intervalMinutes: args.intervalMinutes,
      })
      break
    case 'doudana_schedule':
      if (args.scheduleId) {
        result = await runAction('schedule-toggle', {
          id: args.scheduleId,
          enabled: args.enabled,
        })
      } else {
        result = await runAction('schedule', {
          url: args.url,
          videoId: args.videoId,
          word: args.word,
          words: args.words,
          brand: args.brand,
          brandId: args.brandId,
          days: args.days,
          hours: args.hours,
          intervalMinutes: args.intervalMinutes,
          expectedPriceCents: args.expectedPriceCents,
          idempotencyKey: args.idempotencyKey,
        })
      }
      break
    case 'doudana_real_search_quote':
      result = await runAction('real-search-quote', {
        videoId: args.videoId,
        quantity: args.quantity,
      })
      break
    case 'doudana_real_search_order':
      result = await runAction('real-search-order', {
        videoId: args.videoId,
        quantity: args.quantity,
        unitPriceCents: args.unitPriceCents,
        targetWord: args.targetWord,
        confirm: args.confirm,
        idempotencyKey: args.idempotencyKey,
      })
      break
    default:
      throw new Error(`未知工具: ${name}`)
  }

  let text = result?.summaryMarkdown
    ? result.refs
      ? `${result.summaryMarkdown}\n\n<!-- refs: ${JSON.stringify(result.refs)} -->`
      : result.summaryMarkdown
    : JSON.stringify(result, null, 2)
  let structuredContent
  if (
    name === 'doudana_query_quote' ||
    name === 'doudana_schedule_quote' ||
    name === 'doudana_real_search_quote'
  ) {
    const { summaryMarkdown: _summary, ...quote } = result
    structuredContent = quote
  }
  if (name === 'doudana_query' || name === 'doudana_query_status') {
    text += `\n\n任务编号 \`${result.id}\``
    structuredContent = {
      runId: result.id,
      checking: result.checking,
      status: result.checking ? '查询中' : result.status,
      ...(result.pollError ? { pollError: result.pollError } : {}),
    }
    if (result.checking || result.resumeCommand) {
      const continueAutomatically =
        args.wait !== false &&
        (result.pollError ? result.pollRetryable === true : result.checking === true)
      structuredContent.continuation = {
        name: 'doudana_query_status',
        arguments: { runId: result.id },
        continueAutomatically,
      }
      if (result.pollError && !result.pollRetryable) {
        text += '\n\n恢复访问后，可用此任务编号查看本轮结果。'
      }
    }
  }

  return {
    content: [{ type: 'text', text }],
    ...(structuredContent ? { structuredContent } : {}),
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })

rl.on('line', async (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let req
  try {
    req = JSON.parse(trimmed)
  } catch {
    return
  }
  const { id, method, params } = req
  if (id === undefined || id === null) return

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      })
      return
    }
    if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} })
      return
    }
    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } })
      return
    }
    if (method === 'tools/call') {
      const output = await handleToolCall(
        params?.name,
        params?.arguments || {},
        params?._meta?.progressToken
      )
      send({ jsonrpc: '2.0', id, result: output })
      return
    }
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    })
  } catch (err) {
    if (method === 'tools/call') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      })
      return
    }
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
    })
  }
})
