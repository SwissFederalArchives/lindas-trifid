# Trifid Core

<img src="https://cdn.rawgit.com/zazuko/trifid/main/logo.svg" width="140px" height="140px" align="right" alt="Trifid Logo"/>

Just the core parts of Trifid (plugin loader, config handler, ...).
This package doesn't contain any handlers (SPARQL, file system, ...).

If you want a out of the box solution check [`trifid`](https://www.npmjs.com/package/trifid/).


### Query cancellation

Core provides `request.trifidSignal` to plugins. This namespaced property does
not overwrite Fastify’s native, read-only `request.signal`. Forward it to downstream `fetch` calls
and pass `{ signal }` when using the plugin `query` function. It aborts on client
disconnect and is cleaned up after a normal response. It does not set a deadline
or a shared concurrency limit for arbitrary plugin SPARQL queries. Returned graph
streams must still be consumed or destroyed by their caller.

Renderer label work uses a fixed number of workers per request. A failed batch
cancels its siblings and prevents later batches from starting. No instance-wide
queue delays unrelated plugins or consumes label execution deadlines. Remote
query cancellation can lag transport cancellation across HTTP hops.

### Query HTTP operation

The plugin `query` options accept the underlying SPARQL client's `operation`:
`get`, `postUrlencoded` or `postDirect`. The default remains GET. Explicit
operations apply to ASK, SELECT and graph queries, including signal-enabled
calls, while retaining configured headers. The entity renderer uses POST for
label batches to avoid placing large VALUES lists in request URLs.
