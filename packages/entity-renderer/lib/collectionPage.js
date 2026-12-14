import { Buffer } from 'node:buffer'
import rdf from '@lindas/env'
import toNTriples from '@rdfjs/to-ntriples'

const cursorKeys = ['collectionAfter', 'collectionBefore']
const invalidCursor = () => Object.assign(new Error('Invalid collection page cursor'), { statusCode: 400 })

/** Validate model configuration once, before accepting requests. No model is assumed. */
export const collectionPaginationConfig = value => {
  if (value === undefined || value === null || value === false) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('collectionPagination must be an object or false')
  for (const key of ['type', 'membershipPredicate']) {
    const iri = value[key]
    if (typeof iri !== 'string' || !/^[a-z][a-z0-9+.-]*:/i.test(iri) || [...iri].some(character => character.codePointAt(0) <= 0x20) || /[<>"{}|^`\\]/.test(iri)) {
      throw new Error(`collectionPagination.${key} must be an absolute RDF IRI`)
    }
  }
  const pageSize = Number(value.pageSize ?? 100)
  if (!Number.isSafeInteger(pageSize + 1) || pageSize < 1) throw new Error('collectionPagination.pageSize must be a positive safe integer')
  return { type: value.type, membershipPredicate: value.membershipPredicate, pageSize }
}

/** Custom graph/prefix queries must retain their explicitly configured semantics. */
export const supportsCollectionPages = describeQuery => {
  const normalised = describeQuery.trim().replace(/^describe\b/i, 'DESCRIBE').replace(/\bfrom(?=\s+<)/i, 'FROM')
  return /^DESCRIBE\s+<\{\{iri\}\}>(?:\s+FROM\s+<http:\/\/www.ontotext.com\/describe\/outgoing>)?\s*$/.test(normalised)
}

/** Fold classification into known existence probes without changing their scope. */
export const collectionStatusQuery = (existsQuery, describeQuery, type) => {
  if (!supportsCollectionPages(describeQuery)) return null
  const normalised = existsQuery.trim().replace(/\s+/g, ' ').replace(/^ask\b/i, 'ASK').replace(/\bgraph\b/i, 'GRAPH')
  if (!['ASK { <{{iri}}> ?p ?o }', 'ASK { GRAPH ?g { <{{iri}}> ?p ?o } }'].includes(normalised)) return null
  return `SELECT (EXISTS ${normalised.slice(4)} AS ?exists)
    (EXISTS { <{{iri}}> a ${toNTriples(rdf.namedNode(type))} } AS ?isCollection) WHERE {}`
}

export const readCollectionStatus = rows => {
  const boolean = term => {
    if (term?.termType !== 'Literal' || !term.datatype.equals(rdf.ns.xsd.boolean) || !['true', 'false', '1', '0'].includes(term.value)) {
      throw new Error('Invalid collection status response')
    }
    return term.value === 'true' || term.value === '1'
  }
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error('Invalid collection status response')
  return { exists: boolean(rows[0].exists), isCollection: boolean(rows[0].isCollection) }
}

const decodeCursor = token => {
  if (typeof token !== 'string' || !token || token.length > 8192 || !/^[\w-]+$/.test(token)) throw invalidCursor()
  const value = Buffer.from(token, 'base64url').toString('utf8')
  if (Buffer.from(value, 'utf8').toString('base64url') !== token) throw invalidCursor()
  return value
}

const rewriteTerm = (term, replacements) => {
  const replace = value => replacements.reduce((result, { find, replace: replacement }) => result.split(find).join(replacement), value)
  if (term.termType === 'NamedNode') return rdf.namedNode(replace(term.value))
  if (term.termType === 'Literal') return rdf.literal(replace(term.value), term.language || rdf.namedNode(replace(term.datatype.value)))
  return term
}

// Position is a display hint carried by generated links, never a query offset.
const pageNumber = (request, hasCursor, pageSize) => {
  const value = request.query.collectionPage
  if (value !== undefined && (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value) || !Number.isSafeInteger((Number(value) + 1) * pageSize))) {
    throw Object.assign(new Error('Invalid collection page number'), { statusCode: 400 })
  }
  return hasCursor ? (value === undefined ? undefined : Number(value)) : 1
}

