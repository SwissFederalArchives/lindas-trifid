import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { describe, test } from 'node:test'
import trifid from '@lindas/trifid-core'
import factory from '../index.js'

const first = '<https://example.org/set> <https://cube.link/observation> <https://example.org/1> .\n'
const last = '<https://example.org/set> <https://cube.link/observation> <https://example.org/2> .\n'

const setup = async (t, requestTimeout = 0) => {
  let source
  let signal
  let closed
  const upstreamClosed = new Promise(resolve => { closed = resolve })
  const instance = await trifid({ server: { logLevel: 'silent', options: { logger: false } } }, {
    entity: {
      module: async args => factory({
        ...args,
        query: async (_query, options) => {
          if (options.ask) return true
          signal = options.signal
          source = new Readable({ read() {} })
          source.once('close', closed)
          signal.addEventListener('abort', () => source.destroy(signal.reason), { once: true })
          source.push(first)
          return { contentType: 'application/n-triples', response: source }
        },
      }),
      config: { rewrite: false, datasetBaseUrl: '', requestTimeout },
    },
  })
  const { server } = instance
  await server.listen({ host: '127.0.0.1', port: 0 })
  t.after(async () => {
    source?.destroy()
    server.server.closeAllConnections()
    await server.close()
  })
  return {
    url: `http://127.0.0.1:${server.server.address().port}/set`,
    source: () => source,
    signal: () => signal,
    closed: async () => Promise.race([upstreamClosed, delay(1500).then(() => { throw new Error('Upstream did not close') })]),
  }
}

describe('large observation RDF download over HTTP', () => {
  test('sends members before the complete description has arrived', async (t) => {
    const app = await setup(t)
    const response = await fetch(app.url, { headers: { accept: 'application/n-triples', 'accept-encoding': 'identity' } })
    assert.equal(response.status, 200)
    assert.equal(app.source().readableEnded, false)
    app.source().push(last)
    app.source().push(null)
    const body = await response.text()
    assert.ok(body.includes('https://example.org/1'))
    assert.ok(body.includes('https://example.org/2'))
    assert.equal(app.signal().aborted, false)
  })

  test('a disconnected download still cancels the upstream after headers were sent', async (t) => {
    const app = await setup(t)
    const response = await fetch(app.url, { headers: { accept: 'application/n-triples', 'accept-encoding': 'identity' } })
    const reader = response.body.getReader()
    await reader.read()
    await reader.cancel()
    await app.closed()
    assert.equal(app.signal().aborted, true)
    assert.equal(app.source().destroyed, true)
  })

  test('the dereferencing deadline remains active during a stalled streamed body', async (t) => {
    const app = await setup(t, 100)
    const response = await fetch(app.url, { headers: { accept: 'application/n-triples', 'accept-encoding': 'identity' } })
    const reader = response.body.getReader()
    await reader.read()
    await assert.rejects(reader.read())
    await app.closed()
    assert.equal(app.signal().reason.name, 'TimeoutError')
  })

  test('an upstream failure after the first member aborts the HTTP download', async (t) => {
    const app = await setup(t)
    const response = await fetch(app.url, { headers: { accept: 'application/n-triples', 'accept-encoding': 'identity' } })
    const reader = response.body.getReader()
    await reader.read()
    const failed = assert.rejects(reader.read())
    app.source().destroy(new Error('Fixture upstream failed'))
    await failed
    await app.closed()
  })
})
