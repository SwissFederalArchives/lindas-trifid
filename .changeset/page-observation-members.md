---
"@lindas/trifid-core": patch
"@lindas/trifid-entity-renderer": patch
---

Add opt-in RDF collection pagination with configurable type, membership predicate
and page size, instead of describing and rendering every membership triple. Keep every member accessible and offer a
complete streamed N-Triples download. Preserve canonical and preview namespace
handling, endpoint selection, redirects, deadlines and disconnect cancellation.
Combine standard HTML existence/type checks to avoid an extra request for ordinary
resources, and order member IRIs directly to reduce GraphDB sorting overhead.

Reduce label loading allocations with a request-scoped label snapshot and use
POST for label batches through the core SPARQL client.
