import { html, nothing } from 'lit'
import { render } from '@lit-labs/ssr'

const position = page => {
  if (!page.count) return html`No items`
  if (page.number === undefined) return html`${page.count} shown`
  if (page.number === 1 && !page.previous && !page.next) return html`${page.count} ${page.count === 1 ? 'item' : 'items'}`
  return html`<span>Page ${page.number}</span><span>${page.count === 1 ? html`Item ${page.start}` : html`Items ${page.start}–${page.end}`}</span>`
}

/** Shared by the stock and application-specific layouts. */
export const collectionNavigationTemplate = page => {
  const hasPages = Boolean(page.previous || page.next)
  return html`
  <style>
    .collection-pagination {
      display: flex;
      justify-content: flex-end;
      gap: .5rem;
      margin: 1rem 0;
    }
    .row-controls .collection-pagination {
      margin: 0 0 .5rem;
    }
    .row-controls + .value {
      margin: 0;
    }
    .collection-pagination a, .collection-pagination [aria-hidden] {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 2.75rem;
      min-height: 2.75rem;
      flex-shrink: 0;
      border: 1px solid #c7c7c7;
      border-radius: .2rem;
      font-size: 1.5rem;
      text-decoration: none;
    }
    .collection-pagination [aria-hidden] { opacity: .35; }
    .collection-pagination-count {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-direction: column;
      min-width: 0;
      padding: 0 .25rem;
      font-size: .875rem;
      text-align: center;
      overflow-wrap: anywhere;
    }
    .collection-pagination a:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: 3px;
    }
  </style>
  <nav class="collection-pagination" aria-label="Collection pages">
    ${hasPages ? (page.previous ? html`<a href="${page.previous}" rel="prev" aria-label="Previous page" title="Previous page">‹</a>` : html`<span aria-hidden="true">‹</span>`) : nothing}
    <span class="collection-pagination-count">${position(page)}</span>
    ${hasPages ? (page.next ? html`<a href="${page.next}" rel="next" aria-label="Next page" title="Next page">›</a>` : html`<span aria-hidden="true">›</span>`) : nothing}
  </nav>
`
}

export const collectionNavigation = page => Array.from(render(collectionNavigationTemplate(page))).join('')
