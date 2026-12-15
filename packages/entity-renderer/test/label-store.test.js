import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { Readable } from 'node:stream'
import rdf from '@lindas/env'
import { getLabel } from '@lindas/rdf-entity-webcomponent/src/builder/labels.js'
import { DEFAULT_LABEL_PROPERTIES } from '@lindas/rdf-entity-webcomponent/src/builder/entityBuilder.js'
import { LabelStore } from '../renderer/labels/labelStore.js'
import { LabelLoader } from '../renderer/labels/labelLoader.js'

describe('LabelStore', () => {
  test('discovery deduplicates named terms without copying the dataset', () => {
    const root = rdf.namedNode('https://example.org/root')
    const predicate = rdf.namedNode('https://example.org/hasMember')
    const member = rdf.namedNode('https://example.org/member')
    const dataset = rdf.dataset([
      rdf.quad(root, predicate, member), rdf.quad(root, rdf.ns.schema.name, rdf.literal('root')),
      rdf.quad(root, predicate, rdf.literal('large literal '.repeat(1000))),
    ])
    dataset.map = () => { throw new Error('Unexpected indexed dataset copy') }
    const loader = new LabelLoader({})
    assert.deepEqual([...loader.getTermsWithoutLabel(rdf.clownface({ dataset }))].map(term => term.value), [predicate.value, member.value, rdf.ns.schema.name.value])
  })

  test('healthy batches populate the snapshot via POST without retaining batch datasets', async () => {
    const root = rdf.namedNode('https://example.org/root')
    const pointer = rdf.clownface({ dataset: rdf.dataset([rdf.quad(root, rdf.ns.schema.hasPart, rdf.namedNode('https://example.org/member'))]) })
    const target = new LabelStore({ highlightLanguage: 'en' })
    const calls = []
    const loader = new LabelLoader({
      headers: { cookie: 'endpointName=test' },
      replaceIri: value => value,
      chunkSize: 1,
      query: async (sparql, options) => {
        calls.push(options)
        const iri = sparql.match(/VALUES \?uri \{\s*<([^>]+)>/)[1]
        return { contentType: 'application/n-triples', response: Readable.from([`<${iri}> <http://schema.org/name> "label"@en .\n`]) }
      },
    })
    assert.deepEqual(await loader.tryFetchAll(pointer, target), [])
    assert.equal(target.node(root).out(rdf.ns.schema.name).terms[0].value, 'label')
    assert.ok(calls.every(call => call.operation === 'postUrlencoded' && call.signal instanceof AbortSignal && call.headers.cookie === 'endpointName=test'))
  })

  test('a stalled label body cancels sibling batches without committing partial labels', async () => {
    const root = rdf.namedNode('https://example.org/root')
    const pointer = rdf.clownface({ dataset: rdf.dataset([rdf.quad(root, rdf.ns.schema.hasPart, rdf.namedNode('https://example.org/member'))]) })
    const target = new LabelStore({ highlightLanguage: 'en' })
    const bodies = []
    const loader = new LabelLoader({
      replaceIri: value => value,
      chunkSize: 1,
      concurrency: 2,
      timeout: 15,
      query: async (_sparql, { signal }) => {
        const body = new Readable({ read() {} })
        bodies.push(body)
        signal.addEventListener('abort', () => body.destroy(signal.reason), { once: true })
        body.push('<https://example.org/root> <http://schema.org/name> "partial"@en .\n')
        return { contentType: 'application/n-triples', response: body }
      },
    })
    await assert.rejects(loader.tryFetchAll(pointer, target), { name: 'TimeoutError' })
    assert.equal(bodies.length, 2)
    assert.ok(bodies.every(body => body.destroyed))
    assert.equal(target.subjects.size, 0)
  })

  test('lightweight external labels preserve the existing property/language selector', () => {
    const subject = rdf.namedNode('https://example.org/member')
    const quads = []
    for (const property of DEFAULT_LABEL_PROPERTIES) {
      for (const language of ['de', 'en-GB', 'en', '', 'fr']) {
        quads.push(rdf.quad(subject, property, rdf.literal(`${property.value} ${language}`, language)))
      }
      quads.push(rdf.quad(subject, property, rdf.literal('42', rdf.ns.xsd.integer)))
      quads.push(rdf.quad(subject, property, rdf.namedNode('https://example.org/not-a-literal')))
    }
    // Duplicate graph statements must not alter label choice.
    quads.push(rdf.quad(subject, DEFAULT_LABEL_PROPERTIES[0], quads[0].object, rdf.namedNode('https://example.org/graph')))
    const original = rdf.clownface({ dataset: rdf.dataset(quads) })
    const local = rdf.dataset()
    for (const highlightLanguage of ['en', 'en-gb', 'de', 'fr', 'it', '*', undefined]) {
      for (const preferredLanguages of [['fr', 'en'], [], undefined]) {
        for (const labelProperties of [DEFAULT_LABEL_PROPERTIES, [...DEFAULT_LABEL_PROPERTIES].reverse()]) {
          const options = { highlightLanguage, preferredLanguages, labelProperties }
          const labels = new LabelStore(options)
          labels.addAll(quads)
          for (const term of [subject, rdf.namedNode('https://example.org/missing'), rdf.literal('literal', 'it')]) {
            const cf = rdf.clownface({ dataset: local, term })
            assert.deepEqual(getLabel(cf, { ...options, externalLabels: labels }), getLabel(cf, { ...options, externalLabels: original }))
          }
        }
      }
    }
  })

  test('filtered snapshots match full local labels across fallback orders and batch boundaries', () => {
    const subject = rdf.namedNode('https://example.org/member')
    const property = rdf.ns.schema.name
    for (const [preferredLanguages, languages, expectedLanguage] of [
      [['de', 'fr', 'en'], ['en', 'fr'], 'fr'],
      [['de-CH', 'en'], ['en', 'de'], 'de'],
      [['de', 'fr'], ['it', 'en'], 'en'],
      [['de', 'fr'], ['', 'fr'], 'fr'],
      [['de'], ['de-CH', 'de']],
    ]) {
      for (const order of [languages, [...languages].reverse()]) {
        const quads = order.map(language => rdf.quad(subject, property, rdf.literal(`Name ${language}`, language)))
        const options = { filterLanguages: true, preferredLanguages, highlightLanguage: 'it', labelProperties: [property] }
        const cf = rdf.clownface({ dataset: rdf.dataset(quads), term: subject })
        const expected = getLabel(cf, options)
        if (expectedLanguage) assert.equal(expected.language, expectedLanguage)
        const labels = new LabelStore(options)
        for (const quad of quads) labels.addAll([quad])
        const empty = rdf.clownface({ dataset: rdf.dataset(), term: subject })
        assert.deepEqual(getLabel(empty, { ...options, externalLabels: labels }), expected)
        assert.equal(labels.subjects.get(subject).size, 1)
      }
    }
  })

  test('local labels retain priority and label stores do not cross requests', () => {
    const subject = rdf.namedNode('https://example.org/member')
    const predicate = rdf.ns.schema.name
    const first = new LabelStore()
    const second = new LabelStore()
    first.addAll([rdf.quad(subject, predicate, rdf.literal('first', 'en'))])
    second.addAll([rdf.quad(subject, predicate, rdf.literal('second', 'en'))])
    const options = { labelProperties: DEFAULT_LABEL_PROPERTIES, highlightLanguage: 'en' }
    const cf = rdf.clownface({ dataset: rdf.dataset(), term: subject })
    assert.equal(getLabel(cf, { ...options, externalLabels: first }).value, 'first')
    assert.equal(getLabel(cf, { ...options, externalLabels: second }).value, 'second')
    const local = rdf.clownface({ dataset: rdf.dataset([rdf.quad(subject, predicate, rdf.literal('local'))]), term: subject })
    assert.equal(getLabel(local, { ...options, externalLabels: first }).value, 'local')
  })
})
