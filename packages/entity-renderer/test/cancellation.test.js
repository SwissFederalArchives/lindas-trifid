import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import rdf from '@lindas/env'
import { LabelLoader } from '../renderer/labels/labelLoader.js'
const pointer = () => rdf.clownface({ dataset: rdf.dataset(Array.from({ length: 300 }, (_, i) => rdf.quad(rdf.namedNode('http://example.org/root'), rdf.namedNode('http://example.org/p'), rdf.namedNode(`http://example.org/${i}`)))) })
const empty = () => ({ contentType: 'application/n-triples', response: Readable.from([]) })

test('a timed-out batch aborts active siblings and never starts later batches', async () => {
  let calls = 0
  let active = 0
  let maximum = 0
  const query = async (_text, { signal }) => {
    calls++
    active++
    maximum = Math.max(maximum, active)
    try { await delay(100, undefined, { signal }); return empty() } finally { active-- }
  }
  const loader = new LabelLoader({ query, replaceIri: x => x, concurrency: 2, chunkSize: 30, timeout: 10 })
  await assert.rejects(loader.tryFetchAll(pointer()), { name: 'TimeoutError' })
  assert.equal(calls, 2)
  assert.equal(maximum, 2)
  assert.equal(active, 0)
  await delay(30)
  assert.equal(calls, 2)
})

test('a parent cancellation stops active and pending label work', async () => {
  const controller = new AbortController()
  let active = 0
  let calls = 0
  const loader = new LabelLoader({
    signal: controller.signal,
    replaceIri: x => x,
    concurrency: 2,
    query: async (_text, { signal }) => {
      calls++; active++
      try { await delay(100, undefined, { signal }); return empty() } finally { active-- }
    }
  })
  const work = loader.tryFetchAll(pointer())
  controller.abort()
  await assert.rejects(work, { name: 'AbortError' })
  assert.equal(calls, 2)
  assert.equal(active, 0)
})

test('healthy batches are all fetched with the existing per-request limit', async () => {
  let active = 0
  let maximum = 0
  const loader = new LabelLoader({
    replaceIri: x => x,
    concurrency: 2,
    query: async () => { active++; maximum = Math.max(maximum, active); await delay(1); active--; return empty() }
  })
  const chunks = await loader.tryFetchAll(pointer())
  assert.equal(chunks.length, 11)
  assert.equal(maximum, 2)
})
