import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { describe, test } from 'node:test'
import { parsers } from '@rdfjs/formats-common'
import rdf from '@lindas/env'
import * as sharedRenderer from '@lindas/rdf-entity-webcomponent'
import { createEntityRenderer } from '../renderer/entity.js'
import factory from '../index.js'

const root = rdf.namedNode('https://example.org/root')
const xsd = 'http://www.w3.org/2001/XMLSchema#'
const identifier = rdf.namedNode('https://example.org/identifier')
const dataset = () => rdf.dataset([
  rdf.quad(root, rdf.namedNode('https://example.org/date'), rdf.literal('2024-02-29', rdf.namedNode(xsd + 'date'))),
  rdf.quad(root, rdf.namedNode('https://example.org/value'), rdf.literal('1234.5600', rdf.namedNode(xsd + 'decimal'))),
  rdf.quad(root, identifier, rdf.literal('001234', rdf.namedNode(xsd + 'integer'))),
])
const request = (language, query = {}) => ({ query, session: new Map([['currentLanguage', language]]) })
const entityContext = data => ({ dataset: data, entityRoot: root.value, rewriteResponse: [], replaceIri: value => value })

describe('Literal formatting host integration', () => {
  test('passes the existing selected language, including lang override, to the shared renderer', async () => {
    for (const [language, query, expected] of [['fr', {}, 'fr'], ['de-CH', {}, 'de-CH'], ['en', { lang: 'it' }, 'it'], ['fr', { highlightLanguage: 'de' }, 'fr']]) {
      const observed = []
      const renderer = createEntityRenderer({
        options: {
          renderAs: (pointer, options) => {
            if (pointer.term.termType === 'Literal') observed.push({ locale: options.locale, highlight: options.highlightLanguage })
          },
        },
      })
      const result = await renderer(request(language, query), entityContext(dataset()))
      assert.ok(result.entityHtml)
      assert.ok(observed.length)
      assert.ok(observed.every(value => value.locale === expected))
      assert.ok(observed.every(value => value.highlight === (query.highlightLanguage || expected)))
    }
  })

  test('validates formatting configuration and refuses unsupported older shared-library releases', async () => {
    const options = { literalFormatting: { properties: { [identifier.value]: { renderer: 'identifier' } } } }
    if (typeof sharedRenderer.validateLiteralFormatting !== 'function') {
      assert.throws(() => createEntityRenderer({ options }), /requires a release of @lindas\/rdf-entity-webcomponent/)
      // Old packages keep working while formatting is disabled; no silent activation.
      const old = createEntityRenderer({ options: { literalFormatting: false } })
      assert.ok((await old(request('fr'), entityContext(dataset()))).entityHtml)
      return
    }
    const data = dataset()
    const original = [...data]
    const renderer = createEntityRenderer({ options })
    const result = await renderer(request('fr'), entityContext(data))
    assert.ok(result.entityHtml.includes('29 février 2024'))
    assert.ok(result.entityHtml.includes(new Intl.NumberFormat('fr', { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format('1234.5600')))
    assert.ok(result.entityHtml.includes('<code class="literal-identifier" title="001234">'))
    assert.deepEqual([...data], original)
    assert.throws(() => createEntityRenderer({ options: { literalFormatting: { datatypes: { [xsd + 'date']: { renderer: 'arbitrary-code' } } } } }), /Unknown literal renderer/)
  })

  test('formatting leaves complete RDF exports and their query counts unchanged', async () => {
    const config = { rewrite: false, datasetBaseUrl: '', literalFormatting: {} }
    if (typeof sharedRenderer.validateLiteralFormatting !== 'function') {
      await assert.rejects(factory({ config, logger: { debug() {} } }), /requires a release/)
      return
    }
    const original = `
<https://example.org/root> <https://example.org/date> "2024-02-29"^^<${xsd}date> .
<https://example.org/root> <https://example.org/value> "1234.5600"^^<${xsd}decimal> .
<https://example.org/root> <https://example.org/identifier> "001234"^^<${xsd}integer> .
`
    for (const accept of ['application/n-triples', 'text/turtle', 'application/ld+json', 'application/rdf+xml']) {
      const results = []
      for (const enabled of [false, true]) {
        const calls = []
        const plugin = await factory({
          config: { ...config, literalFormatting: enabled ? {} : false },
          logger: { debug() {}, error(error) { throw error } },
          query: async (sparql, options) => {
            calls.push(sparql)
            if (options.ask) return true
            assert.ok(sparql.startsWith('DESCRIBE'))
            return { contentType: 'application/n-triples', response: Readable.from([original]) }
          },
        })
        let output
        const reply = { type() { return this }, send(body) { output = body; return this } }
        await (await plugin.routeHandler())({ ...request('fr'), url: '/root', hostname: 'example.org', protocol: 'https', cookies: {}, headers: { accept } }, reply)
        let body = ''
        if (typeof output === 'string') body = output
        else for await (const chunk of output) body += chunk
        results.push(await rdf.dataset().import(parsers.import(accept, Readable.from([body]))))
        assert.equal(calls.length, 2)
      }
      // Some existing serializers canonicalise numeric lexical forms. Compare
      // the same representation with formatting off/on, not different formats.
      assert.ok(results[0].equals(results[1]), accept)
      if (accept === 'application/n-triples') assert.ok(results[1].equals(dataset()))
    }
  })
})
