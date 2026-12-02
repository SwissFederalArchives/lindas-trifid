---
"@lindas/trifid-core": patch
"@lindas/trifid-entity-renderer": patch
"@lindas/trifid-plugin-sparql-proxy": patch
---

Cancel dereferencing queries and response bodies on client disconnects and deadlines. Stop pending label batches and cancel active siblings when one fails, instead of dispatching more backend work after a timeout. Preserve existing scheduling for unrelated plugin queries; no shared instance-wide query queue is added.

Overall dereferencing deadlines are opt-in (`requestTimeout`, default `0`), preserving existing backend/proxy timeouts. Client disconnect and per-label timeout cancellation remain enabled.

Expose request cancellation as `request.trifidSignal` without decorating or assigning Fastify’s native `request.signal`.
