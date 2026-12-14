// @ts-check

import { strictEqual, deepStrictEqual, ok } from 'node:assert'
import { describe, it } from 'node:test'
import { Readable } from 'node:stream'
import rdf from '@lindas/env'
import { parsers } from '@rdfjs/formats-common'
import { Store } from 'oxigraph'
import { performOxigraphQuery } from '@lindas/trifid-handler-fetch/lib/query.js'

import factory from '../index.js'

const canonical = 'https://ld.admin.ch/canton/1'
const preview = 'https://test.ld.admin.ch/canton/1'
const foreign = 'https://culture.ld.admin.ch/resource/1'
const graph = 'https://ld.admin.ch/graph/demo'
const fixture = `
<${canonical}> <http://schema.org/name> "Zurich"@en .
<${canonical}> <https://ld.admin.ch/property/related> <https://ld.admin.ch/district/112> .
<${canonical}> <http://schema.org/about> <${foreign}> .
<${canonical}> <http://schema.org/description> "https://ld.admin.ch/literal-value" .
<${canonical}> <http://schema.org/identifier> "1"^^<https://ld.admin.ch/type/custom> .
<${canonical}> <http://schema.org/additionalProperty> _:detail .
_:detail <http://schema.org/name> "Detail" .
`

const parseDataset = async (text, mime = 'application/n-triples') => {
  return rdf.dataset().import(parsers.import(mime, Readable.from([text])))
}

const replacements = (text, options) => {
  for (const { find, replace } of options.rewriteResponse || []) {
    text = text.replaceAll(find, replace)
  }
  return text
}

