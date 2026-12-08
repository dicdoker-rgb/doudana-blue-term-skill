import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, rmdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { renderQueryMarkdown } from '../scripts/doudana.mjs'

const serverScript = fileURLToPath(new URL('../scripts/mcp.mjs', import.meta.url))
const cliScript = fileURLToPath(new URL('../scripts/doudana.mjs', import.meta.url))
const videoId = 'c42dd978-026d-4007-ac87-6d99da2e9313'
const runId = 'cb92ec8d-9dee-4105-a50c-f1e5d17970a6'
const brand = { id: '8037547e-58ec-4ce5-a3e5-0ea41aee2812', name: '示例品牌' }
const otherBrand = { id: '56169ad1-e4a5-449a-a1ca-9a0097bfee83', name: '另一个品牌' }
const targetWords = [
  { id: '8a1ca8ac-d6b3-4ba7-b0a7-fcd6ada24b31', word: '目标一', brandId: brand.id },
  { id: '052f5a88-0230-4a1d-ad35-965a507b0ba3', word: '目标二', brandId: brand.id },
]
const video = {
  title: '用于测试的完整视频标题',
  author: '测试账号',
  url: 'https://www.douyin.com/video/123456789',
  target: '测试蓝词',
}
const captured = {
  targetHitPercent: 75,
  terms: [
    { word: '测试蓝词', ratio: '75%' },
    { word: '完整展开才显示的蓝词', ratio: '25%' },
  ],
  engagement: { likes: 20, comments: 3, favorites: 5, shares: 1 },
}
const selected = { id: runId, target: video.target, status: '命中', result: captured }

const isolateChild = 'data:text/javascript,' + encodeURIComponent(
  [
    "import os from 'node:os'",
    "import { syncBuiltinESMExports } from 'node:module'",
    'os.homedir = () => process.env.DOUDANA_TEST_DIRECTORY',
    'syncBuiltinESMExports()',
    'const fetchLoopback = globalThis.fetch',
    'globalThis.fetch = (url, options) => {',
    '  if (new URL(url).origin !== process.env.DOUDANA_BASE_URL) {',
    "    throw new Error('Test tried to access an unexpected API host')",
    '  }',
    '  return fetchLoopback(url, options)',
    '}',
  ].join('\n'),
)

