import rdf from '@lindas/env'
import * as sharedRenderer from '@lindas/rdf-entity-webcomponent'

const stringDatatypes = new Set([
  'http://www.w3.org/2001/XMLSchema#string',
  'http://www.w3.org/1999/02/22-rdf-syntax-ns#langString',
])
const emptyResult = Object.freeze({ terms: Object.freeze([]) })

/** Read-only label lookup with the node/out/terms interface used by getLabel. */
class LabelPointer {
  constructor(properties) {
    this.properties = properties
  }

  out(property) {
    const label = this.properties?.get(property.value)
    return label ? { terms: [label.term] } : emptyResult
  }
}

const emptyPointer = new LabelPointer()

/**
 * A label snapshot for one render's fixed language preferences. Select labels as
 * batches arrive instead of retaining/merging their complete indexed datasets.
 * The UI still chooses property priority and prefers labels in the description.
 */
export class LabelStore {
  constructor(options = {}) {
    this.filterLanguages = options.filterLanguages ? sharedRenderer.createLiteralLanguageFilter(options) : undefined
    this.languages = [...(options.highlightLanguage ? [options.highlightLanguage] : (options.preferredLanguages ?? [])), '*'].map(language => language.toLowerCase())
    this.subjects = rdf.termMap()
  }

  rank(language) {
    const tag = language.toLowerCase()
    for (let i = 0; i < this.languages.length; i++) {
      const preference = this.languages[i]
      if (preference === '*' || preference === tag) return i * 2
      if (tag.startsWith(preference)) return i * 2 + 1
    }
  }

  addAll(quads) {
    for (const { subject, predicate, object } of quads) {
      // Clownface's language-filtered lookup ignores non-string labels as well.
      if (object.termType !== 'Literal' || !stringDatatypes.has(object.datatype.value)) continue
      let properties = this.subjects.get(subject)
      if (!properties) {
        properties = new Map()
        this.subjects.set(subject, properties)
      }
      const previous = properties.get(predicate.value)
      if (this.filterLanguages) {
        // Reuse HTML's selection policy while retaining only the winning label.
        const selected = this.filterLanguages(previous ? [previous.term, object] : [object])
        properties.set(predicate.value, { term: selected.find(term => term.language) || selected[0] })
        continue
      }
      const rank = this.rank(object.language)
      // First literal wins within the selected language. A later exact language
      // outranks an earlier regional fallback, matching Clownface's selection.
      if (!previous || rank < previous.rank) properties.set(predicate.value, { term: object, rank })
    }
  }

  node(term) {
    const properties = this.subjects.get(term)
    return properties ? new LabelPointer(properties) : emptyPointer
  }
}