const createHandler = async (overrides = {}, behavior = {}) => {
  const calls = []
  const errors = []
  const labels = new Store()
  labels.load(`GRAPH <https://example.test/labels> {
    ${behavior.labels || `<${foreign}> <http://schema.org/name> "Culture resource" .`}
  }`, { format: 'application/trig' })
  const query = async (sparql, options = {}) => {
    calls.push({ sparql, options })
    if (options.ask) return !behavior.missing && sparql.includes(`<${behavior.storedIri || canonical}>`)
    if (options.select) {
      if (sparql.includes('?location')) {
        return behavior.redirect
          ? [{ responseCode: { value: '302' }, location: { value: replacements(behavior.redirect, options) } }]
          : []
      }
      return [{ p: rdf.namedNode('http://schema.org/name'), o: rdf.literal('Zurich', 'en'), g: rdf.namedNode(replacements(graph, options)) }]
    }
    const text = sparql.includes('VALUES ?uri')
      ? (await performOxigraphQuery(labels, sparql)).response
      : behavior.fixture || fixture
    return { contentType: 'application/n-triples', response: Readable.from([replacements(text, options)]) }
  }
  const plugin = await factory({
    config: {
      rewrite: true,
      datasetBaseUrl: 'https://ld.admin.ch/',
      followRedirects: true,
      enrichWithNamedGraph: true,
      labelLoader: { timeout: 1000 },
      ...overrides,
    },
    logger: { debug () {}, info () {}, warn () {}, error (error) { errors.push(error) } },
    query,
    render: async (_request, _path, data) => JSON.stringify(data),
  })
  const handler = await plugin.routeHandler()
  const request = async (accept = 'application/n-triples', changes = {}) => {
    const result = { status: 200, body: '', contentType: '', location: '' }
    const reply = {
      type (value) { result.contentType = value; return this },
      send (value) { result.body = value; return this },
      status (value) { result.status = value; return this },
      redirect (value) { result.location = value; if (result.status === 200) result.status = 302; return this },
      callNotFound () { result.status = 404; return this },
    }
    await handler({
      cookies: {},
      headers: { accept },
      hostname: 'test.ld.admin.ch',
      port: '',
      protocol: 'https',
      query: {},
      session: new Map(),
      url: '/canton/1',
      ...changes,
    }, reply)
    if (result.body && typeof result.body !== 'string' && Symbol.asyncIterator in result.body) {
      let text = ''
      for await (const chunk of result.body) text += chunk
      result.body = text
    }
    deepStrictEqual(errors, [])
    return result
  }
  return { request, calls }
}

describe('rewriteResults', () => {
  for (const { name, config, storedPrefix, displayedPrefix, requestOptions = {} } of [
    { name: 'TEST-prefixed responses', config: {}, storedPrefix: 'https://ld.admin.ch/', displayedPrefix: 'https://test.ld.admin.ch/' },
    { name: 'canonical responses', config: { rewriteResults: false }, storedPrefix: 'https://ld.admin.ch/', displayedPrefix: 'https://ld.admin.ch/' },
    { name: 'exact stored TEST identifiers', config: { rewrite: false }, storedPrefix: 'https://test.ld.admin.ch/', displayedPrefix: 'https://test.ld.admin.ch/' },
    { name: 'custom base paths and ports', config: { datasetBaseUrl: 'https://canonical.example/dataset/' }, storedPrefix: 'https://canonical.example/dataset/', displayedPrefix: 'https://preview.example:8443/', requestOptions: { hostname: 'preview.example', port: '8443' } },
  ]) {
    it(`loads same-namespace and unrelated labels with ${name}`, async () => {
      const schemaClass = 'https://schema.ld.admin.ch/LindasDataset'
      const unrelated = [
        [schemaClass, 'LINDAS Dataset'],
        ['https://test.ld.admin.ch.evil.invalid/resource', 'Other host'],
        ['https://other.example/https://test.ld.admin.ch/embedded', 'Embedded URL'],
        ['urn:example:external', 'URN label'],
      ]
      const subject = `${storedPrefix}canton/1`
      const member = `${storedPrefix}district/112#detail`
      const description = `
        <${subject}> <http://schema.org/name> "Zurich"@en .
        <${subject}> <http://schema.org/about> <${member}> ${unrelated.map(([iri]) => `, <${iri}>`).join('')} .
      `
      const { request, calls } = await createHandler(config, {
        storedIri: subject,
        fixture: description,
        labels: [[member, 'District label'], ...unrelated].map(([iri, label]) =>
          `<${iri}> <http://www.w3.org/2000/01/rdf-schema#label> "${label}" .`).join('\n'),
      })
      const response = await request('text/html', requestOptions)
      strictEqual(response.status, 200)
      const page = JSON.parse(response.body)
      strictEqual(page.entityUrl, `${displayedPrefix}canton/1`)
      for (const [iri, label] of [[`${displayedPrefix}district/112#detail`, 'District label'], ...unrelated]) {
        ok(page.dataset.includes(label), `Missing label: ${label}`)
        ok(page.dataset.includes(`href="${iri}"`), `Changed link: ${iri}`)
      }
      const queries = calls.filter(call => call.sparql.includes('VALUES ?uri'))
      strictEqual(queries.length, 1)
      ok(queries[0].sparql.includes(`<${member}>`))
      for (const [iri] of unrelated) ok(queries[0].sparql.includes(`<${iri}>`), `Changed lookup: ${iri}`)
      strictEqual(queries[0].sparql.includes('<https://ld.admin.ch/LindasDataset>'), false)
    })
  }

  it('preserves legacy response rewriting by default', async () => {
    const { request } = await createHandler()
    const response = await request()
    strictEqual(response.status, 200)
    ok(response.body.includes(`<${preview}>`))
    ok(response.body.includes('<https://test.ld.admin.ch/property/related>'))
  })

  for (const mime of ['application/n-triples', 'text/turtle', 'application/ld+json', 'application/rdf+xml']) {
    it(`retains exact RDF terms and preview lookup for ${mime}`, async () => {
      const { request, calls } = await createHandler({ rewriteResults: false })
      const response = await request(mime)
      strictEqual(response.status, 200)
      const actual = await parseDataset(response.body, mime)
      const expected = await parseDataset(fixture)
      strictEqual(actual.size, expected.size)
      // Compare named-node and literal terms; blank-node identifiers are serializer-local.
      for (const quad of expected) {
        if (quad.subject.termType !== 'BlankNode' && quad.object.termType !== 'BlankNode') ok(actual.has(quad))
      }
      ok([...actual].some(quad => quad.subject.termType === 'BlankNode' && quad.object.value === 'Detail'))
      ok(calls[0].sparql.includes(`<${canonical}>`))
      ok(calls.every(call => !call.options.rewriteResponse?.length))
      strictEqual(response.body.includes('https://test.ld.admin.ch/'), false)
    })
  }

  it('accepts false from an environment variable', async () => {
    const { request } = await createHandler({ rewriteResults: 'false' })
    const response = await request()
    ok(response.body.includes(`<${canonical}>`))
    strictEqual(response.body.includes(preview), false)
  })

  it('renders the canonical HTML root, JSON-LD, labels, and graph metadata', async () => {
    const { request, calls } = await createHandler({ rewriteResults: false })
    const response = await request('text/html')
    strictEqual(response.status, 200)
    const page = JSON.parse(response.body)
    strictEqual(page.entityUrl, canonical)
    strictEqual(page.entityLabel, 'Zurich')
    ok(page.dataset.includes('Culture resource'))
    ok(page.dataset.includes(`href="${foreign}"`))
    ok(page.jsonld.includes(canonical))
    ok(JSON.stringify(page.metadata).includes(graph))
    strictEqual(response.body.includes('https://test.ld.admin.ch/'), false)
    const labels = calls.filter(call => call.sparql.includes('VALUES ?uri'))
    ok(labels.some(call => call.sparql.includes(`<${foreign}>`)))
    ok(labels.every(call => !call.sparql.includes('<https://ld.admin.ch/resource/1>')))
  })

  it('preserves canonical redirect targets', async () => {
    const target = 'https://ld.admin.ch/canton/2'
    const { request } = await createHandler({ rewriteResults: false }, { redirect: target })
    const response = await request('text/html')
    strictEqual(response.status, 302)
    strictEqual(response.location, target)
  })

  it('retains TEST-prefixed redirect targets when response rewriting is enabled', async () => {
    const { request } = await createHandler({}, { redirect: 'https://ld.admin.ch/canton/2' })
    const response = await request('text/html')
    strictEqual(response.status, 302)
    strictEqual(response.location, 'https://test.ld.admin.ch/canton/2')
  })

  it('retains explicit and request-origin additional response rewrites', async () => {
    for (const replace of ['https://preview.example/', undefined]) {
      const { request } = await createHandler({ additionalRewrites: [{ find: 'https://culture.ld.admin.ch/', replace }] })
      const response = await request()
      strictEqual(response.status, 200)
      ok(response.body.includes(`<${preview}>`))
      ok(response.body.includes(`<${replace || 'https://test.ld.admin.ch/'}resource/1>`))
      strictEqual(response.body.includes(`<${foreign}>`), false)
    }
  })

  it('finds schema:URL redirects on the canonical HTML root', async () => {
    const { request } = await createHandler({ rewriteResults: false, enableSchemaUrlRedirect: true }, {
      fixture: fixture + `<${canonical}> <http://schema.org/URL> "https://ld.admin.ch/canton/2"^^<http://www.w3.org/2001/XMLSchema#anyURI> .`,
    })
    const response = await request('text/html')
    strictEqual(response.status, 302)
    strictEqual(response.location, 'https://ld.admin.ch/canton/2')
  })

  it('does not apply additional response replacements when disabled', async () => {
    const { request } = await createHandler({ rewriteResults: false, additionalRewrites: [{ find: 'https://culture.ld.admin.ch/', replace: 'https://invented.example/' }] })
    const response = await request()
    ok(response.body.includes(`<${foreign}>`))
    strictEqual(response.body.includes('invented.example'), false)
  })

  it('keeps exact-host lookup when rewriting is disabled', async () => {
    const { request, calls } = await createHandler({ rewrite: false, rewriteResults: false })
    const response = await request()
    strictEqual(response.status, 404)
    strictEqual(calls.length, 1)
    ok(calls[0].sparql.includes(`<${preview}>`))
  })

  it('can switch to stored TEST identifiers without changing the handler', async () => {
    const { request, calls } = await createHandler({ rewrite: false, rewriteResults: false }, {
      storedIri: preview,
      fixture: fixture.replaceAll('https://ld.admin.ch/', 'https://test.ld.admin.ch/'),
    })
    const response = await request()
    strictEqual(response.status, 200)
    ok(response.body.includes(`<${preview}>`))
    ok(calls[0].sparql.includes(`<${preview}>`))
    ok(calls.every(call => !call.options.rewriteResponse?.length))
  })

  it('does not fall back to the core namespace on an energy-only host', async () => {
    const { request, calls } = await createHandler({ rewriteResults: false, datasetBaseUrl: 'https://energy.ld.admin.ch/' })
    const response = await request('application/n-triples', { hostname: 'test.energy.ld.admin.ch' })
    strictEqual(response.status, 404)
    strictEqual(calls.length, 1)
    ok(calls[0].sparql.includes('<https://energy.ld.admin.ch/canton/1>'))
  })

  it('returns 404 for a missing resource without requesting a description', async () => {
    const { request, calls } = await createHandler({ rewriteResults: false }, { missing: true })
    const response = await request()
    strictEqual(response.status, 404)
    strictEqual(calls.length, 1)
  })
})
