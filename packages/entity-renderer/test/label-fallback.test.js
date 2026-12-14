import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { describe, test } from 'node:test'
import { Store } from 'oxigraph'
import { parsers } from '@rdfjs/formats-common'
import rdf from '@lindas/env'
import { performOxigraphQuery } from '@lindas/trifid-handler-fetch/lib/query.js'
import { getLabel } from '@lindas/rdf-entity-webcomponent/src/builder/labels.js'
import { DEFAULT_LABEL_PROPERTIES } from '@lindas/rdf-entity-webcomponent/src/builder/entityBuilder.js'
import { createEntityRenderer } from '../renderer/entity.js'
import { LabelLoader, normalizeLabelProperties } from '../renderer/labels/labelLoader.js'
import { LabelStore } from '../renderer/labels/labelStore.js'

const root = rdf.namedNode('https://example.test/resource')
const member = rdf.namedNode('https://example.test/rdfs-only-person')
const relation = rdf.namedNode('https://example.test/related')
const rdfs = rdf.ns.rdfs.label
const schema = rdf.ns.schema.name
const description = () => rdf.dataset([
  rdf.quad(root, schema, rdf.literal('Resource', 'en')),
  rdf.quad(root, relation, member),
])
describe('External label fallback', () => {
  test('uses the existing default priority list, supports configured IRI strings and validates configuration once', () => {
    const iris = terms => terms.map(term => {
      assert.equal(term.termType, 'NamedNode')
      return term.value
    })
    // RDF/JS terms from the component and the query client may use different
    // constructors. The ordered NamedNode identities are the public contract.
    assert.deepEqual(iris(normalizeLabelProperties()), iris(DEFAULT_LABEL_PROPERTIES))
    assert.deepEqual(iris(normalizeLabelProperties([schema.value, rdfs, schema.value])), iris([schema, rdfs]))
    assert.deepEqual(normalizeLabelProperties([]), [])
    for (const invalid of [null, true, 'rdfs:label', [rdf.blankNode()], [rdf.literal('label')], ['relative'], ['https://example.test/> } SERVICE <https://bad.test> {'], ['https://example.test/\nlabel']]) {
      assert.throws(() => createEntityRenderer({ options: { labelProperties: invalid } }), /labelProperties|absolute RDF IRIs/)
    }
  })

  test('does not request another label when a usable local fallback is already present', () => {
    const dataset = description()
    dataset.add(rdf.quad(member, rdfs, rdf.literal('Already named', 'fr')))
    const loader = new LabelLoader({ labelProperties: [schema, rdfs] })
    assert.equal(loader.getTermsWithoutLabel(rdf.clownface({ dataset })).has(member), false)
    // Non-string values are not accepted as display labels by getLabel.
    const invalid = description()
    invalid.add(rdf.quad(member, rdfs, rdf.namedNode('https://example.test/not-a-label')))
    invalid.add(rdf.quad(member, schema, rdf.literal('42', rdf.ns.xsd.integer)))
    assert.equal(loader.getTermsWithoutLabel(rdf.clownface({ dataset: invalid })).has(member), true)
  })

  test('respects disabled properties and namespace restrictions', async () => {
    const pointer = rdf.clownface({ dataset: description() })
    const disabled = new LabelLoader({ labelProperties: [], query() { throw new Error('No lookup expected') } })
    assert.deepEqual(await disabled.tryFetchAll(pointer, new LabelStore()), [])
    const restricted = new LabelLoader({ labelNamespaces: ['https://other.test/'] })
    assert.equal(restricted.getTermsWithoutLabel(pointer).size, 0)
  })

  test('fetches all selected properties in one bounded batch, preserving predicates, languages and request options', async () => {
    const calls = []
    const target = new LabelStore({ highlightLanguage: 'de' })
    const signal = new AbortController().signal
    const loader = new LabelLoader({
      labelProperties: [schema, rdfs],
      replaceIri: value => value,
      headers: { cookie: 'endpointName=test' },
      signal,
      query: async (sparql, options) => {
        calls.push({ sparql, options })
        return { contentType: 'application/n-triples', response: Readable.from([`<${member.value}> <${rdfs.value}> "Fallback name"@en .\n<${member.value}> <${rdfs.value}> "Ersatzname"@de .\n`]) }
      },
    })
    await loader.tryFetchAll(rdf.clownface({ dataset: description() }), target)
    assert.equal(calls.length, 1)
    const [{ sparql, options }] = calls
    assert.ok(sparql.includes('CONSTRUCT {\n  ?uri ?labelProperty ?label'))
    assert.ok(sparql.includes(`VALUES ?labelProperty { <${schema.value}> <${rdfs.value}> }`))
    assert.ok(sparql.includes('FILTER(DATATYPE(?label) IN'))
    assert.equal(options.operation, 'postUrlencoded')
    assert.equal(options.headers.cookie, 'endpointName=test')
    assert.ok(options.signal instanceof AbortSignal)
    const actual = getLabel(rdf.clownface({ dataset: rdf.dataset(), term: member }), { labelProperties: [schema, rdfs], preferredLanguages: ['de'], highlightLanguage: 'de', externalLabels: target })
    assert.equal(actual.value, 'Ersatzname')
    assert.ok(actual.property.equals(rdfs))
  })

  test('preserves schema:name priority and configured custom priorities', () => {
    const store = new LabelStore({ highlightLanguage: 'en' })
    store.addAll([
      rdf.quad(member, rdfs, rdf.literal('Fallback')),
      rdf.quad(member, schema, rdf.literal('Preferred')),
    ])
    const pointer = rdf.clownface({ dataset: rdf.dataset(), term: member })
    assert.equal(getLabel(pointer, { labelProperties: [schema, rdfs], externalLabels: store }).value, 'Preferred')
    assert.equal(getLabel(pointer, { labelProperties: [rdfs, schema], externalLabels: store }).value, 'Fallback')
  })

  test('renders fallback labels in all supported interface languages without altering the description or link targets', async () => {
    const names = { en: 'Fallback name', de: 'Ersatzname', fr: 'Nom de remplacement', it: 'Nome alternativo' }
    for (const [language, expected] of Object.entries(names)) {
      const dataset = description()
      const original = [...dataset]
      const calls = []
      const render = createEntityRenderer({
        options: { labelProperties: [schema.value, rdfs.value], labelLoader: {} },
        query: async (sparql, options) => {
          calls.push({ sparql, options })
          const text = Object.entries(names).map(([lang, value]) => `<${member.value}> <${rdfs.value}> "${value}"@${lang} .`).join('\n')
          return { contentType: 'application/n-triples', response: Readable.from([text]) }
        },
      })
      const result = await render({ query: {}, session: new Map([['currentLanguage', language]]) }, { dataset, entityRoot: root.value, replaceIri: value => value })
      assert.equal(calls.length, 1)
      assert.ok(result.entityHtml.includes(expected))
      assert.ok(result.entityHtml.includes(`href="${member.value}"`))
      assert.equal(result.entityLabel, 'Resource')
      assert.deepEqual([...dataset], original)
    }
  })

  test('invalid lookup IRIs cannot add SPARQL clauses', async () => {
    const loader = new LabelLoader({ replaceIri: () => 'https://example.test/> } SERVICE <https://bad.test> {', query() { throw new Error('Unsafe query must not be sent') } })
    await assert.rejects(loader.fetchLabels([member]), /absolute RDF IRIs/)
  })

  test('the generated query executes with named graphs, selected subjects/properties and usable literal labels', async () => {
    const mixed = rdf.namedNode('https://example.test/mixed-labels')
    const untagged = rdf.namedNode('https://example.test/untagged-label')
    const defaultOnly = rdf.namedNode('https://example.test/default-only')
    const unrequested = rdf.namedNode('https://example.test/not-requested')
    const custom = rdf.namedNode('https://example.test/custom-label')
    const dataset = description()
    for (const term of [mixed, untagged, defaultOnly]) dataset.add(rdf.quad(root, relation, term))
    const backend = new Store()
    backend.load(`
      <${defaultOnly.value}> <${rdfs.value}> "Default graph only" .
      GRAPH <https://example.test/labels> {
        <${member.value}> <${rdfs.value}> "Ersatzname"@de, "Nom français"@fr .
        <${member.value}> <${custom.value}> "Unconfigured predicate"@fr .
        <${mixed.value}> <${schema.value}> "Preferred schema name"@en ;
          <${rdfs.value}> "Lower priority French name"@fr .
        <${untagged.value}> <${rdfs.value}> "Untagged name", 42, <https://example.test/not-a-literal> .
        <${unrequested.value}> <${rdfs.value}> "Not requested"@fr .
      }
    `, { format: 'application/trig' })
    let queries = 0
    const target = new LabelStore({ highlightLanguage: 'fr' })
    const loader = new LabelLoader({
      labelProperties: [schema, rdfs],
      replaceIri: value => value,
      query: async sparql => {
        queries++
        const result = await performOxigraphQuery(backend, sparql)
        const returned = await rdf.dataset().import(parsers.import(result.contentType, Readable.from([result.response])))
        assert.equal(returned.size, 5)
        assert.ok([...returned].every(({ object }) => object.termType === 'Literal' &&
          [rdf.ns.xsd.string.value, rdf.ns.rdf.langString.value].includes(object.datatype.value)))
        return { contentType: result.contentType, response: Readable.from([result.response]) }
      },
    })
    await loader.tryFetchAll(rdf.clownface({ dataset }), target)
    const selected = term => getLabel(rdf.clownface({ dataset: rdf.dataset(), term }), {
      labelProperties: [schema, rdfs], preferredLanguages: ['fr'], highlightLanguage: 'fr', externalLabels: target,
    })
    assert.equal(queries, 1)
    assert.equal(selected(member).value, 'Nom français')
    assert.equal(selected(member).language, 'fr')
    assert.equal(selected(mixed).value, 'Preferred schema name')
    assert.equal(selected(mixed).language, 'en')
    assert.equal(selected(untagged).value, 'Untagged name')
    assert.equal(selected(untagged).language, undefined)
    assert.equal(selected(defaultOnly).fallbackLabel, true)
    assert.equal(target.node(unrequested).out(rdfs).terms.length, 0)
    assert.equal(target.node(member).out(custom).terms.length, 0)
  })
})
