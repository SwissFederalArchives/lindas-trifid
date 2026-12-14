import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { metrics } from '@opentelemetry/api'
import { parsers } from '@rdfjs/formats-common'
import rdf from '@lindas/env'
import { sparqlSerializeQuadStream, sparqlSupportedTypes, sparqlGetRewriteConfiguration, createRequestAbort } from '@lindas/trifid-core'

import { defaultConfiguration, triplestorePresets } from './lib/config.js'
import { getAcceptHeader } from './lib/headers.js'
import { checkDatasetBaseUrl } from './lib/base.js'
import { streamNTriples } from './lib/streamNTriples.js'
import { loadCollectionPage, supportsCollectionPages, collectionPaginationConfig, collectionStatusQuery, readCollectionStatus } from './lib/collectionPage.js'
import { collectionNavigationTemplate } from './renderer/collectionNavigation.js'

import { createEntityRenderer } from './renderer/entity.js'
import { createMetadataProvider } from './renderer/metadata.js'

const meter = metrics.getMeter('entity-renderer')
const dereferencedCounter = meter.createCounter('sparql_entities_dereferenced_total', {
  description: 'Number of entities dereferenced in total',
})
const redirectedCounter = meter.createCounter('sparql_entities_redirected_total', {
  description: 'Number of entities redirected in total',
})

const currentDir = dirname(fileURLToPath(import.meta.url))

const DEFAULT_ENDPOINT_NAME = 'default'

const replaceIriInQuery = (query, iri) => {
  return query.split('{{iri}}').join(iri)
}

/**
 * Validate redirect URL to prevent open redirect vulnerabilities
 * @param {string} url - The URL to validate
 * @returns {boolean} - True if the URL is safe to redirect to
 */
const isValidRedirectUrl = (url) => {
  try {
    const parsed = new URL(url)
    // Only allow same-origin or whitelisted Swiss government domains
    const allowedHosts = [
      'admin.ch',
      'lindas.admin.ch',
      'ld.admin.ch',
      'test.lindas.admin.ch',
      'int.lindas.admin.ch',
      'schema.ld.admin.ch',
      'culture.ld.admin.ch',
      'energy.ld.admin.ch',
      'education.ld.admin.ch',
      'agriculture.ld.admin.ch',
      'environment.ld.admin.ch',
      'finance.ld.admin.ch',
      'register.ld.admin.ch',
      'politics.ld.admin.ch',
      'health.ld.admin.ch',
      'communication.ld.admin.ch',
      'transport.ld.admin.ch',
      'population.ld.admin.ch',
      'ld.zh.ch',
    ]
    return allowedHosts.some(host => parsed.hostname === host || parsed.hostname.endsWith('.' + host))
  } catch {
    return false
  }
}

const fixContentTypeHeader = (contentType) => {
  return contentType.split(';')[0].trim().toLocaleLowerCase()
}

