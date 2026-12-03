import { Readable } from 'node:stream'
import rdf from '@lindas/env'
import toNTriples from '@rdfjs/to-ntriples'

/**
 * Serialize without an indexed dataset or a complete output string. Own both
 * input streams until completion/disconnect so an abandoned download stops work.
 */
export const streamNTriples = (source, quads, signal) => {
  const abort = () => {
    source.destroy(signal.reason)
    quads.destroy(signal.reason)
  }
  signal?.addEventListener('abort', abort, { once: true })
  const dispose = () => {
    signal?.removeEventListener('abort', abort)
    source.destroy()
    quads.destroy()
  }
  const output = Readable.from((async function * () {
    try {
      signal?.throwIfAborted()
      for await (const quad of quads) {
        signal?.throwIfAborted()
        // DESCRIBE endpoints may return named graphs. N-Triples represents their
        // triples without graph names, even when the input is N-Quads or TriG.
        yield `${toNTriples(rdf.quad(quad.subject, quad.predicate, quad.object))}\n`
      }
    } finally {
      dispose()
    }
  })(), { objectMode: false })
  output.once('close', dispose)
  return output
}
