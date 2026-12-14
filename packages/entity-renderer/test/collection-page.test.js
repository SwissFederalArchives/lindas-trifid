import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { describe, test } from 'node:test'
import { parseFragment, serialize } from 'parse5'
import rdf from '@lindas/env'
import { parsers } from '@rdfjs/formats-common'
import trifid from '@lindas/trifid-core'
import { loadCollectionPage, supportsCollectionPages, collectionPaginationConfig, collectionStatusQuery, readCollectionStatus } from '../lib/collectionPage.js'
import factory from '../index.js'
import { collectionNavigation } from '../renderer/collectionNavigation.js'

const root = 'https://energy.ld.admin.ch/elcom/electricityprice/observation/'
const memberProperty = rdf.namedNode('https://cube.link/observation')
const setType = rdf.namedNode('https://cube.link/ObservationSet')
const members = Array.from({ length: 8 }, (_, i) => `${root}${i}`)

const fixture = ({ isSet = true, unsupported = false, collectionType = setType } = {}) => {
  const calls = []
  const query = async (sparql, options = {}) => {
    calls.push({ sparql, options })
    if (sparql.includes('AS ?isCollection')) return [{ exists: rdf.literal('true', rdf.ns.xsd.boolean), isCollection: rdf.literal(String(isSet), rdf.ns.xsd.boolean) }]
    if (options.ask) return sparql.includes('!isIRI') ? unsupported : sparql.includes(`<${root}>`)
    if (sparql.includes('SELECT DISTINCT ?type')) return isSet ? [{ type: collectionType }] : []
    if (sparql.includes('SELECT ?member')) {
      let candidates = [...members]
      const filter = sparql.match(/FILTER\(STR\(\?member\) ([<>]) ("(?:\\.|[^"\\])*")\)/)
      if (filter) {
        const cursor = JSON.parse(filter[2])
        candidates = candidates.filter(member => filter[1] === '>' ? member > cursor : member < cursor)
      }
      candidates.sort()
      if (sparql.includes('DESC(?member)')) candidates.reverse()
      return candidates.slice(0, Number(sparql.match(/LIMIT (\d+)$/)[1])).map(value => ({ member: rdf.namedNode(value) }))
    }
    if (sparql.includes('SELECT DISTINCT ?p ?o')) {
      return [
        { p: rdf.ns.rdf.type, o: collectionType },
        { p: rdf.ns.schema.name, o: rdf.literal('Tariff observations', 'en') },
      ]
    }
    if (sparql.includes('VALUES ?uri')) return { contentType: 'application/n-triples', response: Readable.from([]) }
    throw new Error(`Unexpected or unbounded query: ${sparql}`)
  }
  return { calls, query }
}
const parameters = link => Object.fromEntries(new URLSearchParams(link.slice(1)))
const page = (query, params = {}, overrides = {}) => loadCollectionPage({
  query, iri: root, entityRoot: root, request: { query: params }, headers: { cookie: 'endpointName=test' }, pageSize: 3, type: setType.value, membershipPredicate: memberProperty.value, ...overrides,
})
const ids = result => [...result.dataset.match(rdf.namedNode(root), memberProperty)].map(quad => quad.object.value)
const withoutComments = node => {
  if (node.childNodes) node.childNodes = node.childNodes.filter(child => child.nodeName !== '#comment').map(withoutComments)
  return node
}
const markupWithoutComments = html => serialize(withoutComments(parseFragment(html)))
const textContent = node => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(textContent).join('')

describe('Collection navigation presentation', () => {
  const links = {
    first: '?lang=de',
    previous: '?lang=de&pageBefore=previous-cursor',
    next: '?lang=de&pageAfter=next-cursor',
    download: '?lang=de&format=nt',
  }
  for (const [name, previous, next] of [
    ['first', undefined, links.next],
    ['middle', links.previous, links.next],
    ['last', links.previous, undefined],
    ['empty', undefined, undefined],
  ]) {
    test(`keeps valid arrow navigation on the ${name} page`, () => {
      const html = markupWithoutComments(collectionNavigation({ ...links, count: name === 'empty' ? 0 : 3, previous, next }))
      assert.equal(html.includes('rel="prev"'), Boolean(previous))
      assert.equal(html.includes('rel="next"'), Boolean(next))
      assert.equal(html.includes('aria-label="First page"'), false)
      if (previous) assert.ok(html.includes('href="?lang=de&amp;pageBefore=previous-cursor"'))
      if (next) assert.ok(html.includes('href="?lang=de&amp;pageAfter=next-cursor"'))
      assert.equal(html.includes('format=nt'), false)
      assert.equal(html.includes('<p>'), false)
      const nav = parseFragment(html).childNodes.find(node => node.tagName === 'nav')
      const visible = textContent(nav).replace(/\s+/g, '')
      assert.equal(visible, name === 'empty' ? 'Noitems' : '‹3shown›')
    })
  }

  test('arrow controls retain descriptive accessible names', () => {
    const html = markupWithoutComments(collectionNavigation({ ...links, count: 100 }))
    for (const label of ['Previous page', 'Next page']) {
      assert.ok(html.includes(`aria-label="${label}"`))
      assert.ok(html.includes(`title="${label}"`))
    }
  })

  test('shows a known page position without claiming a total', () => {
    const html = markupWithoutComments(collectionNavigation({ ...links, count: 3, number: 2, start: 4, end: 6 }))
    assert.ok(html.includes('Page 2'))
    assert.ok(html.includes('Items 4–6'))
    assert.equal(html.includes('of '), false)
    const empty = markupWithoutComments(collectionNavigation({ first: links.first, count: 0, number: 1 }))
    assert.ok(empty.includes('No items'))
    assert.equal(empty.includes('undefined'), false)
    assert.equal(empty.includes('1–0'), false)
    const single = markupWithoutComments(collectionNavigation({ ...links, count: 1, number: 3, start: 7, end: 7 }))
    assert.ok(single.includes('Item 7'))
    assert.equal(single.includes('7–7'), false)
  })

  test('single-page collections show only their item count', () => {
    const output = markupWithoutComments(collectionNavigation({ count: 16, number: 1, start: 1, end: 16 }))
    assert.ok(output.includes('16 items'))
    assert.equal(output.includes('Page 1'), false)
    assert.equal(output.includes('<a '), false)
    assert.equal(output.includes('aria-hidden="true"'), false)
  })

  test('cursor URLs remain escaped data', () => {
    const next = '?pageAfter=" onmouseover="alert(1)&lang=de'
    const html = markupWithoutComments(collectionNavigation({ ...links, count: 1, next }))
    assert.ok(html.includes('href="?pageAfter=&quot; onmouseover=&quot;alert(1)&amp;lang=de"'))
    assert.equal(html.includes('href="?pageAfter=" onmouseover="'), false)
  })
})

describe('Collection pagination', () => {
  test('the dereferencing deadline cancels the combined existence/type probe', async () => {
    let capturedSignal
    const plugin = await factory({
      config: { rewrite: false, datasetBaseUrl: '', requestTimeout: 15, collectionPagination: { type: setType.value, membershipPredicate: memberProperty.value } },
      query: async (sparql, { signal, select }) => {
        assert.ok(sparql.includes('AS ?isCollection'))
        assert.equal(select, true)
        capturedSignal = signal
        await delay(100, undefined, { signal })
      },
      logger: { debug() {}, warn() {} },
    })
    let status
    const reply = { status(value) { status = value; return this }, send() { return this } }
    await (await plugin.routeHandler())({ url: '/resource', hostname: 'energy.ld.admin.ch', protocol: 'https', cookies: {}, query: {}, headers: {}, session: new Map() }, reply)
    assert.equal(status, 504)
    assert.equal(capturedSignal.aborted, true)
  })

  test('ordinary HTML uses one existence probe and retains its complete description', async () => {
    for (const exists of [true, false]) {
      const { query, calls } = fixture({ isSet: false })
      const plugin = await factory({
        config: {
          rewrite: false,
          datasetBaseUrl: '',
          resourceNoSlash: false,
          collectionPagination: { type: setType.value, membershipPredicate: memberProperty.value },
        },
        query: async (sparql, options) => {
          if (sparql.includes('AS ?isCollection')) {
            calls.push({ sparql, options })
            return [{ exists: rdf.literal(String(exists), rdf.ns.xsd.boolean), isCollection: rdf.literal('false', rdf.ns.xsd.boolean) }]
          }
          if (sparql.startsWith('DESCRIBE')) {
            calls.push({ sparql, options })
            return { contentType: 'application/n-triples', response: Readable.from([`<${root}> <http://schema.org/name> "Ordinary resource" .`]) }
          }
          return query(sparql, options)
        },
        logger: { debug() {}, error(error) { throw error } },
        render: async (_request, _path, context) => JSON.stringify(context),
      })
      let status = 200
      let body
      const reply = {
        type() { return this },
        send(value) { body = value; return this },
        callNotFound() { status = 404; return this },
      }
      await (await plugin.routeHandler())({ url: '/elcom/electricityprice/observation/', hostname: 'energy.ld.admin.ch', protocol: 'https', cookies: {}, query: {}, headers: {}, session: new Map() }, reply)
      assert.equal(status, exists ? 200 : 404)
      assert.equal(calls.filter(call => call.sparql.includes('AS ?isCollection')).length, 1)
      assert.ok(calls.every(call => !call.options.ask && !call.sparql.includes('SELECT DISTINCT ?type')))
      if (exists) assert.ok(JSON.parse(body).dataset.includes('Ordinary resource'))
    }
  })

  test('all RDF representations bypass collection probes and retain every member', async () => {
    const graph = `<${root}> a <${setType.value}> .\n` + members.map(member => `<${root}> <${memberProperty.value}> <${member}> .`).join('\n')
    for (const accept of ['application/n-triples', 'text/turtle', 'application/trig', 'application/rdf+xml', 'application/ld+json', 'text/csv']) {
      const calls = []
      const plugin = await factory({
        config: { rewrite: false, datasetBaseUrl: '', resourceNoSlash: false, collectionPagination: { type: setType.value, membershipPredicate: memberProperty.value, pageSize: 1 } },
        query: async (sparql, options) => {
          calls.push({ sparql, options })
          if (options.ask) return true
          assert.ok(sparql.startsWith('DESCRIBE'))
          return { contentType: 'text/turtle', response: Readable.from([graph]) }
        },
        logger: { debug() {}, error(error) { throw error } },
      })
      let output
      const reply = { type() { return this }, send(body) { output = body; return this } }
      await (await plugin.routeHandler())({ url: '/elcom/electricityprice/observation/', hostname: 'energy.ld.admin.ch', protocol: 'https', cookies: {}, query: {}, headers: { accept }, session: new Map() }, reply)
      let body = ''
      if (typeof output === 'string') body = output
      else for await (const chunk of output) body += chunk
      assert.equal(calls.length, 2)
      assert.ok(calls[0].options.ask)
      if (accept === 'text/csv') {
        for (const member of members) assert.ok(body.includes(member))
      } else {
        const dataset = await rdf.dataset().import(parsers.import(accept, Readable.from([body])))
        assert.equal(dataset.match(rdf.namedNode(root), memberProperty).size, members.length)
      }
    }
  })

  test('classification folds into standard existence probes and retains custom scopes', () => {
    for (const exists of ['ASK { <{{iri}}> ?p ?o }', 'ASK { GRAPH ?g { <{{iri}}> ?p ?o } }']) {
      const combined = collectionStatusQuery(exists, 'DESCRIBE <{{iri}}>', setType.value)
      assert.ok(combined.includes(`EXISTS ${exists.slice(4)}`))
      assert.ok(combined.includes(`EXISTS { <{{iri}}> a <${setType.value}> }`))
    }
    assert.equal(collectionStatusQuery('ASK { GRAPH <https://example.org/private> { <{{iri}}> ?p ?o } }', 'DESCRIBE <{{iri}}>', setType.value), null)
    assert.equal(collectionStatusQuery('ASK { <{{iri}}> ?p ?o }', 'DESCRIBE <{{iri}}> FROM <https://example.org/private>', setType.value), null)
    for (const [yes, no] of [['true', 'false'], ['1', '0']]) {
      assert.deepEqual(readCollectionStatus([{ exists: rdf.literal(yes, rdf.ns.xsd.boolean), isCollection: rdf.literal(no, rdf.ns.xsd.boolean) }]), { exists: true, isCollection: false })
    }
    for (const invalid of [[], [{}], [{ exists: rdf.literal('true'), isCollection: rdf.literal('false') }]]) {
      assert.throws(() => readCollectionStatus(invalid), /Invalid collection status/)
    }
  })

  test('a classified resource needs no second type query', async () => {
    const { query, calls } = fixture()
    assert.equal(await page(query, {}, { isCollection: false }), null)
    assert.equal(calls.length, 0)
    assert.equal((await page(query, {}, { isCollection: true })).pagination.count, 3)
    assert.equal(calls.filter(call => call.sparql.includes('SELECT DISTINCT ?type')).length, 0)
    assert.equal(calls.length, 3)
  })
  test('configuration is opt-in and validates model IRIs and page size', () => {
    for (const disabled of [undefined, null, false]) assert.equal(collectionPaginationConfig(disabled), null)
    const model = { type: 'https://example.org/Collection', membershipPredicate: 'https://example.org/member' }
    assert.deepEqual(collectionPaginationConfig(model), { ...model, pageSize: 100 })
    assert.equal(collectionPaginationConfig({ ...model, pageSize: 25 }).pageSize, 25)
    for (const invalid of [true, [], {}, { ...model, type: '/relative' }, { ...model, membershipPredicate: 'https://example.org/> }' }, { ...model, type: 'https://example.org/\nClass' }, { ...model, pageSize: 0 }, { ...model, pageSize: 1.5 }]) {
      assert.throws(() => collectionPaginationConfig(invalid), /collectionPagination/)
    }
  })

  test('custom collection type and membership predicate work with preview rewriting', async () => {
    const type = rdf.namedNode('https://energy.ld.admin.ch/CustomCollection')
    const relation = 'https://energy.ld.admin.ch/hasEntry'
    const { query, calls } = fixture({ collectionType: type })
    const previewRoot = root.replace('energy.ld.admin.ch', 'test.energy.ld.admin.ch')
    const result = await page(query, {}, {
      type: type.value,
      membershipPredicate: relation,
      entityRoot: previewRoot,
      rewriteResponse: [{ find: 'https://energy.ld.admin.ch/', replace: 'https://test.energy.ld.admin.ch/' }],
    })
    const subject = rdf.namedNode(previewRoot)
    assert.equal(result.dataset.match(subject, rdf.namedNode('https://test.energy.ld.admin.ch/hasEntry')).size, 3)
    assert.ok(result.dataset.has(rdf.quad(subject, rdf.ns.rdf.type, rdf.namedNode('https://test.energy.ld.admin.ch/CustomCollection'))))
    assert.ok(calls.every(call => !call.sparql.includes('cube.link')))
    assert.ok(calls.find(call => call.sparql.includes('SELECT ?member')).sparql.includes(`<${relation}>`))
  })

  test('shared model configuration reaches namespace renderers and permits per-renderer sizes', async () => {
    const type = rdf.namedNode('https://example.org/Collection')
    const { query, calls } = fixture({ collectionType: type })
    const config = {
      rewrite: true,
      rewriteResults: false,
      datasetBaseUrl: 'https://energy.ld.admin.ch/',
      containerExistsQuery: 'ASK { GRAPH ?g { <{{iri}}> ?p ?o } }',
      containerGraphQuery: 'DESCRIBE <{{iri}}> FROM <http://www.ontotext.com/describe/outgoing>',
    }
    const { server } = await trifid({
      server: { logLevel: 'silent' },
      globals: { collectionPagination: { type: type.value, membershipPredicate: 'https://example.org/member', pageSize: 2 } },
    }, {
      first: { module: async args => factory({ ...args, query }), hosts: ['a.example'], config },
      second: { module: async args => factory({ ...args, query }), hosts: ['b.example'], config: { ...config, collectionPagination: { pageSize: 1 } } },
      disabled: {
        module: async args => factory({
          ...args,
          query: async (sparql, options) => {
            if (sparql.startsWith('DESCRIBE')) {
              calls.push({ sparql, options })
              return { contentType: 'application/n-triples', response: Readable.from([`<${root}> <http://schema.org/name> "Ordinary description" .`]) }
            }
            return query(sparql, options)
          },
        }),
        hosts: ['c.example'],
        config: { ...config, collectionPagination: false },
      },
    })
    try {
      for (const [host, count] of [['a.example', 2], ['b.example', 1]]) {
        const response = await server.inject({ method: 'GET', url: '/elcom/electricityprice/observation/', headers: { host } })
        assert.equal(response.statusCode, 200)
        assert.ok(response.body.includes('aria-label="Collection pages"'))
        assert.equal([...response.body.matchAll(/href="https:\/\/energy\.ld\.admin\.ch\/elcom\/electricityprice\/observation\/\d"/g)].length, count)
      }
      const start = calls.length
      const response = await server.inject({ method: 'GET', url: '/elcom/electricityprice/observation/', headers: { host: 'c.example' } })
      assert.equal(response.statusCode, 200)
      assert.ok(response.body.includes('Ordinary description'))
      assert.equal(response.body.includes('aria-label="Collection pages"'), false)
      assert.ok(calls.slice(start).some(call => call.sparql.startsWith('DESCRIBE')))
      assert.ok(calls.slice(start).every(call => !call.sparql.includes('SELECT DISTINCT ?type')))
      assert.ok(calls.slice(start).every(call => !call.sparql.includes('AS ?isCollection')))
      assert.ok(calls.every(call => !call.sparql.includes('cube.link')))
    } finally { await server.close() }
  })

  test('custom descriptions and prefix collection queries retain their configured semantics', () => {
    assert.equal(supportsCollectionPages('DESCRIBE <{{iri}}>'), true)
    assert.equal(supportsCollectionPages('describe <{{iri}}> FROM <http://www.ontotext.com/describe/outgoing>'), true)
    assert.equal(supportsCollectionPages('DESCRIBE <{{iri}}> FROM <https://example.org/private-graph>'), false)
    assert.equal(supportsCollectionPages('CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }'), false)
  })
  test('all members remain reachable in bounded pages, including reverse navigation', async () => {
    const { query, calls } = fixture()
    const first = await page(query)
    const second = await page(query, parameters(first.pagination.next))
    const third = await page(query, parameters(second.pagination.next))
    assert.deepEqual([...ids(first), ...ids(second), ...ids(third)], members)
    assert.deepEqual([first, second, third].map(({ pagination: p }) => [p.number, p.start, p.end]), [[1, 1, 3], [2, 4, 6], [3, 7, 8]])
    assert.equal(parameters(first.pagination.next).collectionPage, '2')
    assert.equal(first.pagination.previous, undefined)
    assert.equal(third.pagination.next, undefined)
    const backToSecond = await page(query, parameters(third.pagination.previous))
    assert.deepEqual(ids(backToSecond), ids(second))
    assert.deepEqual([backToSecond.pagination.number, backToSecond.pagination.start, backToSecond.pagination.end], [2, 4, 6])
    const backToFirst = await page(query, parameters(second.pagination.previous))
    assert.deepEqual(ids(backToFirst), ids(first))
    assert.equal(backToFirst.pagination.previous, undefined)
    assert.equal(backToFirst.pagination.number, 1)
    assert.equal(parameters(third.pagination.first).collectionPage, undefined)
    assert.equal(parameters(third.pagination.download).collectionPage, undefined)
    assert.ok(calls.filter(call => call.sparql.includes('SELECT ?member')).every(call => call.sparql.endsWith('LIMIT 4')))
    assert.ok(calls.every(call => !call.sparql.includes('DESCRIBE') && !call.sparql.includes('OFFSET')))
    assert.ok(calls.every(call => call.options.headers.cookie === 'endpointName=test'))
  })

  test('legacy cursor-only URLs retain data and a count without invented position', async () => {
    const { query } = fixture()
    const first = await page(query)
    const params = parameters(first.pagination.next)
    delete params.collectionPage
    const legacy = await page(query, params)
    assert.deepEqual(ids(legacy), members.slice(3, 6))
    assert.equal(legacy.pagination.count, 3)
    assert.equal(legacy.pagination.number, undefined)
    assert.equal(legacy.pagination.start, undefined)
    assert.equal(legacy.pagination.end, undefined)
    assert.equal(parameters(legacy.pagination.next).collectionPage, undefined)
    assert.equal(parameters(legacy.pagination.previous).collectionPage, undefined)
    assert.ok(markupWithoutComments(collectionNavigation(legacy.pagination)).includes('3 shown'))
  })

  test('position is display state and does not change data queries or add counting', async () => {
    const { query, calls } = fixture()
    const initial = await page(query)
    const params = parameters(initial.pagination.next)
    let start = calls.length
    const normal = await page(query, params)
    const normalQueries = calls.slice(start).map(call => call.sparql)
    start = calls.length
    const changed = await page(query, { ...params, collectionPage: '17' })
    assert.deepEqual(ids(normal), ids(changed))
    assert.deepEqual(calls.slice(start).map(call => call.sparql), normalQueries)
    assert.ok(normalQueries.every(sparql => !/COUNT\s*\(|OFFSET/i.test(sparql)))
  })

  test('rejects malformed or unsafe display positions before membership queries', async () => {
    const { query, calls } = fixture()
    for (const collectionPage of ['', '0', '-1', '01', '1.5', '1e2', 'Infinity', '9007199254740991', '9'.repeat(1000), ['1', '2'], {}]) {
      await assert.rejects(page(query, { collectionPage }, { isCollection: true }), { statusCode: 400 })
    }
    assert.equal(calls.length, 0)
    const first = await page(query, { collectionPage: '17' })
    assert.equal(first.pagination.number, 1, 'No cursor always starts at the beginning')
    assert.equal(first.pagination.start, 1)
  })

  test('preview rewriting changes displayed terms but not the canonical page cursor', async () => {
    const { query } = fixture()
    const previewRoot = root.replace('energy.ld.admin.ch', 'test.energy.ld.admin.ch')
    const result = await page(query, { lang: 'de', endpoint: 'test' }, {
      entityRoot: previewRoot, rewriteResponse: [{ find: 'https://energy.ld.admin.ch/', replace: 'https://test.energy.ld.admin.ch/' }],
    })
    assert.ok([...result.dataset].every(quad => quad.subject.value === previewRoot))
    assert.ok([...result.dataset.match(rdf.namedNode(previewRoot), memberProperty)].every(quad => quad.object.value.startsWith(previewRoot)))
    const params = parameters(result.pagination.next)
    assert.equal(Buffer.from(params.collectionAfter, 'base64url').toString('utf8'), members[2])
    assert.equal(params.lang, 'de')
    assert.equal(params.endpoint, 'test')
    const download = parameters(result.pagination.download)
    assert.equal(download.format, 'nt')
    assert.equal(download.collectionAfter, undefined)
  })

  test('type verification and unsupported blank-node membership retain the ordinary path', async () => {
    const ordinary = fixture({ isSet: false })
    assert.equal(await page(ordinary.query), null)
    assert.equal(ordinary.calls.length, 1)
    const blankNodes = fixture({ unsupported: true })
    assert.equal(await page(blankNodes.query), null)
    assert.equal(blankNodes.calls.length, 2)
  })

  test('rejects malformed, oversized or conflicting cursor parameters', async () => {
    const { query } = fixture()
    for (const params of [
      { collectionAfter: '' }, { collectionAfter: '%' }, { collectionAfter: ['a', 'b'] },
      { collectionAfter: 'A' }, { collectionAfter: 'a'.repeat(8193) },
      { collectionAfter: 'YQ', collectionBefore: 'Yg' },
    ]) await assert.rejects(page(query, params), { statusCode: 400 })
  })

  test('an empty or stale page retains a route back to the set and its complete RDF', async () => {
    const { query } = fixture()
    const result = await page(query, { collectionAfter: Buffer.from('zzzz').toString('base64url') })
    assert.equal(result.pagination.count, 0)
    assert.equal(result.pagination.next, undefined)
    assert.equal(result.pagination.previous, undefined)
    assert.ok(result.pagination.first)
    assert.ok(result.pagination.download.includes('format=nt'))
  })

  test('HTML rendering fetches only the page and never describes or enriches the full set', async () => {
    const { query, calls } = fixture()
    const plugin = await factory({
      config: {
        rewrite: false,
        datasetBaseUrl: '',
        collectionPagination: { type: setType.value, membershipPredicate: memberProperty.value, pageSize: 3 },
        enrichWithNamedGraph: true,
        labelLoader: { timeout: 1000 },
        containerExistsQuery: 'ASK { GRAPH ?g { <{{iri}}> ?p ?o } }',
        containerGraphQuery: 'DESCRIBE <{{iri}}> FROM <http://www.ontotext.com/describe/outgoing>',
      },
      query,
      logger: { debug() {}, info() {}, warn() {}, error(error) { throw error } },
      render: async (_request, _path, context) => JSON.stringify(context),
    })
    const handler = await plugin.routeHandler()
    for (const accept of ['text/html', 'application/xhtml+xml', 'application/json']) {
      const result = {}
      const reply = {
        type(value) { result.contentType = value; return this },
        send(body) { result.body = body; return this },
        status(status) { result.status = status; return this },
        callNotFound() { result.status = 404; return this },
      }
      await handler({
        url: '/elcom/electricityprice/observation/',
        hostname: 'energy.ld.admin.ch',
        protocol: 'https',
        cookies: {},
        query: {},
        headers: { accept },
        session: new Map(),
      }, reply)
      assert.equal(result.contentType, 'text/html')
      assert.notEqual(result.status, 404)
      const context = JSON.parse(result.body)
      assert.equal(context.pagination.count, 3)
      assert.ok(context.dataset.includes('aria-label="Next page"'))
      assert.equal(context.dataset.includes('Download full description'), false)
      assert.equal(context.dataset.match(/aria-label="Collection pages"/g)?.length, 1)
      assert.ok(context.dataset.indexOf('aria-label="Collection pages"') > context.dataset.indexOf(`href="${memberProperty.value}"`))
      assert.ok(context.dataset.indexOf('aria-label="Collection pages"') < context.dataset.indexOf(members[0]))
      assert.equal(context.dataset.includes('Collection overview:'), false)
      assert.ok(context.dataset.includes(members[0]))
      assert.equal(context.dataset.includes(members[3]), false)
      assert.equal(context.jsonld, '')
      assert.deepEqual(context.metadata, {})
    }
    assert.ok(calls.every(call => !call.sparql.includes('DESCRIBE') && !call.sparql.includes('SELECT ?p ?o ?g')))
    assert.equal(calls.filter(call => call.sparql.includes('AS ?isCollection')).length, 3)
    assert.ok(calls.every(call => !call.sparql.includes('SELECT DISTINCT ?type')))
  })

  test('controls stay within their property while another multi-valued property remains complete', async () => {
    for (const empty of [false, true]) {
      const { query } = fixture()
      const otherProperty = 'https://example.test/related'
      const untouched = members.slice(0, 3)
      const plugin = await factory({
        config: {
          rewrite: false,
          datasetBaseUrl: '',
          compactMode: true,
          triplestoreBackend: 'graphdb',
          collectionPagination: { type: setType.value, membershipPredicate: memberProperty.value, pageSize: 3 },
        },
        query: async (sparql, options) => {
          if (empty && sparql.includes('SELECT ?member')) return []
          const result = await query(sparql, options)
          if (sparql.includes('SELECT DISTINCT ?p ?o')) {
            return [...result, ...untouched.map(iri => ({ p: rdf.namedNode(otherProperty), o: rdf.namedNode(iri) }))]
          }
          return result
        },
        logger: { debug() {}, info() {}, warn() {}, error(error) { throw error } },
        render: async (_request, _path, context) => JSON.stringify(context),
      })
      let context
      const reply = {
        type() { return this },
        send(body) { context = JSON.parse(body); return this },
        status() { return this },
        callNotFound() { throw new Error('Unexpected not found') },
      }
      await (await plugin.routeHandler())({
        url: '/elcom/electricityprice/observation/',
        hostname: 'energy.ld.admin.ch',
        protocol: 'https',
        cookies: {},
        query: {},
        headers: { accept: 'text/html' },
        session: new Map(),
      }, reply)
      assert.equal(context.pagination.count, empty ? 0 : 3)
      assert.equal(context.dataset.match(/class="row-controls"/g)?.length, 1)
      assert.equal(context.dataset.match(/aria-label="Collection pages"/g)?.length, 1)
      assert.ok(context.dataset.indexOf('class="row-controls"') > context.dataset.indexOf(`href="${memberProperty.value}"`))
      for (const iri of untouched) {
        assert.equal(context.dataset.split(`href="${iri}"`).length - 1, empty ? 1 : 2)
      }
      assert.ok(context.dataset.includes(`href="${otherProperty}"`))
      assert.equal(context.dataset.includes('No items'), empty)
    }
  })

  test('pagination targets the displayed membership predicate after namespace rewriting', async () => {
    const { query } = fixture()
    const predicate = 'https://energy.ld.admin.ch/relation/member'
    const result = await page(query, {}, {
      membershipPredicate: predicate,
      rewriteResponse: [{ find: 'https://energy.ld.admin.ch/', replace: 'https://test.energy.ld.admin.ch/' }],
    })
    assert.equal(result.pagination.property, 'https://test.energy.ld.admin.ch/relation/member')
    assert.equal([...result.dataset.match(null, rdf.namedNode(result.pagination.property))].length, 3)
  })
})
