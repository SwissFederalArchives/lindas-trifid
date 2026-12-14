---
"@lindas/trifid-entity-renderer": patch
---

Use the configured label properties for external label batches, including
`rdfs:label` fallback when `schema:name` is absent. Preserve the existing property,
language and local-label precedence without additional per-term queries. Avoid
external lookups for terms that already have a usable local label.
