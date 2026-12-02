import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { initQuery } from '../../lib/sparql.js'
const logger = { debug () {} }

test('unconsumed graph responses do not block another endpoint or plugin', async () => {
  const backend = http.createServer((req, res) => {
    if (new URL(req.url, 'http://localhost').searchParams.get('query').startsWith('ASK')) {
      res.setHeader('content-type', 'application/sparql-results+json')
      res.end('{"head":{},"boolean":true}')
    } else {
      res.setHeader('content-type', 'application/n-triples')
      res.write('<http://example.org/s> <http://example.org/p> "streaming" .\n')
    }
  })
  backend.listen(0, '127.0.0.1'); await once(backend, 'listening')
  const graphs = []
  const controller = new AbortController()
  try {
    const url = `http://127.0.0.1:${backend.address().port}/query`
    const { query: plugin } = initQuery(logger, { slow: { url }, fast: { url } })
    const slow = plugin(logger); const fast = plugin(logger)
    for (let i = 0; i < 8; i++) {
      const graph = await slow('DESCRIBE <http://example.org/s>', { endpoint: 'slow', signal: controller.signal })
      graph.response.on('error', () => {})
      graphs.push(graph)
    }
    assert.equal(await fast('ASK {}', { endpoint: 'fast', ask: true, signal: AbortSignal.timeout(1000) }), true)
  } finally {
    controller.abort()
    for (const graph of graphs) graph.response.destroy()
    backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve))
  }
})

test('a partial graph body is cancelled without waiting for the server to finish', async () => {
  const backend = http.createServer((_req, res) => {
    res.setHeader('content-type', 'application/n-triples')
    res.write('<http://example.org/s> <http://example.org/p> "streaming" .\n')
  })
  backend.listen(0, '127.0.0.1'); await once(backend, 'listening')
  try {
    const { query: plugin } = initQuery(logger, { default: { url: `http://127.0.0.1:${backend.address().port}/query` } })
    const controller = new AbortController()
    const graph = await plugin(logger)('DESCRIBE <http://example.org/s>', { signal: controller.signal })
    const consumed = (async () => { for await (const chunk of graph.response) { assert(chunk.length > 0) } })()
    const rejected = assert.rejects(consumed)
    await delay(20)
    controller.abort()
    await rejected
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
