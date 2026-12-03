import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, rmdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const serverScript = fileURLToPath(new URL('../scripts/mcp.mjs', import.meta.url))
const videoId = 'c42dd978-026d-4007-ac87-6d99da2e9313'
const runId = 'cb92ec8d-9dee-4105-a50c-f1e5d17970a6'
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
  const server = createServer((request, response) => {
    const route = request.method + ' ' + request.url
    requests.push(route)
    const payload = responses[route]
    response.writeHead(payload ? 200 : 404, { 'content-type': 'application/json' })
    response.end(JSON.stringify(payload ?? { detail: 'Unexpected test request' }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((done) => server.close(done)))

  return {
    requests,
    async call(name, args) {
      const child = spawn(
        process.execPath,
        ['--import', isolateChild, serverScript],
        {
          env: {
            ...process.env,
            DOUDANA_TEST_DIRECTORY: testDirectory,
            DOUDANA_BASE_URL: 'http://127.0.0.1:' + server.address().port,
            DOUDANA_API_KEY: 'ddn_live_fixture',
          },
          stdio: ['pipe', 'pipe', 'pipe'],
          timeout: 8000,
          windowsHide: true,
        },
      )
      let output = ''
      let errors = ''
      child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk))
      child.stderr.setEncoding('utf8').on('data', (chunk) => (errors += chunk))
      const exited = once(child, 'close')
      child.stdin.end(JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }) + '\n')
      const [code] = await exited
      assert.equal(code, 0, errors)
      const message = JSON.parse(output)
      assert.ifError(message.error)
      assert.ok(!message.result.isError, message.result.content[0]?.text)
      return message.result
    },
  }
}

test('MCP query immediately returns a resumable run ID with one POST', async (t) => {
  const route = 'POST /blue-terms/queries'
  const { call, requests } = await fixture(t, {
    [route]: {
      id: runId,
      videoId,
      ...video,
      run: { ...selected, status: '排队中', result: null },
    },
  })
  const result = await call('doudana_query', { videoId })
  assert.ok(JSON.stringify(result).includes(runId))
  assert.match(result.content[0].text, /排队中|采集中|查询中/)
  assert.deepEqual(requests, [route])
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
