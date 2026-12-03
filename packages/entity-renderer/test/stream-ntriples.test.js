import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { Readable } from 'node:stream'
import { describe, test } from 'node:test'
import rdf from '@lindas/env'
import { parsers } from '@rdfjs/formats-common'
import { streamNTriples } from '../lib/streamNTriples.js'

const first = '<https://example.org/set> <https://cube.link/observation> <https://example.org/member> .\n'
const last = '<https://example.org/member> <http://schema.org/name> "Zürich 😀"@de .\n'
const parse = source => parsers.import('application/n-triples', source)

describe('streamNTriples', () => {
  test('a stalled consumer does not pull the entire large input into memory', async () => {
    let produced = 0
    const total = 100000
    const source = Readable.from((function * () {
      for (let i = 0; i < total; i++) {
        produced++
        yield `<https://example.org/set> <https://example.org/member> <https://example.org/${i}> .\n`
      }
    })(), { objectMode: false, highWaterMark: 1024 })
    const output = streamNTriples(source, parse(source))
    await once(output, 'readable')
    await setImmediate()
    assert.ok(produced > 0 && produced < total)
    const closed = once(output, 'close')
    output.destroy()
    await closed
    assert.ok(source.destroyed)
  })

  test('N-Triples starts before the source finishes and retains the complete RDF', async () => {
    let release
    const gate = new Promise(resolve => { release = resolve })
    let ended = false
    const source = Readable.from((async function * () {
      yield first
      await gate
      yield last
      ended = true
    })())
    const output = streamNTriples(source, parse(source))
    const iterator = output[Symbol.asyncIterator]()
    const beginning = await iterator.next()
    assert.equal(ended, false)
    let text = beginning.value.toString()
    release()
    for (let next = await iterator.next(); !next.done; next = await iterator.next()) text += next.value.toString()
    const actual = await rdf.dataset().import(parse(Readable.from([text])))
    const expected = await rdf.dataset().import(parse(Readable.from([first, last])))
    assert.ok(actual.equals(expected))
    assert.ok(source.destroyed)
  })

  test('named-graph input is serialized as triples rather than mislabeled N-Quads', async () => {
    const graph = rdf.namedNode('https://example.org/graph')
    const expected = await rdf.dataset().import(parse(Readable.from([first, last])))
    const source = Readable.from(['unused'])
    const quads = Readable.from([...expected].map(quad => rdf.quad(quad.subject, quad.predicate, quad.object, graph)))
    let text = ''
    for await (const chunk of streamNTriples(source, quads)) text += chunk
    const actual = await rdf.dataset().import(parse(Readable.from([text])))
    assert.ok(actual.equals(expected))
    assert.ok([...actual].every(quad => quad.graph.termType === 'DefaultGraph'))
    assert.equal(text.includes(graph.value), false)
    assert.ok(source.destroyed)
  })

  test('cancellation interrupts a pending body and removes the signal listener', async () => {
    const controller = new AbortController()
    const source = new Readable({ read() {} })
    source.push(first)
    const quads = parse(source)
    const quadsClosed = new Promise(resolve => quads.once('close', resolve))
    const output = streamNTriples(source, quads, controller.signal)
    const iterator = output[Symbol.asyncIterator]()
    await iterator.next()
    const next = iterator.next()
    const rejected = assert.rejects(next, { name: 'AbortError' })
    controller.abort()
    await rejected
    assert.ok(source.destroyed)
    await quadsClosed
  })

  test('an upstream failure does not complete a successful partial download', async () => {
    const source = new Readable({ read() {} })
    source.push(first)
    const output = streamNTriples(source, parse(source))
    const iterator = output[Symbol.asyncIterator]()
    await iterator.next()
    const next = iterator.next()
    const rejected = assert.rejects(next, /upstream failed/)
    source.destroy(new Error('upstream failed'))
    await rejected
  })

  test('closing the output tears down a source that has not finished', async () => {
    const source = new Readable({ read() {} })
    source.push(first)
    const quads = parse(source)
    const quadsClosed = new Promise(resolve => quads.once('close', resolve))
    const output = streamNTriples(source, quads)
    output.on('error', () => {})
    await once(output, 'readable')
    const closed = once(output, 'close')
    output.destroy()
    await closed
    assert.ok(source.destroyed)
    await quadsClosed
  })
})