async function fixture(t, responses) {
  const testDirectory = await mkdtemp(join(tmpdir(), 'doudana-mcp-'))
  const configDirectory = join(testDirectory, '.doudana')
  t.after(async () => {
    await rm(join(configDirectory, 'refs.json'), { force: true })
    await rmdir(configDirectory).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    await rmdir(testDirectory)
  })
  const requests = []
  const bodies = []
  const idempotencyKeys = []
  const server = createServer(async (request, response) => {
    const route = request.method + ' ' + request.url
    let body = ''
    request.setEncoding('utf8')
    for await (const chunk of request) body += chunk
    requests.push(route)
    if (body) bodies.push({ route, body: JSON.parse(body) })
    const requestId = request.headers['idempotency-key']
    if (requestId) idempotencyKeys.push(requestId)
    const reply = responses[route]
    const payload = Array.isArray(reply) ? reply.shift() : reply
    response.writeHead(payload?.httpStatus ?? (payload ? 200 : 404), { 'content-type': 'application/json' })
    response.end(JSON.stringify(payload ?? { detail: 'Unexpected test request' }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((done) => server.close(done)))

  async function run(script, args, input) {
    const child = spawn(
      process.execPath,
      ['--import', isolateChild, script, ...args],
      {
        env: {
          ...process.env,
          DOUDANA_TEST_DIRECTORY: testDirectory,
          DOUDANA_BASE_URL: 'http://127.0.0.1:' + server.address().port,
          DOUDANA_API_KEY: 'ddn_live_fixture',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 12000,
        windowsHide: true,
      },
    )
    let output = ''
    let errors = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => (errors += chunk))
    const exited = once(child, 'close')
    child.stdin.end(input)
    const [code] = await exited
    assert.equal(code, 0, errors)
    return output
  }

  async function rpc(method, params) {
    const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n'
    const messages = (await run(serverScript, [], input)).trimEnd().split(/\r?\n/u)
      .map((line) => JSON.parse(line))
    const message = messages.pop()
    assert.equal(message.id, 1)
    assert.ifError(message.error)
    return { result: message.result, notifications: messages }
  }

  return {
    requests,
    bodies,
    idempotencyKeys,
    async cli(...args) {
      return JSON.parse(await run(cliScript, args))
    },
    async list() {
      return (await rpc('tools/list')).result.tools
    },
    async call(name, args) {
      const { result, notifications } = await rpc('tools/call', { name, arguments: args })
      assert.deepEqual(notifications, [])
      assert.ok(!result.isError, result.content[0]?.text)
      return result
    },
    async callWithProgress(name, args, progressToken) {
      const exchange = await rpc('tools/call', {
        name,
        arguments: args,
        _meta: { progressToken },
      })
      assert.ok(!exchange.result.isError, exchange.result.content[0]?.text)
      return exchange
    },
  }
}

test('MCP lists saved targets and saves a primary target with alternatives', async (t) => {
  const list = 'GET /blue-terms/words?page=2'
  const add = 'POST /blue-terms/words'
  const word = {
    ...targetWords[0],
    brand: brand.name,
    alternatives: ['备选甲', '备选乙'],
  }
  const { list: tools, call, requests, bodies } = await fixture(t, {
    [list]: { items: [word], page: 2, pageCount: 2, total: 16, brands: [brand] },
    [add]: word,
  })
  const schemas = Object.fromEntries((await tools()).map((tool) => [tool.name, tool.inputSchema]))
  assert.equal(schemas.doudana_words.properties.page.type, 'integer')
  assert.deepEqual(schemas.doudana_add_word.required, ['word'])
  assert.deepEqual(schemas.doudana_add_word.properties.alternatives.items, { type: 'string' })

  const listing = (await call('doudana_words', { page: 2 })).content[0].text
  assert.ok(listing.includes(word.word))
  assert.ok(listing.includes('备选甲'))
  assert.ok(listing.includes(brand.name))

  const added = (await call('doudana_add_word', {
    word: word.word,
    alternatives: word.alternatives,
    brandId: brand.id,
  })).content[0].text
  assert.ok(added.includes(word.word))
  assert.ok(added.includes('备选乙'))
  assert.deepEqual(requests, [list, add])
  assert.deepEqual(bodies, [{
    route: add,
    body: { word: word.word, alternatives: '备选甲,备选乙', brandId: brand.id },
  }])
})

test('MCP forwards existing multi-target selections and their brand to query and schedule', async (t) => {
  const account = 'GET /account'
  const query = 'POST /blue-terms/queries'
  const schedule = 'POST /blue-terms/schedules'
  const { list, call, requests, bodies } = await fixture(t, {
    [account]: {
      brands: [brand, otherBrand],
      words: [
        ...targetWords,
        ...targetWords.map((target, index) => ({
          id: 'other-word-' + index,
          word: target.word,
          brandId: otherBrand.id,
        })),
      ],
    },
    [query]: { id: runId, videoId, ...video, run: selected },
    [schedule]: { id: runId, videoId, scheduleState: 'active' },
  })
  const schemas = Object.fromEntries((await list()).map((tool) => [tool.name, tool.inputSchema]))
  for (const key of ['doudana_query', 'doudana_schedule']) {
    assert.equal(schemas[key].properties.word.type, 'string')
    assert.deepEqual(schemas[key].properties.words.items, { type: 'string' })
    assert.equal(schemas[key].properties.brand.type, 'string')
    assert.equal(schemas[key].properties.brandId.type, 'string')
  }

  const words = targetWords.map((target) => target.word)
  const wordIds = targetWords.map((target) => target.id)
  const duration = { days: 1, hours: 2, expectedPriceCents: 1300 }
  await call('doudana_query', { videoId, words, brand: brand.name })
  await call('doudana_schedule', { videoId, words, brandId: brand.id, intervalMinutes: 30, ...duration })
  await call('doudana_query', { videoId, word: words[0], brandId: brand.id })
  await call('doudana_schedule', { videoId, word: words[0], brand: brand.name, ...duration })
  await assert.rejects(() => call('doudana_query', { videoId, word: words[0], words }))
  assert.deepEqual(requests, [account, query, account, schedule, query, schedule])
  assert.deepEqual(bodies, [
    { route: query, body: { fresh: true, videoId, wordIds } },
    { route: schedule, body: { videoId, wordIds, intervalMinutes: 30, ...duration } },
    { route: query, body: { fresh: true, videoId, word: words[0], brandId: brand.id } },
    { route: schedule, body: { videoId, word: words[0], brand: brand.name, intervalMinutes: 60, ...duration } },
  ])
})

test('MCP schedule only combines primary targets from one brand and toggles an existing schedule directly', async (t) => {
  const account = 'GET /account'
  const toggle = 'PATCH /blue-terms/schedules/' + runId
  const { call, requests, bodies } = await fixture(t, {
    [account]: {
      brands: [brand, otherBrand],
      words: [
        { ...targetWords[0], alternatives: ['备选甲'] },
        { ...targetWords[1], brandId: otherBrand.id },
      ],
    },
    [toggle]: { id: runId, enabled: false },
  })
  const words = targetWords.map((target) => target.word)
  const duration = { days: 1, expectedPriceCents: 1300 }
  await assert.rejects(() => call('doudana_schedule', { videoId, words, ...duration }), /同一品牌/)
  await assert.rejects(
    () => call('doudana_schedule', { videoId, words, brandId: brand.id, ...duration }),
    /尚未保存/,
  )
  await assert.rejects(
    () => call('doudana_schedule', { videoId, words: [words[0], '备选甲'], brandId: brand.id, ...duration }),
    /尚未保存/,
  )
  await call('doudana_schedule', { scheduleId: runId, enabled: false })
  assert.deepEqual(requests, [account, account, account, toggle])
  assert.deepEqual(bodies, [{ route: toggle, body: { enabled: false } }])
})

test('MCP query with wait disabled returns a resumable run ID with one POST', async (t) => {
  const route = 'POST /blue-terms/queries'
  const { call, requests } = await fixture(t, {
    [route]: {
      id: runId,
      videoId,
      ...video,
      run: { ...selected, status: '排队中', result: null },
    },
  })
  const result = await call('doudana_query', { videoId, wait: false })
  const text = result.content[0].text
  assert.equal(text, '已提交，查询中。\n\n任务编号 `' + runId + '`')
  assert.deepEqual(result.structuredContent, {
    runId,
    checking: true,
    status: '查询中',
    continuation: {
      name: 'doudana_query_status',
      arguments: { runId },
      continueAutomatically: false,
    },
  })
  assert.deepEqual(requests, [route])
})

test('MCP reads a blue query quote without submitting and forwards the confirmed amount', async (t) => {
  const quoteRoute = 'POST /blue-terms/query-quote'
  const submitRoute = 'POST /blue-terms/queries'
  const quote = { priceCents: 225, balanceCents: 900, free: false }
  const { call, requests, bodies, idempotencyKeys } = await fixture(t, {
    [quoteRoute]: quote,
    [submitRoute]: { id: runId, videoId, ...video, run: selected },
  })
  const result = await call('doudana_query_quote', { videoId })
  assert.deepEqual(result.structuredContent, quote)
  assert.match(result.content[0].text, /¥2\.25/u)
  assert.deepEqual(requests, [quoteRoute])
  assert.deepEqual(idempotencyKeys, [])
  await call('doudana_query', { videoId, expectedPriceCents: 225, idempotencyKey: runId })
  assert.deepEqual(requests, [quoteRoute, submitRoute])
  assert.deepEqual(idempotencyKeys, [runId])
  assert.deepEqual(bodies[1], {
    route: submitRoute,
    body: { videoId, fresh: true, expectedPriceCents: 225 },
  })
})

test('MCP schedule quote normalizes hours, then only submits with a confirmed amount', async (t) => {
  const account = 'GET /account'
  const submit = 'POST /blue-terms/schedules'
  const { call, requests, bodies, idempotencyKeys } = await fixture(t, {
    [account]: {
      servicePricing: { monitorDayPriceCents: 500, monitorHourPriceCents: 125 },
      balanceCents: 5000,
    },
    [submit]: { id: runId, videoId },
  })
  const quote = await call('doudana_schedule_quote', { hours: 30, intervalMinutes: 120 })
  assert.deepEqual(quote.structuredContent, {
    days: 1, hours: 6, intervalMinutes: 120, priceCents: 1250, balanceCents: 5000, free: false,
  })
  assert.match(quote.content[0].text, /¥12\.50/u)
  await assert.rejects(() => call('doudana_schedule', { videoId, hours: 30 }), /确认金额/u)
  assert.deepEqual(requests, [account])
  await call('doudana_schedule', {
    videoId,
    hours: 30,
    intervalMinutes: 120,
    word: targetWords[0].word,
    expectedPriceCents: 1250,
    idempotencyKey: runId,
  })
  assert.deepEqual(requests, [account, submit])
  assert.deepEqual(bodies, [{
    route: submit,
    body: { videoId, days: 1, hours: 6, intervalMinutes: 120, word: targetWords[0].word, expectedPriceCents: 1250 },
  }])
  assert.deepEqual(idempotencyKeys, [runId])
})

test('MCP repeated share submissions request fresh runs with distinct keys and retain the result format', async (t) => {
  const submit = 'POST /blue-terms/queries'
  const share = '复制打开抖音，看看这条作品 https://v.douyin.com/example/'
  const nextRunId = '09cf1381-1731-43c9-bca1-9b80b28491ca'
  const first = { id: runId, videoId, ...video, run: selected }
  const next = {
    ...first,
    id: nextRunId,
    run: {
      ...selected,
      id: nextRunId,
      result: {
        targetHitPercent: 60,
        terms: [
          { word: selected.target, ratio: '60%' },
          { word: '新一轮完整蓝词', ratio: '40%' },
        ],
        engagement: { likes: 38, comments: 9, favorites: 6, shares: 2 },
      },
    },
  }
  const { call, requests, bodies, idempotencyKeys } = await fixture(t, {
    [submit]: [first, next],
  })
  const oldResult = await call('doudana_query', { url: share })
  const newResult = await call('doudana_query', { url: share })
  assert.equal(oldResult.structuredContent.runId, runId)
  assert.equal(newResult.structuredContent.runId, nextRunId)
  const expected = renderQueryMarkdown({ ...next, checking: false })
  assert.equal(newResult.content[0].text, expected + '\n\n任务编号 `' + nextRunId + '`')
  assert.match(newResult.content[0].text, /新一轮完整蓝词.*40%/)
  assert.match(newResult.content[0].text, /点赞 `38`.*评论 `9`.*收藏 `6`.*分享 `2`/)
  assert.deepEqual(requests, [submit, submit])
  assert.deepEqual(bodies, [1, 2].map(() => ({ route: submit, body: { fresh: true, url: share } })))
  assert.equal(idempotencyKeys.length, 2)
  for (const key of idempotencyKeys) assert.match(key, /^[\da-f-]{36}$/u)
  assert.notEqual(...idempotencyKeys)
})

test('Node CLI uses the same explicit idempotency key to retry a fresh submission', async (t) => {
  const submit = 'POST /blue-terms/queries'
  const key = '8ab64ed4-c77a-4260-8666-e1e5997e9488'
  const { cli, requests, bodies, idempotencyKeys } = await fixture(t, {
    [submit]: { id: runId, videoId, ...video, run: selected },
  })
  const args = ['query', '--video-id', videoId, '--idempotency-key', key]
  const first = await cli(...args)
  const retry = await cli(...args)
  assert.equal(first.id, runId)
  assert.equal(retry.id, first.id)
  assert.deepEqual(requests, [submit, submit])
  assert.deepEqual(bodies, [1, 2].map(() => ({ route: submit, body: { fresh: true, videoId } })))
  assert.deepEqual(idempotencyKeys, [key, key])
})

test('MCP query waits by default across checking and returns the same run result', async (t) => {
  const submit = 'POST /blue-terms/queries'
  const poll = 'GET /blue-terms/queries/' + runId + '?videoId=' + videoId
  const query = { id: runId, videoId, ...video }
  const { call, requests } = await fixture(t, {
    [submit]: { ...query, run: { ...selected, status: '排队中', result: null } },
    [poll]: [
      { ...query, run: { ...selected, status: '查询中', result: null } },
      { ...query, run: selected },
    ],
  })
  const result = await call('doudana_query', { videoId })
  const text = result.content[0].text
  assert.match(text, /75%/)
  assert.ok(text.includes(captured.terms[1].word))
  assert.ok(text.includes('任务编号 `' + runId + '`'))
  assert.doesNotMatch(text, /继续同一轮/)
  assert.deepEqual(result.structuredContent, {
    runId,
    checking: false,
    status: '命中',
  })
  assert.deepEqual(requests, [submit, poll, poll])
})

test('MCP sends one progress notification before the result when a client requests progress', async (t) => {
  const submit = 'POST /blue-terms/queries'
  const poll = 'GET /blue-terms/queries/' + runId + '?videoId=' + videoId
  const query = { id: runId, videoId, ...video }
  const { callWithProgress, requests } = await fixture(t, {
    [submit]: { ...query, run: { ...selected, status: '排队中', result: null } },
    [poll]: { ...query, run: selected },
  })
  const { notifications, result } = await callWithProgress('doudana_query', { videoId }, 0)
  assert.deepEqual(notifications, [{
    jsonrpc: '2.0',
    method: 'notifications/progress',
    params: { progressToken: 0, progress: 1, message: '已提交，查询中。任务编号 ' + runId },
  }])
  assert.match(result.content[0].text, /75%/)
  assert.deepEqual(requests, [submit, poll])
})

test('MCP status can read once or wait for the same run to finish with a failure reason', async (t) => {
  const read = 'GET /blue-terms/queries/' + runId
  const poll = read + '?videoId=' + videoId
  const reason = '采集超时，请稍后重查。'
  const query = { id: runId, videoId, ...video }
  const { call, list, requests } = await fixture(t, {
    [read]: { ...query, run: { ...selected, status: '查询中', result: null } },
    [poll]: { ...query, run: { ...selected, status: '查询失败', failureReason: reason, result: null } },
  })
  const tools = await list()
  for (const name of ['doudana_query', 'doudana_query_status']) {
    assert.equal(tools.find((tool) => tool.name === name).inputSchema.properties.wait.default, true)
  }

  const pending = await call('doudana_query_status', { runId, wait: false })
  assert.equal(pending.content[0].text, '查询中。\n\n任务编号 `' + runId + '`')
  assert.equal(pending.structuredContent.continuation.continueAutomatically, false)
  assert.deepEqual(requests, [read])

  const failed = await call('doudana_query_status', { runId })
  const text = failed.content[0].text
  assert.ok(text.includes(reason))
  assert.ok(text.includes('任务编号 `' + runId + '`'))
  assert.doesNotMatch(text, /继续同一轮/)
  assert.deepEqual(failed.structuredContent, {
    runId,
    checking: false,
    status: '查询失败',
  })
  assert.deepEqual(requests, [read, read, poll])
})

test('MCP offers manual continuation on the same task when status access is denied', async (t) => {
  const submit = 'POST /blue-terms/queries'
  const read = 'GET /blue-terms/queries/' + runId
  const poll = read + '?videoId=' + videoId
  const denial = { httpStatus: 403, detail: '当前密钥没有读取权限。' }
  const { call, requests } = await fixture(t, {
    [submit]: { id: runId, videoId, ...video, run: { ...selected, status: '排队中', result: null } },
    [read]: denial,
    [poll]: denial,
  })
  const first = await call('doudana_query_status', { runId })
  assert.equal(first.structuredContent.checking, null)
  const submitted = await call('doudana_query', { videoId })
  assert.equal(submitted.structuredContent.checking, true)
  for (const result of [first, submitted]) {
    assert.equal(result.structuredContent.pollError, denial.detail)
    assert.deepEqual(result.structuredContent.continuation, {
      name: 'doudana_query_status',
      arguments: { runId },
      continueAutomatically: false,
    })
    assert.match(result.content[0].text, /恢复访问后/)
    assert.doesNotMatch(result.content[0].text, /doudana_query_status/)
  }
  assert.deepEqual(requests, [read, submit, poll])
})

test('MCP keeps the same task as the continuation after a temporary status error', async (t) => {
  const read = 'GET /blue-terms/queries/' + runId
  const temporary = { httpStatus: 503, detail: '暂时无法读取任务。' }
  const { call, requests } = await fixture(t, { [read]: temporary })

  const result = await call('doudana_query_status', { runId })
  assert.equal(result.structuredContent.pollError, temporary.detail)
  assert.deepEqual(result.structuredContent.continuation, {
    name: 'doudana_query_status',
    arguments: { runId },
    continueAutomatically: true,
  })
  assert.doesNotMatch(result.content[0].text, /doudana_query_status/)
  assert.deepEqual(requests, [read])
})

test('MCP result shows actual zero, unknown counts and comparable interaction changes', async (t) => {
  const read = 'GET /blue-terms/queries/' + runId
  const { call, requests } = await fixture(t, {
    [read]: {
      id: runId,
      videoId,
      ...video,
      run: {
        ...selected,
        result: {
          ...captured,
          capturedAt: Date.parse('2026-12-03T08:05:01Z'),
          engagement: { likes: 43, comments: 0, favorites: null, shares: 5 },
        },
      },
      comparison: {
        capturedAt: Date.parse('2026-12-02T07:45:01Z'),
        hitRatePoints: 15,
        engagement: { likes: 7, comments: 0, favorites: 8, shares: -2 },
      },
    },
  })
  const text = (await call('doudana_query_status', { runId })).content[0].text
  assert.ok(text.includes('- **采集时间**：2026-12-03 16:05:01'))
  assert.ok(text.includes('点赞 `43` **(+7)** · 💬 评论 `0` · ⭐ 收藏 `—` · ↗️ 分享 `5` **(-2)**'))
  assert.doesNotMatch(text, /\(\+8\)|\(\+0\)/)
  assert.deepEqual(requests, [read])
})

test('MCP query with wait enabled skips polling when the submitted run is already final', async (t) => {
  const route = 'POST /blue-terms/queries'
  const { call, requests } = await fixture(t, {
    [route]: { id: runId, videoId, ...video, run: selected },
  })
  const result = await call('doudana_query', { videoId, wait: true })
  assert.match(result.content[0].text, /75%/)
  assert.deepEqual(requests, [route])
})

test('MCP query status reads the selected run even while a newer run is checking', async (t) => {
  const route = 'GET /blue-terms/queries/' + runId
  const { call, requests } = await fixture(t, {
    [route]: { id: runId, videoId, ...video, checking: true, run: selected },
  })
  const text = (await call('doudana_query_status', { runId })).content[0].text
  assert.match(text, /75%/)
  assert.doesNotMatch(text, /排队中|采集中|查询中/)
  assert.ok(text.includes(captured.terms[1].word))
  assert.deepEqual(requests, [route])
})

test('MCP compact and detailed lists each make one read request', async (t) => {
  const route = 'GET /blue-terms/videos'
  const { call, requests } = await fixture(t, {
    [route]: {
      total: 1,
      page: 1,
      pageCount: 1,
      items: [{ id: videoId, ...video, status: '命中', hitRatePercent: 75, distribution: captured }],
    },
  })
  const compactText = (await call('doudana_videos', {})).content[0].text
  assert.deepEqual(requests, [route])
  assert.ok(compactText.includes(video.title))
  assert.match(compactText, /75%/)
  assert.ok(!compactText.includes(captured.terms[1].word))

  const detailedText = (await call('doudana_videos', { details: true })).content[0].text
  assert.ok(detailedText.includes(captured.terms[1].word))
  assert.deepEqual(requests, [route, route])
})

test('MCP video detail expands a single existing result with a read request', async (t) => {
  const route = 'GET /blue-terms/videos/' + videoId
  const { call, requests } = await fixture(t, {
    [route]: {
      videoId,
      ...video,
      status: '命中',
      engagement: captured.engagement,
      selected,
      history: { total: 1, page: 1, pageCount: 1, items: [selected] },
      schedules: [],
    },
  })
  const text = (await call('doudana_video', { videoId })).content[0].text
  assert.ok(text.includes(video.title))
  assert.ok(text.includes(captured.terms[1].word))
  assert.deepEqual(requests, [route])
})

test('CLI and MCP use the confirmed real-search quote for the submitted order', async (t) => {
  const read = 'GET /real-search/videos/' + videoId
  const submit = 'POST /real-search/orders'
  const { call, cli, requests, bodies, idempotencyKeys } = await fixture(t, {
    [read]: { unitPrice: 125, target: video.target, remaining: 100, balance: 10000 },
    [submit]: { httpStatus: 201 },
  })
  const { structuredContent: quote } = await call('doudana_real_search_quote', { videoId })
  assert.equal(quote.requestedQuantity, 50)
  assert.equal(quote.unitPriceCents, 125)
  assert.equal(quote.targetWord, video.target)
  assert.equal(quote.estimatedTotalYuan, '¥62.50')
  const cliQuote = await cli('real-search-quote', '--video-id', videoId)
  assert.equal(cliQuote.requestedQuantity, 50)
  assert.equal(cliQuote.unitPriceCents, quote.unitPriceCents)
  assert.equal(cliQuote.targetWord, quote.targetWord)
  assert.deepEqual(requests, [read, read])

  await call('doudana_real_search_order', {
    videoId: quote.videoId,
    quantity: quote.requestedQuantity,
    unitPriceCents: quote.unitPriceCents,
    targetWord: quote.targetWord,
    confirm: true,
    idempotencyKey: runId,
  })
  await cli(
    'real-search-order', '--video-id', cliQuote.videoId, '--quantity', String(cliQuote.requestedQuantity),
    '--unit-price-cents', String(cliQuote.unitPriceCents), '--target-word', cliQuote.targetWord,
    '--confirm', '--idempotency-key', runId,
  )
  const order = { videoId, quantity: 50, unitPrice: 125, target: video.target }
  assert.deepEqual(bodies, [{ route: submit, body: order }, { route: submit, body: order }])
  assert.deepEqual(idempotencyKeys, [runId, runId])
})

test('real-search orders need consent and a complete quote and stop on stale prices or targets', async (t) => {
  const submit = 'POST /real-search/orders'
  const { call, requests } = await fixture(t, {
    [submit]: [
      { httpStatus: 409, detail: '单价已变化，请重新打开下单。' },
      { httpStatus: 409, detail: '目标词已变化，请重新打开下单。' },
      { httpStatus: 403, detail: '缺少真人搜下单权限。' },
    ],
  })
  const order = { videoId, quantity: 50, unitPriceCents: 125, targetWord: video.target, confirm: true }
  await assert.rejects(() => call('doudana_real_search_order', { ...order, confirm: false }), /用户同意/)
  await assert.rejects(() => call('doudana_real_search_order', { ...order, unitPriceCents: undefined }), /确认的单价和目标词/)
  await assert.rejects(() => call('doudana_real_search_order', { ...order, targetWord: undefined }), /确认的单价和目标词/)
  assert.deepEqual(requests, [])

  for (const reason of [/重新报价.*确认/, /重新报价.*确认/, /缺少真人搜下单权限/]) {
    await assert.rejects(() => call('doudana_real_search_order', order), reason)
  }
  assert.deepEqual(requests, [submit, submit, submit])
})

test('real search enforces the new minimum while preserving legacy order retry arguments', async (t) => {
  const read = 'GET /real-search/videos/' + videoId
  const submit = 'POST /real-search/orders'
  const { call, cli, requests, bodies, idempotencyKeys } = await fixture(t, {
    [read]: { unitPrice: 125, target: video.target, remaining: 49, balance: 10000 },
    [submit]: { httpStatus: 201 },
  })
  const legacy = { videoId, quantity: 49, unitPriceCents: 125, targetWord: video.target, confirm: true }
  await assert.rejects(() => call('doudana_real_search_quote', { videoId, quantity: 49 }), /至少 50 次/)
  await assert.rejects(() => cli('real-search-quote', '--video-id', videoId, '--quantity', '49'), /至少 50 次/)
  await assert.rejects(() => call('doudana_real_search_order', legacy), /至少 50 次/)
  assert.deepEqual(requests, [])

  await assert.rejects(() => call('doudana_real_search_quote', { videoId }), /还可下单 49 次/)
  await call('doudana_real_search_order', { ...legacy, idempotencyKey: runId })
  assert.deepEqual(requests, [read, submit])
  assert.deepEqual(bodies, [{ route: submit, body: { videoId, quantity: 49, unitPrice: 125, target: video.target } }])
  assert.deepEqual(idempotencyKeys, [runId])
})
