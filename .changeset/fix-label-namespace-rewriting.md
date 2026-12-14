---
"@lindas/trifid-entity-renderer": patch
---

Reverse only the current page's namespace mapping when looking up labels for
rewritten HTML. Preserve unrelated IRIs and fragments instead of moving linked
resources into the page's namespace. Resource routing and RDF export policies
remain unchanged.
