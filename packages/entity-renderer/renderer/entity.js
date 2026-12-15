import { render as renderWebComponent } from '@lit-labs/ssr'
import { DEFAULT_LABEL_PROPERTIES } from '@lindas/rdf-entity-webcomponent/src/builder/entityBuilder.js'
import { getLabel } from '@lindas/rdf-entity-webcomponent/src/builder/labels.js'
import { ns } from '@lindas/rdf-entity-webcomponent/src/namespaces.js'
import rdf from '@lindas/env'
import * as sharedRenderer from '@lindas/rdf-entity-webcomponent'
import { LabelLoader, normalizeLabelProperties } from './labels/labelLoader.js'
import { LabelStore } from './labels/labelStore.js'
import { TrifidResourceDescription } from './web-component/TrifidResourceDescription.js'

const DEFAULTS = {
  compactMode: true,
  technicalCues: true,
  simplifiedMode: false,
  showImages: true,
  labelProperties: DEFAULT_LABEL_PROPERTIES,
  preferredLanguages: ['en', 'fr', 'de', 'it'],
  highlightLanguage: 'en',
  embedBlankNodes: true,
  embedNamedNodes: false,
  embedLists: true,
  debug: false,
  maxLevel: 3,
}

const toBoolean = (val) => {
  if (val === 'false') {
    return false
  }
  if (val === 'true') {
    return true
  }
  return undefined
}

/**
 * Render HTML.
 */
const createEntityRenderer = ({ options = {}, logger, query, requireRowControls = false }) => {
  if (requireRowControls && typeof sharedRenderer.getRowControl !== 'function') {
    throw new Error('collectionPagination requires a release of @lindas/rdf-entity-webcomponent with rowControls support')
  }
  if (options.literalFormatting !== undefined && options.literalFormatting !== null && options.literalFormatting !== false) {
    if (typeof sharedRenderer.validateLiteralFormatting !== 'function') {
      throw new Error('literalFormatting requires a release of @lindas/rdf-entity-webcomponent with literal formatting support')
    }
    sharedRenderer.validateLiteralFormatting(options.literalFormatting)
  }
  const labelProperties = normalizeLabelProperties(options.labelProperties)
  return async (req, { dataset, rewriteResponse, replaceIri, entityRoot, headers, signal, rowControls }) => {
    const currentLanguage = req.query.lang || req.session.get('currentLanguage') || req.session.get('defaultLanguage') || 'en'
    const rendererConfig = { ...DEFAULTS, ...options, labelProperties }
    if (rowControls) rendererConfig.rowControls = rowControls
    // Reuse the host's existing language selection; there is no formatting locale map.
    rendererConfig.locale = currentLanguage

    // Honor parameters in the request
    if (req.query.technicalCues !== undefined) {
      rendererConfig.technicalCues = toBoolean(req.query.technicalCues)
    }

    if (req.query.embedNamedNodes !== undefined) {
      rendererConfig.embedNamedNodes = toBoolean(req.query.embedNamedNodes)
    }

    if (req.query.embedBlankNodes !== undefined) {
      rendererConfig.embedBlankNodes = toBoolean(req.query.embedBlankNodes)
    }

    if (req.query.embedLists !== undefined) {
      rendererConfig.embedLists = toBoolean(req.query.embedLists)
    }

    if (req.query.maxLevel !== undefined) {
      rendererConfig.maxLevel = parseInt(req.query.maxLevel)
    }

    if (req.query.debug !== undefined) {
      rendererConfig.debug = toBoolean(req.query.debug)
    }

    if (req.query.lang) {
      rendererConfig.preferredLanguages = [
        req.query.lang,
        ...rendererConfig.preferredLanguages,
      ]
      try {
        sharedRenderer.createLiteralLanguageFilter({ ...rendererConfig, filterLanguages: true })
      } catch (error) {
        error.statusCode = 400
        throw error
      }
    }
    // Only an explicit URL language filters content; session locale still formats values.
    rendererConfig.filterLanguages = !!req.query.lang

    rendererConfig.highlightLanguage =
      req.query.highlightLanguage ||
      currentLanguage ||
      rendererConfig.preferredLanguages[0]

    if (req.query.compactMode !== undefined) {
      rendererConfig.compactMode = toBoolean(req.query.compactMode)
    }

    if (rendererConfig.compactMode !== undefined) {
      rendererConfig.groupValuesByProperty = rendererConfig.compactMode
      rendererConfig.groupPropertiesByValue = rendererConfig.compactMode
    }

    if (req.query.simplifiedMode !== undefined) {
      rendererConfig.simplifiedMode = toBoolean(req.query.simplifiedMode)
    }

    if (rendererConfig.simplifiedMode) {
      rendererConfig.ignoreProperties = rdf.termSet([
        ns.rdf.type,
        ...DEFAULT_LABEL_PROPERTIES,
      ])
    }

    // rendererConfig.showImages = true

    const term = rdf.namedNode(entityRoot)
    logger?.debug(`Entity root: ${entityRoot}`)
    // logger?.debug(
    //   `Effective renderer config: ${JSON.stringify(rendererConfig, null, 2)}`)
    let foundQuad
    for (const quad of dataset) {
      if (quad.subject.equals(term)) { foundQuad = quad; break }
    }
    const cf = rdf.clownface({ dataset, term: foundQuad ? term : undefined })

    rendererConfig.metadata = {}

    const externalLabels = new LabelStore(rendererConfig)
    // If a labelLoader is configured, try to fetch the labels
    if (options.labelLoader) {
      const labelLoader = new LabelLoader({
        ...options.labelLoader,
        labelProperties,
        query,
        headers,
        signal,
        replaceIri,
        rewriteResponse,
        logger,
      })
      await labelLoader.tryFetchAll(cf, externalLabels)
    }
    rendererConfig.externalLabels = externalLabels

    const resourceWebComponent = TrifidResourceDescription(cf, rendererConfig)
    const stringIterator = renderWebComponent(resourceWebComponent)
    const entityHtml = Array.from(stringIterator).join('')

    const entityLabel = cf.term ? getLabel(cf, rendererConfig)?.value : ''
    const entityUrl = cf.term?.value
    logger?.debug(`Label for term: ${entityUrl}: ${entityLabel}`)

    return {
      entityHtml,
      entityLabel,
      entityUrl,
    }
  }
}

export { createEntityRenderer }
