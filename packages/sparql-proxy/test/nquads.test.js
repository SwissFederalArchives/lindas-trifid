import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { describe, test } from 'node:test'
import trifid from '@lindas/trifid-core'
import factory from '../index.js'

describe('N-Quads export with collection pagination configured', () => {
  test('GET and POST keep named graphs and forward only the original query', async () => {
    const query = 'CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }'
    const body = Array.from({ length: 200 }, (_, i) => `<https://example.org/set> <https://cube.link/observation> <https://example.org/member/${i}> <https://example.org/graph/${i % 3}> .\n`).join('')
    const calls = []
    const backend = http.createServer(async (req, res) => {
      let payload = ''
      for await (const chunk of req) payload += chunk
      calls.push({
        query: (req.method === 'GET' ? new URL(req.url, 'http://localhost').searchParams : new URLSearchParams(payload)).get('query'),
        accept: req.headers.accept,
      })
      res.setHeader('content-type', 'application/n-quads')
      res.end(body)
    })
    backend.listen(0, '127.0.0.1')
    await once(backend, 'listening')
    let server
    try {
      ({ server } = await trifid({
        server: { logLevel: 'silent' },
        globals: { collectionPagination: { type: 'https://cube.link/ObservationSet', membershipPredicate: 'https://cube.link/observation', pageSize: 1 } },
      }, {
        proxy: {
          module: factory,
          config: {
            endpointUrl: `http://127.0.0.1:${backend.address().port}/query`,
            rewrite: false,
            serviceDescriptionWorkerUrl: new URL('./support/workerDouble.js', import.meta.url),
          },
        },
      }))
      for (const method of ['GET', 'POST']) {
        const params = new URLSearchParams({ query }).toString()
        const response = await server.inject({
          method,
          url: '/query' + (method === 'GET' ? `?${params}` : ''),
          headers: { accept: 'application/n-quads', ...(method === 'POST' && { 'content-type': 'application/x-www-form-urlencoded' }) },
          ...(method === 'POST' && { payload: params }),
        })
        assert.equal(response.statusCode, 200)
        assert.equal(response.headers['content-type'], 'application/n-quads')
        assert.equal(response.body, body)
      }
      assert.equal(calls.length, 2)
      assert.ok(calls.every(call => call.query === query && call.accept === 'application/n-quads'))
    } finally {
      await server?.close()
      backend.closeAllConnections()
      await new Promise(resolve => backend.close(resolve))
    }
  })
})
