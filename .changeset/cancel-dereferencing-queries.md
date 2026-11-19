---
"@lindas/trifid-core": patch
"@lindas/trifid-entity-renderer": patch
"@lindas/trifid-plugin-sparql-proxy": patch
---

Cancel dereferencing queries and response bodies on client disconnects and deadlines. Share a bounded query budget across plugins and stop pending label batches when one fails, instead of dispatching more backend work after a timeout.
