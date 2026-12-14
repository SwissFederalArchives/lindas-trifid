---
"@lindas/trifid-entity-renderer": minor
---

Forward Trifid's existing selected language to the shared literal formatters,
including the lang query override. Validate opt-in formatting configuration and
reject older shared-component releases that do not support it. Requires the
shared component @lindas/rdf-entity-webcomponent 4.8.0, now included in the dependency
range and lockfile.
