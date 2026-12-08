// @ts-check

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it, before } from 'node:test'
import oxigraph from 'oxigraph'
import { performOxigraphQuery } from '../lib/query.js'

describe('lindas-trifid-handler-fetch', () => {
  let store

  before(async () => {
    store = new oxigraph.Store()

    // @ts-ignore
    store.load(`@prefix ex: <http://example.org/> .
    @prefix foaf: <http://xmlns.com/foaf/0.1/> .

    ex:person1 a foaf:Person ;
      foaf:name "John Doe" ;
      foaf:mbox <mailto:john.doe@example.org> ;
      ex:age 30 ;
      ex:worksAt ex:company1 .

    ex:person2 a foaf:Person ;
      foaf:name "Jane Smith" ;
      foaf:mbox <mailto:jane.smith@example.org> ;
      ex:age 28 ;
      ex:worksAt ex:company2 .

    ex:company1 a ex:Company ;
      ex:companyName "Tech Solutions" ;
      ex:location "San Francisco" .

    ex:company2 a ex:Company ;
      ex:companyName "Innovate Ltd." ;
      ex:location "New York" .

    ex:person3 a foaf:Person ;
      foaf:name "Alex" .
    `, {
      format: 'text/turtle',
      base_iri: 'http://example.org/',
      to_graph_name: oxigraph.defaultGraph(),
    })
  })

  describe('check that required functions are defined', () => {
    it('fetch', () => {
      strictEqual(typeof fetch, 'function')
    })
  })

  describe('ASK queries', () => {
    it('simple', async () => {
      const query = 'ASK { ?s ?p ?o }'
      const { response, contentType } = await performOxigraphQuery(store, query)
      strictEqual(contentType, 'application/sparql-results+json')
      const parsedResponse = JSON.parse(response)
      strictEqual(parsedResponse.boolean, true)
    })

    it('specific', async () => {
      const query = 'ASK { <http://example.org/person1> ?p ?o }'
      const { response, contentType } = await performOxigraphQuery(store, query)
      strictEqual(contentType, 'application/sparql-results+json')
      const parsedResponse = JSON.parse(response)
      strictEqual(parsedResponse.boolean, true)
    })

    it('non-existant', async () => {
      const query = 'ASK { <http://example.org/person_missing> ?p ?o }'
      const { response, contentType } = await performOxigraphQuery(store, query)
      strictEqual(contentType, 'application/sparql-results+json')
      const parsedResponse = JSON.parse(response)
      strictEqual(parsedResponse.boolean, false)
    })
  })

  describe('SELECT queries', () => {
    it('simple', async () => {
      const query = 'SELECT * WHERE { <http://example.org/person1> ?p ?o }'
      const { response, contentType } = await performOxigraphQuery(store, query)
      strictEqual(contentType, 'application/sparql-results+json')
      const parsedResponse = JSON.parse(response)
      strictEqual(parsedResponse.head.vars.length, 2)
      strictEqual(parsedResponse.results.bindings.length, 5)
    })
  })

  it('preserves matched and unmatched rows in an OPTIONAL join', async () => {
    const { response, contentType } = await performOxigraphQuery(store, `
      PREFIX ex: <http://example.org/>
      PREFIX foaf: <http://xmlns.com/foaf/0.1/>
      SELECT ?person ?companyName WHERE {
        ?person a foaf:Person .
        OPTIONAL {
          ?person ex:worksAt ?company .
          ?company ex:companyName ?companyName .
        }
      } ORDER BY ?person
    `)
    strictEqual(contentType, 'application/sparql-results+json')
    deepStrictEqual(JSON.parse(response).results.bindings.map(row => ({
      person: row.person.value,
      companyName: row.companyName?.value,
    })), [
      { person: 'http://example.org/person1', companyName: 'Tech Solutions' },
      { person: 'http://example.org/person2', companyName: 'Innovate Ltd.' },
      { person: 'http://example.org/person3', companyName: undefined },
    ])
  })

  describe('DESCRIBE queries', () => {
    it('simple', async () => {
      const query = 'DESCRIBE <http://example.org/person1>'
      const { response, contentType } = await performOxigraphQuery(store, query)
      strictEqual(contentType, 'application/n-quads')
      const graph = new oxigraph.Store()
      graph.load(response, { format: 'application/n-quads' })
      strictEqual(graph.size, 5)
      strictEqual(graph.query('ASK { <http://example.org/person1> <http://xmlns.com/foaf/0.1/name> "John Doe" }'), true)
    })
  })

  describe('CONSTRUCT queries', () => {
    it('simple', async () => {
      const query = `CONSTRUCT { ?person <http://example.org/label> ?name }
        WHERE { ?person <http://xmlns.com/foaf/0.1/name> ?name }`
      const { response, contentType } = await performOxigraphQuery(store, query)
      strictEqual(contentType, 'application/n-quads')
      const graph = new oxigraph.Store()
      graph.load(response, { format: 'application/n-quads' })
      deepStrictEqual(graph.query('SELECT ?label WHERE { ?s <http://example.org/label> ?label } ORDER BY ?label')
        .map(row => row.get('label').value), ['Alex', 'Jane Smith', 'John Doe'])
    })
  })

  describe('Invalid queries', () => {
    it('simple', async () => {
      const query = 'INVALID_KEYWORD { ?s ?p ?o } WHERE { ?s ?p ?o }'
      const { contentType } = await performOxigraphQuery(store, query)
      strictEqual(contentType, 'text/plain')
    })
  })
})
