import { html } from 'lit'
import { render } from '@lit-labs/ssr'

/** Keep the same navigation in both the stock and application-specific layouts. */
export const collectionNavigation = page => Array.from(render(html`
  <section class="collection-pagination" aria-label="Collection navigation">
    <p>Collection overview: ${page.count} members shown on this page.</p>
    <p>This overview shows direct collection metadata. Nested metadata and all members
      are available in the <a href="${page.download}">complete N-Triples description</a>.</p>
    <nav aria-label="Collection pages">
      <a href="${page.first}">First page</a>
      ${page.previous ? html`<a href="${page.previous}" rel="prev">Previous page</a>` : ''}
      ${page.next ? html`<a href="${page.next}" rel="next">Next page</a>` : ''}
    </nav>
  </section>
`)).join('')
