import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import rdf from '@lindas/env'
import { initQuery } from '@lindas/trifid-core/lib/sparql.js'
import { LabelLoader } from '../renderer/labels/labelLoader.js'

// More concurrent callers than the removed global limit. Each backend response
// fits its own deadline; unrelated callers must not consume that execution time.
test('twelve healthy label loads all finish within their execution deadlines', async () => {
  let requests = 0
  let active = 0
  const backend = http.createServer((_req, res) => {
    requests++; active++
    const timer = setTimeout(() => {
      res.setHeader('content-type', 'application/n-triples')
      res.end('')
    }, 200)
    res.once('close', () => { active--; clearTimeout(timer) })
  })
  backend.listen(0, '127.0.0.1'); await once(backend, 'listening')
  try {
    const { query: plugin } = initQuery({ debug () {} }, { default: { url: `http://127.0.0.1:${backend.address().port}/query` } })
    const query = plugin({ debug () {} })
    const pointer = rdf.clownface({
      dataset: rdf.dataset([
        rdf.quad(rdf.namedNode('http://example.org/s'), rdf.namedNode('http://example.org/p'), rdf.namedNode('http://example.org/o')),
      ])
    })
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => new LabelLoader({
      query, replaceIri: value => value, concurrency: 2, chunkSize: 30, timeout: 350,
    }).tryFetchAll(pointer)))
    assert(results.every(result => result.status === 'fulfilled'), 'healthy label loads unexpectedly timed out')
    assert.equal(requests, 12)
    assert.equal(active, 0)
  } finally { backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)) }
})
