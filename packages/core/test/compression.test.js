import { strictEqual } from 'node:assert'
import { Readable } from 'node:stream'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { brotliDecompress, gunzip } from 'node:zlib'
import trifid from '../index.js'

const body = '<https://example.org/s> <https://example.org/p> "Zürich" .\n'.repeat(200)

for (const contentType of ['text/turtle', 'application/n-quads']) {
  for (const [encoding, decompress] of [['gzip', gunzip], ['br', brotliDecompress]]) {
    test(`preserves the complete ${encoding} compressed ${contentType} stream`, { timeout: 5000 }, async () => {
      const { server } = await trifid({ server: { logLevel: 'silent' } }, {
        probe: {
          module: async () => ({
            defaultConfiguration: async () => ({ paths: ['/rdf'], methods: ['GET'] }),
            routeHandler: async () => async (_request, reply) => {
              const stream = Readable.from((async function * () {
                for (let i = 0; i < 3; i++) {
                  await setImmediate()
                  yield body
                }
              })())
              return reply.type(contentType).send(stream)
            },
          }),
        },
      })
      try {
        const response = await server.inject({
          method: 'GET',
          url: '/rdf',
          headers: { 'accept-encoding': encoding },
        })
        strictEqual(response.statusCode, 200)
        strictEqual(response.headers['content-type'], contentType)
        strictEqual(response.headers['content-encoding'], encoding)
        strictEqual((await promisify(decompress)(response.rawPayload)).toString(), body.repeat(3))
      } finally {
        await server.close()
      }
    })
  }
}
