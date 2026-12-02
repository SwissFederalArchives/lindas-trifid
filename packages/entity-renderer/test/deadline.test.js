import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import factory from '../index.js'
const setup = async (query, config = {}) => {
  const plugin = await factory({
    config: { rewrite: false, datasetBaseUrl: '', requestTimeout: 15, ...config },
    query,
    logger: { debug () {}, info () {}, warn () {}, error () {} },
    render: async () => ''
  })
  const request = { url: '/entity', protocol: 'https', hostname: 'example.org', headers: {}, cookies: {}, query: {}, session: new Map(), raw: new EventEmitter() }
  const result = { status: 200, body: undefined, hijacked: false }
  const reply = { callNotFound () { result.status = 404; return this }, raw: new EventEmitter(), status (s) { result.status = s; return this }, send (body) { result.body = body; return this }, hijack () { result.hijacked = true } }
  return { handler: await plugin.routeHandler(), request, reply, result }
}

test('the total deadline cancels the initial ASK and returns 504', async () => {
  let active = 0
  const { handler, request, reply, result } = await setup(async (_query, { signal }) => {
    active++
    try { await delay(100, undefined, { signal }); return true } finally { active-- }
  })
  await handler(request, reply)
  assert.equal(result.status, 504)
  assert.equal(active, 0)
  assert.equal(request.raw.listenerCount('aborted'), 0)
})

test('a disconnected caller cancels ASK without attempting a response', async () => {
  const { handler, request, reply, result } = await setup(async (_query, { signal }) => {
    reply.raw.emit('close')
    await delay(100, undefined, { signal })
  })
  await handler(request, reply)
  assert.equal(result.body, undefined)
  assert.equal(result.hijacked, true)
})

test('an upstream capacity error is 503 rather than a missing resource', async () => {
  const { handler, request, reply, result } = await setup(async () => { throw Object.assign(new Error('full'), { statusCode: 503 }) })
  await handler(request, reply)
  assert.equal(result.status, 503)
})

for (const requestTimeout of [undefined, 0]) {
  test(`no implicit deadline when requestTimeout is ${requestTimeout}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let observed
    let finish
    const { handler, request, reply, result } = await setup(async (_query, { signal }) => {
      observed = signal
      return new Promise(resolve => { finish = resolve })
    }, { requestTimeout })
    const work = handler(request, reply)
    t.mock.timers.tick(180001)
    assert.equal(observed.aborted, false)
    finish(false)
    await work
    assert.equal(result.status, 404)
    assert.equal(request.raw.listenerCount('aborted'), 0)
  })
}

test('an explicit three-minute deadline is honoured exactly', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let observed
  const { handler, request, reply, result } = await setup(async (_query, { signal }) => {
    observed = signal
    await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  }, { requestTimeout: 180000 })
  const work = handler(request, reply)
  t.mock.timers.tick(179999)
  assert.equal(observed.aborted, false)
  t.mock.timers.tick(1)
  await work
  assert.equal(result.status, 504)
  assert.equal(observed.reason.name, 'TimeoutError')
})