const linksFor = (request, first, last, number) => {
  const base = new URLSearchParams(Object.entries(request.query).filter(([, value]) => typeof value === 'string'))
  for (const key of cursorKeys) base.delete(key)
  base.delete('collectionPage')
  const link = (key, value, position) => {
    const params = new URLSearchParams(base)
    if (key) params.set(key, Buffer.from(value, 'utf8').toString('base64url'))
    if (position !== undefined) params.set('collectionPage', String(position))
    return `?${params}`
  }
  const download = new URLSearchParams(base)
  download.set('format', 'nt')
  return {
    first: link(),
    previous: first && link('collectionBefore', first, number > 1 ? number - 1 : undefined),
    next: last && link('collectionAfter', last, number === undefined ? undefined : number + 1),
    download: `?${download}`,
  }
}

/**
 * An explicit HTML overview of a configured collection. The full RDF route is
 * unchanged. Membership is fetched in bounded keyset pages, never by DESCRIBE
 * followed by an in-memory slice. Cursor values remain canonical across previews.
 */
export const loadCollectionPage = async ({ query, iri, entityRoot, request, headers, rewriteResponse = [], pageSize, type: collectionType, membershipPredicate, isCollection }) => {
  if (isCollection === false) return null
  const root = toNTriples(rdf.namedNode(iri))
  const type = toNTriples(rdf.namedNode(collectionType))
  const relation = toNTriples(rdf.namedNode(membershipPredicate))
  // Match the description's default dataset. In GraphDB this already merges the
  // physical default and named graphs; UNION GRAPH would scan that data again.
  if (isCollection === undefined) {
    const types = await query(`SELECT DISTINCT ?type WHERE {
      ${root} a ?type .
      FILTER(?type = ${type})
    } LIMIT 1`, { select: true, headers })
    if (!types.some(binding => binding.type?.value === collectionType)) return null
  }

  const after = request.query.collectionAfter
  const before = request.query.collectionBefore
  if (after !== undefined && before !== undefined) throw invalidCursor()
  const token = after ?? before
  const cursor = token === undefined ? undefined : decodeCursor(token)
  const number = pageNumber(request, token !== undefined, pageSize)
  // Non-IRI membership needs the ordinary blank-node description path. Do not
  // silently omit such members or invent dereferenceable identifiers for them.
  const unsupported = await query(`ASK {
    ${root} ${relation} ?candidate .
    FILTER(!isIRI(?candidate))
  }`, { ask: true, headers })
  if (unsupported) return null

  const condition = cursor === undefined ? '' : `FILTER(STR(?member) ${before === undefined ? '>' : '<'} ${toNTriples(rdf.literal(cursor))})`
  // A single fixed-subject/predicate pattern in one RDF graph has unique objects.
  // No DISTINCT operation is needed for this pattern.
  const rows = await query(`SELECT ?member WHERE {
    ${root} ${relation} ?member .
    FILTER(isIRI(?member))
    ${condition}
  } ORDER BY ${before === undefined ? 'ASC' : 'DESC'}(?member) LIMIT ${pageSize + 1}`, { select: true, headers })
  const members = rows.slice(0, pageSize).map(binding => binding.member)
  if (members.some(member => member?.termType !== 'NamedNode')) throw new Error('Invalid collection membership response')
  if (before !== undefined) members.reverse()

  // This is a set overview, not a purported complete CBD. Retain all direct set
  // metadata; its nested blank-node detail remains available in the full RDF.
  const metadata = await query(`SELECT DISTINCT ?p ?o WHERE {
    ${root} ?p ?o .
    FILTER(?p != ${relation})
  }`, { select: true, headers })
  const subject = rdf.namedNode(entityRoot)
  const dataset = rdf.dataset()
  for (const { p, o } of metadata) {
    if (p?.termType === 'NamedNode' && o) dataset.add(rdf.quad(subject, rewriteTerm(p, rewriteResponse), rewriteTerm(o, rewriteResponse)))
  }
  for (const member of members) dataset.add(rdf.quad(subject, rewriteTerm(rdf.namedNode(membershipPredicate), rewriteResponse), rewriteTerm(member, rewriteResponse)))
  const links = linksFor(request, members[0]?.value, members.at(-1)?.value, number)
  const hasExtra = rows.length > pageSize
  return {
    dataset,
    pagination: {
      count: members.length,
      property: rewriteTerm(rdf.namedNode(membershipPredicate), rewriteResponse).value,
      number,
      start: number !== undefined && members.length ? (number - 1) * pageSize + 1 : undefined,
      end: number !== undefined && members.length ? (number - 1) * pageSize + members.length : undefined,
      first: links.first,
      previous: members.length && (before !== undefined ? hasExtra : after !== undefined) ? links.previous : undefined,
      next: members.length && (before !== undefined || hasExtra) ? links.next : undefined,
      download: links.download,
    },
  }
}
