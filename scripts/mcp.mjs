#!/usr/bin/env node
import { createInterface } from 'node:readline'
import { runAction } from './doudana.mjs'

const SERVER_INFO = {
  name: 'doudana-blue-term',
  version: '1.1.0',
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
    name: 'doudana_videos',
    description: '查看我关注的抖音视频列表与评论区置顶蓝词出词比例、掉词预警与四维互动数据。',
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
      },
    },
  },
  {
    name: 'doudana_query',
    description: '对抖音视频或分享口令发起真机蓝词核验（20 次独立核验逻辑在云端完成，仅输出占比）。可传入 url+word 或关注列表序号 #1/#2。',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '抖音分享口令、v.douyin.com 短链或作品长链' },
        videoId: { type: 'string', description: '已关注视频 UUID 或列表序号（如 #1）' },
        word: { type: 'string', description: '目标蓝词关键词（已有监控视频复查可不填）' },
        brand: { type: 'string', description: '多品牌账号时可指定品牌名' },
        wait: { type: 'boolean', description: '是否等待真机核验出结果，默认 true' },
      },
    },
  },
  {
    name: 'doudana_schedule',
    description: '开启或调整某条视频的定时蓝词监控，或启停已有定时任务。',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '抖音链接或口令' },
        videoId: { type: 'string', description: '视频 UUID 或序号（如 #1）' },
        word: { type: 'string', description: '目标蓝词' },
        intervalMinutes: { type: 'integer', description: '监控间隔分钟数（如 15/30/60），默认 60' },
        scheduleId: { type: 'string', description: '若是启停已有任务，传 scheduleId + enabled' },
        enabled: { type: 'boolean', description: '开启或暂停已有定时任务' },
      },
    },
  },
  {
    name: 'doudana_real_search_quote',
    description: '获取指定视频真人搜补量报价与余额检查（只报价不扣费，下单前必须先调用本工具向用户确认）。',
    inputSchema: {
      type: 'object',
      properties: {
        videoId: { type: 'string', description: '视频 UUID 或关注列表序号（如 #1）' },
        quantity: { type: 'integer', minimum: 1, description: '拟下单真人搜次数，默认 20' },
      },
      required: ['videoId'],
    },
  },
  {
    name: 'doudana_real_search_order',
    description: '提交真人搜补量订单并从账户余额扣费（严禁未经用户明确确认直接调用！必须传 confirm=true）。',
    inputSchema: {
      type: 'object',
      properties: {
        videoId: { type: 'string', description: '视频 UUID 或关注列表序号（如 #1）' },
        quantity: { type: 'integer', minimum: 1, description: '下单数量' },
        confirm: { type: 'boolean', description: '必须由用户明确同意后再传 true' },
      },
      required: ['videoId', 'quantity', 'confirm'],
    },
  },
]

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

async function handleToolCall(name, args = {}) {
  let result
  switch (name) {
    case 'doudana_setup':
      result = await runAction('setup', { key: args.apiKey })
      break
    case 'doudana_account':
      result = await runAction('account', {})
      break
    case 'doudana_videos':
      result = await runAction('videos', {
        page: args.page,
        status: args.status,
        q: args.q,
      })
      break
    case 'doudana_query':
      result = await runAction('query', {
        url: args.url,
        videoId: args.videoId,
        word: args.word,
        brand: args.brand,
        wait: args.wait !== false,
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
          intervalMinutes: args.intervalMinutes ?? 60,
        })
      }
      break
    case 'doudana_real_search_quote':
      result = await runAction('real-search-quote', {
        videoId: args.videoId,
        quantity: args.quantity ?? 20,
      })
      break
    case 'doudana_real_search_order':
      result = await runAction('real-search-order', {
        videoId: args.videoId,
        quantity: args.quantity,
        confirm: args.confirm,
      })
      break
    default:
      throw new Error(`未知工具: ${name}`)
  }

  const text = result?.summaryMarkdown
    ? result.refs
      ? `${result.summaryMarkdown}\n\n<!-- refs: ${JSON.stringify(result.refs)} -->`
      : result.summaryMarkdown
    : JSON.stringify(result, null, 2)

  return {
    content: [{ type: 'text', text }],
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
      const output = await handleToolCall(params?.name, params?.arguments || {})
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
