import { ns } from '@lindas/rdf-entity-webcomponent/src/namespaces.js'
import rdf from '@lindas/env'
import { parsers } from '@rdfjs/formats-common'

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
      chunkSize,
      concurrency,
      timeout,
      logger,
      headers,
      signal,
    } = options

    this.query = query
    this.replaceIri = replaceIri
    this.rewriteResponse = rewriteResponse

    this.headers = headers

    this.labelNamespaces = labelNamespace ? [labelNamespace] : labelNamespaces
    this.chunkSize = chunkSize || 30
    this.concurrency = concurrency || 2
    this.timeout = timeout || 1000
    this.signal = signal
    this.logger = logger
  }

  labelFilter (pointer, term) {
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
        const terms = pointer.node(term).out(ns.schema.name).terms
        return terms.length === 0
      }
    }
    return false
  }

  getTermsWithoutLabel (pointer) {
    const result = rdf.termSet()
    pointer.dataset.map((quad) => {
      if (this.labelFilter(pointer, quad.subject)) {
        result.add(quad.subject)
      }
      if (this.labelFilter(pointer, quad.predicate)) {
        result.add(quad.predicate)
      }
      if (this.labelFilter(pointer, quad.object)) {
        result.add(quad.object)
      }
      return quad
    })
    return result
  }

  async fetchLabels (iris, signal) {
    const uris = iris.map((x) => `<${this.replaceIri(x.value)}> `).join(' ')
    this.logger?.debug(`Fetching labels for terms without label: ${uris}`)
    const response = await this.query(`
PREFIX schema: <http://schema.org/>

CONSTRUCT {
  ?uri schema:name ?label .
} WHERE {
  GRAPH ?g {
    ?uri schema:name ?label
    VALUES ?uri { ${uris} }
  }
}`, { ask: false, rewriteResponse: this.rewriteResponse, headers: this.headers, signal })
    // Make sure the Content-Type is lower case and without parameters (e.g. charset)
    const fixedContentType = response.contentType.split(';')[0].trim().toLocaleLowerCase()
    const quadStream = parsers.import(fixedContentType, response.response)
    const dataset = await rdf.dataset().import(quadStream)
    return dataset
  }

  async tryFetchAll (pointer) {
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
          chunks.push(await this.fetchLabels(chunk, batchSignal))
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

export { LabelLoader }
