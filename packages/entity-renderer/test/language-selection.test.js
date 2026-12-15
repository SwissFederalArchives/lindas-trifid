import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { describe, test } from 'node:test'
import { parsers } from '@rdfjs/formats-common'
import rdf from '@lindas/env'
import { createEntityRenderer } from '../renderer/entity.js'
import factory from '../index.js'

const root = rdf.namedNode('https://example.org/root')
const description = rdf.namedNode('http://schema.org/description')
const data = () => rdf.dataset([
  ...[['Deutsch eins', 'de'], ['Deutsch zwei', 'de'], ['English', 'en'], ['Français', 'fr']]
    .map(([text, language]) => rdf.quad(root, description, rdf.literal(text, language))),
  rdf.quad(root, description, rdf.literal('Neutral')),
  rdf.quad(root, description, rdf.literal('0', rdf.namedNode('http://www.w3.org/2001/XMLSchema#integer'))),
  rdf.quad(root, rdf.namedNode('http://schema.org/alternateName'), rdf.literal('Fallback français', 'fr')),
  rdf.quad(root, rdf.namedNode('http://schema.org/alternateName'), rdf.literal('Fallback English', 'en')),
])
const request = (query = {}, language = 'de') => ({ query, session: new Map([['currentLanguage', language]]) })
const entityContext = dataset => ({ dataset, entityRoot: root.value, rewriteResponse: [], replaceIri: value => value })

describe('Explicit HTML content language', () => {
  test('an interface language alone keeps every translation, with readable language tags', async () => {
    const render = createEntityRenderer({ options: { technicalCues: false } })
    const { entityHtml } = await render(request(), entityContext(data()))
    for (const text of ['Deutsch eins', 'Deutsch zwei', 'English', 'Français']) assert.ok(entityHtml.includes(text), text)
    for (const language of ['de', 'en', 'fr']) assert.match(entityHtml, new RegExp(`class="language">(?:<!--.*?-->)*${language}`))
    assert.ok(!entityHtml.includes('class="vocab"'))
    assert.ok(!entityHtml.includes('class="datatype"'))
    assert.ok(!entityHtml.includes('bring-down'))
  })

  test('explicit lang selects per property and honours configured fallback order across requests', async () => {
    const render = createEntityRenderer({ options: { technicalCues: false, preferredLanguages: ['fr', 'en'] } })
    const dataset = data()
    const original = [...dataset]
    for (const technicalCues of ['false', 'true']) {
      const { entityHtml } = await render(request({ lang: 'de', technicalCues }), entityContext(dataset))
      for (const text of ['Deutsch eins', 'Deutsch zwei', 'Neutral', 'Fallback français']) assert.ok(entityHtml.includes(text), text)
      for (const text of ['English', 'Français']) assert.ok(!entityHtml.includes(text), text)
      assert.match(entityHtml, />0</)
    }
    assert.deepEqual([...dataset], original)
    const { entityHtml } = await render(request({ lang: 'en' }), entityContext(dataset))
    assert.ok(entityHtml.includes('English'))
    assert.ok(!entityHtml.includes('Deutsch eins'))
    assert.ok((await render(request(), entityContext(dataset))).entityHtml.includes('Deutsch eins'))
  })

  test('local and fetched names use the same fallback as displayed values', async () => {
    const member = rdf.namedNode('https://example.org/member')
    const name = rdf.ns.schema.name
    for (const languages of [['en', 'fr'], ['fr', 'en']]) {
      for (const external of [false, true]) {
        const dataset = rdf.dataset([
          rdf.quad(root, name, rdf.literal('Record')),
          rdf.quad(root, rdf.ns.schema.about, member),
          ...languages.map(language => rdf.quad(root, description, rdf.literal(`Description ${language}`, language))),
          ...languages.map(language => rdf.quad(root, rdf.ns.schema.alternateName, rdf.literal(`Alternate ${language}`, language))),
        ])
        const labels = languages.map(language => rdf.quad(member, name, rdf.literal(`Member ${language}`, language)))
        if (!external) for (const quad of labels) dataset.add(quad)
        const queries = []
        const render = createEntityRenderer({
          options: { technicalCues: false, preferredLanguages: ['fr', 'en'], labelLoader: external ? {} : undefined },
          query: async sparql => {
            queries.push(sparql)
            const body = languages.map(language => `<${member.value}> <${name.value}> "Member ${language}"@${language} .`).join('\n')
            return { contentType: 'application/n-triples', response: Readable.from([body]) }
          },
        })
        const { entityHtml } = await render(request({ lang: 'de', highlightLanguage: 'it' }), entityContext(dataset))
        for (const text of ['Member fr', 'Description fr', 'Alternate fr']) assert.ok(entityHtml.includes(text), text)
        for (const text of ['Member en', 'Description en', 'Alternate en']) assert.ok(!entityHtml.includes(text), text)
        assert.equal(queries.length, external ? 1 : 0)
      }
    }
  })

  test('invalid explicit language is rejected as a client error', async () => {
    const render = createEntityRenderer({})
    for (const lang of ['not_a_language', ['de', 'en']]) {
      await assert.rejects(render(request({ lang }), entityContext(data())), error => error.statusCode === 400)
    }
  })

  test('lang never filters RDF exports or introduces extra queries', async () => {
    const original = '<https://example.org/root> <http://schema.org/description> "Deutsch"@de, "English"@en .'
    for (const accept of ['application/n-triples', 'text/turtle', 'application/ld+json', 'application/rdf+xml']) {
      let calls = 0
      const plugin = await factory({
        config: { rewrite: false, datasetBaseUrl: '' },
        logger: { debug() {}, error(error) { throw error } },
        query: async (sparql, options) => {
          calls++
          if (options.ask) return true
          return { contentType: 'text/turtle', response: Readable.from([original]) }
        },
      })
      let output
      const reply = { type() { return this }, send(body) { output = body; return this } }
      await (await plugin.routeHandler())({ ...request({ lang: 'de' }), url: '/root?lang=de', hostname: 'example.org', protocol: 'https', cookies: {}, headers: { accept } }, reply)
      let body = ''
      if (typeof output === 'string') body = output
      else for await (const chunk of output) body += chunk
      const result = await rdf.dataset().import(parsers.import(accept, Readable.from([body])))
      assert.deepEqual([...result].map(quad => quad.object.language).sort(), ['de', 'en'])
      assert.equal(calls, 2)
    }
  })
})
