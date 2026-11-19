import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { initQuery } from '../../lib/sparql.js'
const logger = { debug () {} }

test('the budget is shared by different plugin loggers', async () => {
  let active = 0; let maximum = 0
  const backend = http.createServer(async (_req, res) => {
    active++; maximum = Math.max(maximum, active)
    await delay(15); active--
    res.setHeader('content-type', 'application/sparql-results+json')
    res.end('{"head":{},"boolean":true}')
  })
  backend.listen(0, '127.0.0.1'); await once(backend, 'listening')
  try {
    const { query } = initQuery(logger, { default: { url: `http://127.0.0.1:${backend.address().port}/query` } }, undefined, 2)
    const one = query(logger); const two = query(logger)
    await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? one : two)('ASK {}', { ask: true })))
    assert.equal(maximum, 2)
  } finally { backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)) }
})

test('a partial graph retains its slot until cancellation closes the body', async () => {
  let asks = 0
  const backend = http.createServer((req, res) => {
    if (new URL(req.url, 'http://localhost').searchParams.get('query').startsWith('ASK')) {
      asks++; res.setHeader('content-type', 'application/sparql-results+json'); res.end('{"head":{},"boolean":true}')
    } else {
      res.setHeader('content-type', 'application/n-triples')
      res.write('<http://example.org/s> <http://example.org/p> "streaming" .\n')
    }
  })
  backend.listen(0, '127.0.0.1'); await once(backend, 'listening')
  try {
    const { query: plugin } = initQuery(logger, { default: { url: `http://127.0.0.1:${backend.address().port}/query` } }, undefined, 1)
    const query = plugin(logger)
    const controller = new AbortController()
    const graph = await query('DESCRIBE <http://example.org/s>', { signal: controller.signal })
    const consumed = (async () => { for await (const chunk of graph.response) { assert(chunk.length > 0) } })()
    const rejected = assert.rejects(consumed)
    const next = query('ASK {}', { ask: true })
    await delay(20)
    assert.equal(asks, 0)
    controller.abort()
    await rejected
    assert.equal(await next, true)
    assert.equal(asks, 1)
  } finally { backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)) }
})

test('partial SELECT bodies are cancelled and parsed without hiding errors', async () => {
  const backend = http.createServer((_req, res) => {
    res.setHeader('content-type', 'application/sparql-results+json')
    res.write('{"head":{"vars":["s"]},"results":{"bindings":[')
  })
  backend.listen(0, '127.0.0.1'); await once(backend, 'listening')
  try {
    const { query: plugin } = initQuery(logger, { default: { url: `http://127.0.0.1:${backend.address().port}/query` } })
    const controller = new AbortController()
    const work = plugin(logger)('SELECT ?s WHERE {}', { select: true, signal: controller.signal })
    const rejected = assert.rejects(work)
    await delay(20); controller.abort()
    await rejected
  } finally { backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)) }
})
