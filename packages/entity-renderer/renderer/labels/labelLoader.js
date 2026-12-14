import { DEFAULT_LABEL_PROPERTIES } from '@lindas/rdf-entity-webcomponent/src/builder/entityBuilder.js'
import rdf from '@lindas/env'
import { parsers } from '@rdfjs/formats-common'

const sparqlIri = value => {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9+.-]*:/i.test(value) || [...value].some(character => character.codePointAt(0) <= 0x20) || /[<>"{}|^`\\]/.test(value)) {
    throw new Error('Label lookup requires absolute RDF IRIs')
  }
  return `<${value}>`
}

/** Use the same ordered property list for local labels and batched lookups. */
const normalizeLabelProperties = (values = DEFAULT_LABEL_PROPERTIES) => {
  if (!Array.isArray(values)) throw new Error('labelProperties must be an array of absolute RDF IRIs')
  return [...rdf.termSet(values.map(value => {
    const iri = typeof value === 'string' ? value : value?.termType === 'NamedNode' ? value.value : undefined
    sparqlIri(iri)
    return rdf.namedNode(iri)
  }))]
}

/**
 * labelNamespace: If specified, only fetches labels for iris starting with this
 * chunkSize: The number of labels to be fetched by each query
 * concurrency: Number of concurrent queries'
 * timeout: Deadline for each label batch, including its response body
 */

class LabelLoader {
  constructor(options) {
    const {
      query,
      replaceIri,
      rewriteResponse,
      labelNamespace,
      labelNamespaces,
      labelProperties,
      chunkSize,
      concurrency,
      timeout,
      logger,
      headers,
      signal,
      operation = 'postUrlencoded',
    } = options

    this.query = query
    this.replaceIri = replaceIri
    this.rewriteResponse = rewriteResponse

    this.headers = headers

    this.labelNamespaces = labelNamespace ? [labelNamespace] : labelNamespaces
    this.labelProperties = normalizeLabelProperties(labelProperties)
    this.chunkSize = chunkSize || 30
    this.concurrency = concurrency || 2
    this.timeout = timeout || 1000
    this.signal = signal
    this.operation = operation
    this.logger = logger
  }

  labelFilter (pointer, term) {
    if (this.labelProperties.length === 0) return false
    const inNamespaces = (term) => {
      if (!this.labelNamespaces || this.labelNamespaces.length === 0) {
        return true
      }
      for (const current of this.labelNamespaces) {
        if (term.value.startsWith(current)) {
          return true
        }
      }
      return false
    }

    if (term.termType === 'NamedNode') {
      if (inNamespaces(term)) {
        // getLabel accepts string literals in any selected language, including
        // fallback languages. A local label already takes priority over external
        // labels, so avoid fetching another one for that term.
        return !this.labelProperties.some(property => pointer.node(term).out(property, { language: ['*'] }).terms.length)
      }
    }
    return false
  }

  getTermsWithoutLabel (pointer) {
    const candidates = rdf.termSet()
    for (const quad of pointer.dataset) {
      if (quad.subject.termType === 'NamedNode') candidates.add(quad.subject)
      if (quad.predicate.termType === 'NamedNode') candidates.add(quad.predicate)
      if (quad.object.termType === 'NamedNode') candidates.add(quad.object)
    }
    const result = rdf.termSet()
    for (const term of candidates) {
      if (this.labelFilter(pointer, term)) result.add(term)
    }
    return result
  }

  async fetchLabels (iris, signal, target) {
    const uris = iris.map(x => `${sparqlIri(this.replaceIri(x.value))} `).join(' ')
    const properties = this.labelProperties.map(property => sparqlIri(property.value)).join(' ')
    this.logger?.debug(`Fetching labels for terms without label: ${uris}`)
    const response = await this.query(`
CONSTRUCT {
  ?uri ?labelProperty ?label .
} WHERE {
  GRAPH ?g {
    ?uri ?labelProperty ?label .
    VALUES ?uri { ${uris} }
    VALUES ?labelProperty { ${properties} }
    FILTER(DATATYPE(?label) IN (
      <http://www.w3.org/2001/XMLSchema#string>,
      <http://www.w3.org/1999/02/22-rdf-syntax-ns#langString>
    ))
  }
}`, { ask: false, rewriteResponse: this.rewriteResponse, headers: this.headers, signal, operation: this.operation })
    // Make sure the Content-Type is lower case and without parameters (e.g. charset)
    const fixedContentType = response.contentType.split(';')[0].trim().toLocaleLowerCase()
    const quadStream = parsers.import(fixedContentType, response.response)
    if (target) {
      // Stage only one batch per worker. Commit after complete parsing so failed
      // bodies never publish partial labels. No batch RDF indexes are retained.
      const quads = []
      for await (const quad of quadStream) {
        signal?.throwIfAborted()
        quads.push(quad)
      }
      signal?.throwIfAborted()
      target.addAll(quads)
      return
    }
    const dataset = await rdf.dataset().import(quadStream)
    return dataset
  }

  async tryFetchAll (pointer, target) {
    const terms = [...this.getTermsWithoutLabel(pointer)]
    const controller = new AbortController()
    const signal = this.signal ? AbortSignal.any([this.signal, controller.signal]) : controller.signal
    const chunks = []
    let cursor = 0
    let failure
    const worker = async () => {
      while (cursor < terms.length && !signal.aborted) {
        const chunk = terms.slice(cursor, cursor += this.chunkSize)
        const batch = new AbortController()
        const timer = setTimeout(() => batch.abort(Object.assign(new Error('Label query timed out'), {
          name: 'TimeoutError', statusCode: 504,
        })), this.timeout)
        try {
          // Timeout must abort the transport, not just release a promise slot.
          const batchSignal = AbortSignal.any([signal, batch.signal])
          batchSignal.throwIfAborted()
          const result = await this.fetchLabels(chunk, batchSignal, target)
          if (!target) chunks.push(result)
          batchSignal.throwIfAborted()
        } catch (error) {
          failure ||= signal.reason || batch.signal.reason || error
          controller.abort(failure)
        } finally {
          clearTimeout(timer)
        }
      }
    }
    // Only create as many promises as can run. A failed batch stops dispatch,
    // aborts siblings, and awaits cleanup before returning to the HTTP handler.
    await Promise.all(Array.from({ length: Math.min(this.concurrency, Math.ceil(terms.length / this.chunkSize)) }, worker))
    if (failure) throw failure
    signal.throwIfAborted()
    return chunks
  }
}

export { LabelLoader, normalizeLabelProperties }
