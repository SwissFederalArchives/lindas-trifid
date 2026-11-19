# Trifid Core

<img src="https://cdn.rawgit.com/zazuko/trifid/main/logo.svg" width="140px" height="140px" align="right" alt="Trifid Logo"/>

Just the core parts of Trifid (plugin loader, config handler, ...).
This package doesn't contain any handlers (SPARQL, file system, ...).

If you want a out of the box solution check [`trifid`](https://www.npmjs.com/package/trifid/).


### Query concurrency and cancellation

`globals.queryConcurrency` limits simultaneous plugin SPARQL queries across one
Trifid instance (default: `8`). All host-specific entity renderers share it.
Graph queries retain their slot until the response body ends or closes. Waiting
work is bounded to eight times the active limit; excess work fails with HTTP 503.
The limit is per process, not a cluster-wide GraphDB execution limit. Remote query
cancellation can lag transport cancellation across HTTP hops.

Core provides `request.signal` to plugins. Forward it to downstream `fetch` calls
and pass `{ signal }` when using the plugin `query` function. It aborts on client
disconnect and is cleaned up after a normal response. It does not set a deadline
for arbitrary SPARQL endpoint requests.
