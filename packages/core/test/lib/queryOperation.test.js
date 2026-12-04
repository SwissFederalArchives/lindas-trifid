import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { describe, test } from 'node:test'
import { generateClient } from '../../lib/sparql.js'

describe('SPARQL query HTTP operation', () => {
  test('forwards POST, headers and cancellation options for every query form', async () => {
    const calls = []
    const backend = http.createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      const query = req.method === 'GET'
        ? new URL(req.url, 'http://localhost').searchParams.get('query')
        : new URLSearchParams(body).get('query')
      calls.push({ method: req.method, query, cookie: req.headers.cookie, url: req.url })
      if (query.startsWith('ASK')) {
        res.setHeader('content-type', 'application/sparql-results+json')
        res.end('{"head":{},"boolean":true}')
      } else if (query.startsWith('SELECT')) {
        res.setHeader('content-type', 'application/sparql-results+json')
        res.end('{"head":{"vars":["label"]},"results":{"bindings":[{"label":{"type":"literal","value":"Zürich"}}]}}')
      } else {
        res.setHeader('content-type', 'application/n-triples')
        res.end('<https://example.org/member> <http://schema.org/name> "Zürich" .\n')
      }
    })
    backend.listen(0, '127.0.0.1')
    await once(backend, 'listening')
    try {
      const client = generateClient(`http://127.0.0.1:${backend.address().port}/query`)
      for (const signal of [undefined, new AbortController().signal]) {
        const options = { operation: 'postUrlencoded', headers: { cookie: 'endpointName=test' }, signal }
        assert.equal(await client.query('ASK {}', { ...options, ask: true }), true)
        const selected = await client.query('SELECT ?label WHERE {}', { ...options, select: true })
        assert.equal(selected[0].label.value, 'Zürich')
        const sparql = `CONSTRUCT { ?s ?p ?o } WHERE { VALUES ?s { ${Array.from({ length: 300 }, (_, i) => `<https://example.org/member/${i}>`).join(' ')} } ?s ?p ?o }`
        const graph = await client.query(sparql, options)
        let text = ''
        for await (const chunk of graph.response) text += chunk
        assert.ok(text.includes('Zürich'))
        assert.equal(calls.at(-1).query, sparql)
      }
      assert.equal(calls.length, 6)
      assert.ok(calls.every(call => call.method === 'POST' && call.cookie === 'endpointName=test' && call.url === '/query'))
      // Other callers retain the original GET default.
      assert.equal(await client.query('ASK {}', { ask: true }), true)
      assert.equal(calls.at(-1).method, 'GET')
    } finally {
      backend.closeAllConnections()
      await new Promise(resolve => backend.close(resolve))
    }
  })
})