const factory = async (trifid) => {
  const { render, logger, config, query: querySparql } = trifid

  // Apply triplestore backend preset if specified
  let presetConfig = {}
  const backendName = config.triplestoreBackend
  if (backendName && triplestorePresets[backendName]) {
    presetConfig = triplestorePresets[backendName]
    logger.info(`Using triplestore backend preset: ${backendName}`)
  } else if (backendName) {
    logger.warn(`Unknown triplestore backend preset: ${backendName}, using defaults`)
  }

  // Merge: defaults -> preset -> explicit config
  const mergedConfig = { ...defaultConfiguration, ...presetConfig, ...config }
  const collectionPagination = collectionPaginationConfig(mergedConfig.collectionPagination)
  const collectionStatusQueries = collectionPagination
    ? {
      resource: collectionStatusQuery(mergedConfig.resourceExistsQuery, mergedConfig.resourceGraphQuery, collectionPagination.type),
      container: collectionStatusQuery(mergedConfig.containerExistsQuery, mergedConfig.containerGraphQuery, collectionPagination.type),
    }
    : {}
  const entityRenderer = createEntityRenderer({ options: config, logger, query: querySparql, requireRowControls: Boolean(collectionPagination) })
  const metadataProvider = createMetadataProvider({ options: config })

  const { path, ignorePaths, rewrite: rewriteConfigValue, datasetBaseUrl: datasetBaseUrlValue, allowEndpointSwitch: allowEndpointSwitchConfigValue } = config
  const allowEndpointSwitch = `${allowEndpointSwitchConfigValue}` === 'true'
  const rewriteResults = `${config.rewriteResults}` !== 'false'
  const requestTimeout = Number(config.requestTimeout ?? 0)
  if (!Number.isFinite(requestTimeout) || requestTimeout < 0) throw new Error('requestTimeout must be non-negative')
  const entityTemplatePath = path || `${currentDir}/views/render.hbs`
  const datasetBaseUrls = checkDatasetBaseUrl(logger, datasetBaseUrlValue)

  /**
   * Map of dataset base URLs with their rewrite configuration.
   * @type {Map<string, { rewrite: boolean, replaceIri: (iri: string) => string, iriOrigin: (iri: string) => string, datasetBaseUrl: string }>}
   */
  const dbu = new Map()
  if (datasetBaseUrls.length === 0) {
    dbu.set('default', { rewrite: rewriteConfigValue, replaceIri: (iri) => iri, iriOrigin: (iri) => iri, datasetBaseUrl: '' })
    logger.debug('No datasetBaseUrl provided, no rewriting will be done')
  }
  datasetBaseUrls.forEach((value) => {
    const rewriteConfig = sparqlGetRewriteConfiguration(rewriteConfigValue, value)
    // Just to have all the fields explicitly defined
    const { rewrite: rewriteValue, replaceIri, iriOrigin, datasetBaseUrl } = rewriteConfig
    dbu.set(value, { rewrite: rewriteValue, replaceIri, iriOrigin, datasetBaseUrl })

    logger.debug(`Rewriting is ${rewriteValue ? 'enabled' : 'disabled'} for '${value}' dataset base URL`)
  })

  const additionalRewritesConfig = config.additionalRewrites || []
  if (!Array.isArray(additionalRewritesConfig)) {
    throw new Error('The `additionalRewrites` configuration must be an array')
  }
  const additionalRewrites = additionalRewritesConfig.map((value) => {
    if (typeof value === 'string') {
      return { find: value }
    }
    if (!value || !value.find) {
      throw new Error('Each additional rewrite must have a `find` value')
    }
    return value
  })

  // If `ignorePaths` is not provided or invalid, we configure some defaults values
  let ignoredPaths = ignorePaths
  if (!ignorePaths || !Array.isArray(ignorePaths)) {
    ignoredPaths = ['/query']
  }

  return {
    defaultConfiguration: async () => {
      return {
        methods: ['GET'],
        paths: ['/*'],
      }
    },
    routeHandler: async () => {
      /**
       * Route handler.
       * @param {import('fastify').FastifyRequest & { session: Map<string, any> }} request Request.
       * @param {import('fastify').FastifyReply} reply Reply.
       */
      const handler = async (request, reply, signal) => {
        const query = (sparql, options) => {
          signal.throwIfAborted()
          return querySparql(sparql, { ...options, signal })
        }
        const currentPath = request.url.split('?')[0]
        // Check if it is a path that needs to be ignored (check of type is already done at the load of the plugin)
        if (ignoredPaths.includes(currentPath)) {
          reply.callNotFound()
          return reply
        }

        // Get the endpoint name from the query parameter or from the cookie (if allowed)
        const savedEndpointName = request.cookies.endpointName || DEFAULT_ENDPOINT_NAME
        let endpointName = request.query.endpoint || savedEndpointName
        endpointName = endpointName.replace(/[^a-z0-9-]/gi, '')

        const i18nValue = `${request.session.get('currentLanguage') || 'en'}`.replace(/[^a-z0-9-]/gi, '')

        // To avoid any languge issues, we will forward the i18n cookie to the SPARQL endpoint + add the endpointName cookie
        const queryHeaders = {
          cookie: `i18n=${i18nValue}${allowEndpointSwitch && endpointName !== DEFAULT_ENDPOINT_NAME ? `; endpointName=${endpointName}` : ''}`,
        }

        // Get the expected format from the Accept header or from the `format` query parameter
        const acceptHeader = getAcceptHeader(request)

        // Generate the IRI we expect
        let requestPort = ''
        if (request.port) {
          requestPort = `:${request.port}`
        }
        const fullUrl = `${request.protocol}://${request.hostname}${requestPort}${request.url}`
        const iriUrl = new URL(fullUrl)
        iriUrl.search = ''
        iriUrl.searchParams.forEach((_value, key) => iriUrl.searchParams.delete(key))
        const iriUrlString = iriUrl.toString()

        let iri
        let iriOrigin
        let replaceIri
        let rewriteValue
        let datasetBaseUrl
        let isContainer
        let isCollection
        for (const value of dbu.values()) {
          if (iri !== undefined) {
            break
          }

          const tmpIri = value.replaceIri(iriUrlString)
          const tmpIsContainer = mergedConfig.resourceNoSlash && tmpIri.endsWith('/')
          logger.debug(`IRI value: ${tmpIri}${value.rewriteValue ? ' (rewritten)' : ''} - is container: ${tmpIsContainer ? 'true' : 'false'}`)

          // Check if the IRI exists in the dataset ; if so, use it for the rest of the process
          const askQuery = tmpIsContainer ? mergedConfig.containerExistsQuery : mergedConfig.resourceExistsQuery
          const statusQuery = !sparqlSupportedTypes.includes(acceptHeader) && collectionStatusQueries[tmpIsContainer ? 'container' : 'resource']
          const status = statusQuery
            ? readCollectionStatus(await query(replaceIriInQuery(statusQuery, tmpIri), { select: true, headers: queryHeaders }))
            : { exists: await query(replaceIriInQuery(askQuery, tmpIri), { ask: true, headers: queryHeaders }) }
          const { exists } = status
          if (exists) {
            iriOrigin = value.iriOrigin
            replaceIri = value.replaceIri
            rewriteValue = value.rewrite
            datasetBaseUrl = value.datasetBaseUrl
            isContainer = tmpIsContainer
            isCollection = status.isCollection
            iri = tmpIri
            logger.debug(`IRI found: ${iri}`)
            break
          }
        }

        const rewriteOutput = rewriteValue && rewriteResults
        const rewriteResponse = rewriteOutput
          ? [
            ...additionalRewrites.map(({ find, replace }) => {
              if (!replace) {
                return { find, replace: iriOrigin(iriUrlString) }
              } else {
                return { find, replace }
              }
            }),
            { find: datasetBaseUrl, replace: iriOrigin(iriUrlString) },
          ]
          : []

        // If the IRI is not found, we return a 404
        if (!iri) {
          reply.callNotFound()
          return reply
        }

        try {
          // Check if there is a redirect for the IRI
          if (mergedConfig.followRedirects) {
            const redirect = await query(replaceIriInQuery(mergedConfig.redirectQuery, iri), {
              ask: false,
              select: true, // Force the parsing of the response
              rewriteResponse,
              headers: queryHeaders,
            })
            if (redirect.length > 0) {
              const entityRedirect = redirect[0]
              const { responseCode, location } = entityRedirect
              if (responseCode && location && responseCode.value && location.value) {
                // Validate redirect URL to prevent open redirect attacks
                if (!isValidRedirectUrl(location.value)) {
                  logger.warn(`Blocked unsafe redirect to ${location.value}`)
                  reply.callNotFound()
                  return reply
                }
                logger.debug(`Redirecting <${iri}> to <${location.value}> (HTTP ${responseCode.value})`)
                redirectedCounter.add(1, { response_code: responseCode.value, endpoint_name: endpointName, kind: 'sparql' })
                reply.status(parseInt(responseCode.value, 10)).redirect(location.value)
                return reply
              } else {
                logger.warn('Redirect query did not return the expected results')
              }
            }
          }

          const entityRoot = rewriteOutput ? iri.replace(datasetBaseUrl, iriOrigin(iriUrlString)) : iri
          const describeQuery = isContainer ? mergedConfig.containerGraphQuery : mergedConfig.resourceGraphQuery
          const page = collectionPagination && !sparqlSupportedTypes.includes(acceptHeader) && supportsCollectionPages(describeQuery)
            ? await loadCollectionPage({ ...collectionPagination, query, iri, entityRoot, request, headers: queryHeaders, rewriteResponse, isCollection })
            : null
          let dataset
          if (page) {
            dataset = page.dataset
          } else {
            // Get the entity from the dataset
            const entity = await query(replaceIriInQuery(describeQuery, iri), {
              ask: false,
              rewriteResponse,
              headers: {
                ...queryHeaders,
                accept: 'application/n-quads',
              },
            })
            const entityContentType = entity.contentType || 'application/n-triples'
            const entityStream = entity.response
            if (!entityStream) {
              reply.callNotFound()
              return reply
            }

            // Make sure the Content-Type is lower case and without parameters (e.g. charset)
            const fixedContentType = fixContentTypeHeader(entityContentType)
            const quadStream = parsers.import(fixedContentType, entityStream)

            // N-Triples can be sent as it arrives. Importing the complete graph and
            // collecting a complete string defeats backpressure for large sets.
            if (acceptHeader === 'application/n-triples') {
              const download = streamNTriples(entityStream, quadStream, signal)
              download.once('end', () => dereferencedCounter.add(1, { format: acceptHeader, endpoint_name: endpointName }))
              reply.type(acceptHeader).send(download)
              return reply
            }

            // Load into dataset first (needed for enrichment)
            dataset = await rdf.dataset().import(quadStream)

            // For RDF serialization formats, serialize the (filtered) dataset directly
            if (sparqlSupportedTypes.includes(acceptHeader)) {
              dereferencedCounter.add(1, { format: acceptHeader, endpoint_name: endpointName })
              const serialized = await sparqlSerializeQuadStream(dataset.toStream(), acceptHeader)
              reply.type(acceptHeader).send(serialized)
              return reply
            }
          }

          // Enrich dataset with named graph information if enabled (needed for GraphDB)
          if (!page && mergedConfig.enrichWithNamedGraph && dataset.size > 0) {
            // Check if all quads are in the default graph
            const hasOnlyDefaultGraph = [...dataset].every(quad => quad.graph.termType === 'DefaultGraph')
            if (hasOnlyDefaultGraph) {
              try {
                const graphQuery = replaceIriInQuery(mergedConfig.namedGraphQuery, iri)
                const graphResult = await query(graphQuery, {
                  ask: false,
                  select: true, // Parse the SELECT response directly
                  rewriteResponse, // Use same rewrite config as main query so IRIs match
                  headers: queryHeaders,
                })

                // graphResult is an array of bindings with ?p ?o ?g
                // Build a map of (p, o) -> graph for lookup
                // We use p|o as key since subject is known (the requested IRI) and may be rewritten
                const tripleToGraph = new Map()
                // Also track predicate-only keys for blank node objects (IDs differ between queries)
                const predicateToGraph = new Map()
                let fallbackGraph = null // For blank node triples not in the query result
                for (const binding of (graphResult || [])) {
                  if (binding.p?.value && binding.g?.value) {
                    const graphValue = binding.g.value
                    // Use first graph as fallback for nested blank nodes
                    if (!fallbackGraph) {
                      fallbackGraph = graphValue
                    }
                    if (binding.o?.value) {
                      // Full key: p|o for exact matching
                      const key = `${binding.p.value}|${binding.o.value}`
                      if (!tripleToGraph.has(key)) {
                        tripleToGraph.set(key, graphValue)
                      }
                      // For blank node objects, also store by predicate only
                      // (blank node IDs differ between DESCRIBE and SELECT results in GraphDB)
                      if (binding.o.type === 'bnode' && !predicateToGraph.has(binding.p.value)) {
                        predicateToGraph.set(binding.p.value, graphValue)
                      }
                    }
                  }
                }

                if (tripleToGraph.size > 0 || fallbackGraph) {
                  const enrichedDataset = rdf.dataset()
                  let enrichedCount = 0
                  for (const quad of dataset) {
                    let graphUri = null

                    // Try full key first: p|o (for IRI subjects/objects)
                    const key = `${quad.predicate.value}|${quad.object.value}`
                    graphUri = tripleToGraph.get(key)

                    // For blank node objects, try predicate-only key
                    // (blank node IDs differ between DESCRIBE and SELECT in GraphDB)
                    if (!graphUri && quad.object.termType === 'BlankNode') {
                      graphUri = predicateToGraph.get(quad.predicate.value)
                    }

                    // For any quad not yet matched (including blank node subjects from CBD),
                    // use fallback graph - this handles nested blank nodes from DESCRIBE
                    if (!graphUri && fallbackGraph) {
                      graphUri = fallbackGraph
                    }

                    if (graphUri) {
                      enrichedDataset.add(rdf.quad(quad.subject, quad.predicate, quad.object, rdf.namedNode(graphUri)))
                      enrichedCount++
                    } else {
                      // Keep quad in default graph if no mapping found
                      enrichedDataset.add(quad)
                    }
                  }
                  dataset = enrichedDataset
                  logger.debug(`Enriched ${enrichedCount}/${dataset.size} quads with named graph info`)
                }
              } catch (err) {
                if (signal.aborted || err.statusCode === 503) throw err
                logger.warn(`Failed to enrich dataset with named graph: ${err.message}`)
              }
            }
          }

          if (mergedConfig.enableSchemaUrlRedirect && acceptHeader === 'text/html') {
            const disabledSchemaUrlRedirect =
              request.headers['x-disable-schema-url-redirect'] === 'true' ||
              request.query.disableSchemaUrlRedirect === 'true'

            // Get all triples that have a schema:URL property with value of type xsd:anyURI
            const urls = []
            const entityRoot = rewriteOutput ? iriUrlString : iri
            dataset.match(entityRoot, rdf.ns.schema.URL)
              .filter(({ object }) => ['xsd:anyURI', rdf.ns.xsd.anyURI.value].includes(object?.datatype?.value))
              .map(({ object }) => urls.push(object.value))
            if (!disabledSchemaUrlRedirect && urls.length > 0) {
              const redirectUrl = urls[0]
              // Validate redirect URL to prevent open redirect attacks
              if (!isValidRedirectUrl(redirectUrl)) {
                logger.warn(`Blocked unsafe schema:URL redirect to ${redirectUrl}`)
                // Continue with normal rendering instead of blocking
              } else {
                logger.debug(`Redirecting to ${redirectUrl}`)
                redirectedCounter.add(1, { response_code: 302, endpoint_name: endpointName, kind: 'schema_url' })
                reply.redirect(redirectUrl)
                return reply
              }
            }
          }

          const { entityHtml, entityLabel, entityUrl } = await entityRenderer(
            request,
            {
              dataset,
              rewriteResponse,
              // Canonical result terms must be queried unchanged, including other namespaces.
              replaceIri: rewriteOutput ? replaceIri : (value) => value,
              headers: queryHeaders,
              signal,
              entityRoot,
              rowControls: page
                ? [{
                  subject: rdf.namedNode(entityRoot),
                  predicate: rdf.namedNode(page.pagination.property),
                  render: () => collectionNavigationTemplate(page.pagination),
                }]
                : undefined,
            },
          )
          signal.throwIfAborted()
          const metadata = page ? {} : await metadataProvider(request, { dataset })
          const jsonldSerialized = page ? '' : await sparqlSerializeQuadStream(dataset.toStream(), 'application/ld+json')

          dereferencedCounter.add(1, { format: 'text/html', endpoint_name: endpointName })
          reply.type('text/html').send(await render(request, entityTemplatePath, {
            dataset: entityHtml,
            entityLabel,
            entityUrl,
            metadata,
            pagination: page?.pagination,
            jsonld: jsonldSerialized,
            config,
          }))
        } catch (e) {
          if (e.statusCode === 400) return reply.status(400).send(e.message)
          if (signal.aborted || e.name === 'TimeoutError' || e.statusCode === 503) throw e
          logger.error(e)
          reply.callNotFound()
          return reply
        }

        return reply
      }
      return async (request, reply) => {
        const scope = createRequestAbort(request, reply, requestTimeout)
        try {
          scope.signal.throwIfAborted()
          return await handler(request, reply, scope.signal)
        } catch (error) {
          const reason = scope.signal.reason || error
          if (reason.name === 'AbortError' || reply.raw?.destroyed) {
            reply.hijack?.()
            return
          }
          const status = reason.statusCode || 502
          if (status >= 500) logger.warn(`Dereferencing failed: ${reason.message}`)
          return reply.status(status).send(status === 504 ? 'Dereferencing timed out' : 'SPARQL service unavailable')
        } finally {
          scope.dispose()
        }
      }
    },
  }
}

export default factory
