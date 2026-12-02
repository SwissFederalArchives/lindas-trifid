import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import trifid from '../index.js'

const createServer = async (t) => {
  const requests = []
  const { server } = await trifid({ server: { logLevel: 'silent' } }, {
    probe: {
      module: async () => ({
        defaultConfiguration: async () => ({ paths: ['/signal-check'], methods: ['GET'] }),
        routeHandler: async () => async (request) => {
          requests.push(request)
          return { custom: request.trifidSignal instanceof AbortSignal, native: request.signal instanceof AbortSignal }
        },
      }),
    },
  })
  t.after(() => server.close())
  return { server, requests }
}

// Fastify 5.12 has a native getter-only request.signal. Decorating that name
// breaks request construction before any plugin handler can run.
describe('Trifid request cancellation', () => {
  it('coexists with Fastify native request.signal', async (t) => {
    const { server, requests } = await createServer(t)
    for (let i = 0; i < 2; i++) {
      const response = await server.inject({ method: 'GET', url: '/signal-check' })
      assert.equal(response.statusCode, 200)
      assert.deepEqual(response.json(), { custom: true, native: true })
    }
    assert.notEqual(requests[0].trifidSignal, requests[1].trifidSignal)
    assert.notEqual(requests[0].trifidSignal, requests[0].signal)
    assert.equal(requests[0].trifidSignal.aborted, false)
    assert.equal(requests[1].trifidSignal.aborted, false)
  })
})
