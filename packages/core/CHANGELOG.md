# trifid-core

## 7.1.9

### Patch Changes

- 560d7fa: Update @fastify/compress to 8.3.1, including a fix for compression streams closing prematurely.
- d1ee4aa: Update sparql-http-client to 3.1.0, adding support for standard graph-selection and URL parameters in the client.

## 7.1.8

### Patch Changes

- c5d3a0f: Add opt-in RDF collection pagination with configurable type, membership predicate
  and page size, instead of describing and rendering every membership triple. Keep every member accessible and offer a
  complete streamed N-Triples download. Preserve canonical and preview namespace
  handling, endpoint selection, redirects, deadlines and disconnect cancellation.
  Combine standard HTML existence/type checks to avoid an extra request for ordinary
  resources, and order member IRIs directly to reduce GraphDB sorting overhead.
  
  Reduce label loading allocations with a request-scoped label snapshot and use
  POST for label batches through the core SPARQL client.

## 7.1.7

### Patch Changes

- c4feb8d: Cancel dereferencing queries and response bodies on client disconnects and deadlines. Stop pending label batches and cancel active siblings when one fails, instead of dispatching more backend work after a timeout. Preserve existing scheduling for unrelated plugin queries; no shared instance-wide query queue is added.

  Overall dereferencing deadlines are opt-in (`requestTimeout`, default `0`), preserving existing backend/proxy timeouts. Client disconnect and per-label timeout cancellation remain enabled.

  Expose request cancellation as `request.trifidSignal` without decorating or assigning Fastify’s native `request.signal`.

- 392b3e2: Update the bundled Roboto font assets to 5.3.0.
- 4f7cc23: Update Lodash to 4.18.1, including security fixes and corrected modular builds.
- 61467bf: Update AJV to 8.20.0 for configuration validation, including security fixes.

## 7.1.6

### Patch Changes

- 57ae0a8: Update pino-pretty to 13.1.2 to fix ESM color support and log object colorization.
- b847746: Update Fastify from 5.6.1 to 5.12.8.

## 7.1.5

### Patch Changes

- 546a6b6: Update OpenTelemetry auto-instrumentation and align the SDK and exporters with the 0.222 release line to use the fixed HTTP instrumentation.

## 7.1.4

### Patch Changes

- a501cef: Update Handlebars to 4.7.10 to include security fixes in template compilation and rendering.

## 7.1.3

### Patch Changes

- b45976a: Update the OpenTelemetry trace exporter and include the SPEX endpoint configuration fix.

## 6.1.1

### Patch Changes

- Refactor `nodeCompatibleFetch` to use Proxy-based wrapper for full Response interface compatibility.
  The previous implementation returned a custom object which caused TypeScript errors.
  The Proxy approach maintains all Response methods/properties while only overriding the body getter.

## 6.1.0

### Minor Changes

- Add `nodeCompatibleFetch` utility for SPARQL client compatibility with brotli compression.

  This wrapper uses native Node.js fetch (which properly handles brotli/gzip/deflate) and converts
  Web ReadableStream responses to Node.js Readable streams for compatibility with sparql-http-client.

  node-fetch v3.x has known brotli decompression bugs that cause "Decompression failed" errors
  when receiving brotli-compressed responses from SPARQL endpoints. Using native fetch resolves this.

  Usage:

  ```javascript
  import { nodeCompatibleFetch } from "@lindas/trifid-core";
  import ParsingClient from "sparql-http-client/ParsingClient.js";

  const client = new ParsingClient({
    endpointUrl: "https://example.org/sparql",
    fetch: nodeCompatibleFetch,
  });
  ```

## 6.0.1

### Patch Changes

- 48d1042: Republish all lindas-trifid packages to npm with LINDAS namespace

## 6.0.0

### Major Changes

- 732a9b5: Rename packages to LINDAS namespace and remove Zazuko branding

  Remove all references to Zazuko and rebrand all packages under the LINDAS/Swiss Federal Archives namespace. This allows the fork to be published to npm independently and clearly indicates these are the LINDAS customizations of Trifid, not the original Zazuko packages.

  Package name changes:

  - trifid → lindas-trifid
  - trifid-core → lindas-trifid-core
  - trifid-handler-fetch → lindas-trifid-handler-fetch
  - trifid-plugin-_ → lindas-trifid-plugin-_
  - @zazuko/trifid-_ → lindas-trifid-_

  Author updated to: Swiss Federal Archives / Lindas

## 5.3.1

### Patch Changes

- b3137cd: Include `otel.js` which was missing if using the npm module directly.

## 5.3.0

### Minor Changes

- c1b8591: Export OpenTelemetry metrics

### Patch Changes

- e124f78: Use default environment variables to configure OpenTelemetry

## 5.2.0

### Minor Changes

- 7d21f77: Add OpenTelemetry support.

  Just start Trifid with the `OTEL_EXPORTER_OTLP_ENDPOINT` environment variable set to your OpenTelemetry endpoint, like `https://example.com/v1/traces`.

## 5.1.2

### Patch Changes

- 98fee3a: Upgrade `@fastify/compress` to 8.1.0 so that it supports zstd

## 5.1.1

### Patch Changes

- 51abb95: Bump `@fastify/cors` from 10.0.2 to 11.0.0.
  This only adds CORS headers on `GET`, `POST` and `HEAD` methods.

## 5.1.0

### Minor Changes

- 007e201: Upgrade Fastify to v5.

### Patch Changes

- 080f5d8: Harmonize author and keywords fields
- a97a6a0: Use Apache 2.0 license

## 5.0.2

### Patch Changes

- b26b6e9: Add support for turtle compression

## 5.0.1

### Patch Changes

- 76c0832: Add compression support for additional content-types: n-triples, n-quads, trig and JSON SPARQL results.

## 5.0.0

### Major Changes

- 1cafa55: Support for compression by default.

  This change is considered as a breaking change as the `routeHandler` now needs to return the `reply` object in order to be compatible with the support for compression. This is necessary to allow the server to handle the compression of the response.

  Before migrating, make sure to update your custom plugins and upgrade all plugins to the latest version.

### Patch Changes

- 1cafa55: Return `reply` in the `routeHandler`, in order to be compatible with the support for compression.

## 4.1.0

### Minor Changes

- 27d3bc1: Introduce a `server.logFormat` configuration option, to either output JSON or pretty-formated logs.

## 4.0.7

### Patch Changes

- b03bdb5: Fix support of root path for the static plugin.
- eff233a: Export `getListenerURL` function that can be used for any test case for example.

## 4.0.6

### Patch Changes

- 2346a1c: Bump `pino` from 8.20.0 to 9.1.0

## 4.0.5

### Patch Changes

- 009d545: Upgrade `sparql-http-client` to v3.0.0

## 4.0.4

### Patch Changes

- 46e7670: Add support for `application/sparql-query` content type

## 4.0.3

### Patch Changes

- 2a6b31f: Add a `server.options` field to configure the Fastify instance with extra fields.

  Here is a list of all supported options: https://fastify.dev/docs/latest/Reference/Server/#factory

- 2a6b31f: Remove old `server.express` configuration field, which was deprecated.

## 4.0.2

### Patch Changes

- 3f2271d: Allow to send custom headers to a SPARQL endpoint using the `query` function

## 4.0.1

### Patch Changes

- 6667f40: The locals plugins should use the cookies path set as `/`.

## 4.0.0

### Major Changes

- e8faa76: The `render` function requires the request as first argument.

## 3.0.0

### Major Changes

- 849fa3d: Health check is now exposed at `/healthz` instead of `/health`
- 4b515f8: Use 'plugins' instead of 'middlewares'
- 849fa3d: Trifid Plugins should return an object:

  ```js
  /** @type {import('trifid-core/types/index.js').TrifidPlugin} */
  const factory = async (trifid) => {
    return {
      defaultConfiguration: async () => {
        return {
          methods: ["GET"],
          paths: ["/hello"],
          // ...
        };
      },
      routeHandler: async () => {
        /**
         * Route handler.
         * @param {import('fastify').FastifyRequest} _request Request.
         * @param {import('fastify').FastifyReply} reply Reply.
         */
        const handler = async (_request, reply) => {
          reply.send("Hello, world!");
        };
        return handler;
      },
    };
  };

  export default factory;
  ```

  The factory should also be a promise.

  Previously, the factory was a function that returned an Express middleware.
  Since the move to Fastify, we are now returning an object with two methods: `defaultConfiguration` and `routeHandler`.
  The `routeHandler` method should return a route handler function.
  The `defaultConfiguration` method should return the default configuration for the plugin.
  This allows the user to use the plugin with the default configuration or to override it.
  This can be useful to simplify the Trifid configuration files.

- d9963cd: Remove the `rewrite` middleware

### Minor Changes

- a454dbb: Expose a `query` function that can be used in all plugins to perform a SPARQL query
- 1dd9ae7: Allow listening on a random port by using port `0`.

### Patch Changes

- 3ab5eb3: Add support for JSON-encoded and URL-encoded bodies by default
- 69d6ad0: Improve included TypeScript types.

## 2.7.1

### Patch Changes

- 371f4f8: Do not display a body in case of errors.
  This is not possible without breaking components that are using hijackresponse for now.

## 2.7.0

### Minor Changes

- a94543c: Improve types in general.

  `trifid.start` now returns a `Promise<import('http').Server>` instead of `void`.
  This allows to wait for the server to be ready before doing anything else.

- 552ecf9: The errors middleware is now returning the description of the status code in the body.

## 2.6.3

### Patch Changes

- cb227a3: Use toString method to convert IRI URL into a string
- 141786b: Upgrade dependencies

## 2.6.2

### Patch Changes

- 735bf99: Import trifid-core into trifid mono-repo.

## 2.6.1

### Patch Changes

- 42a309f: Upgrade yaml to 2.2.2
- 42a309f: Upgrade some dev dependencies
- 42a309f: Upgrade pino to 8.14.1
- 42a309f: Upgrade commander to 10.0.1

## 2.6.0

### Minor Changes

- 6b895c8: Publish lock file and upgrade some dependencies

## 2.5.6

### Patch Changes

- 19979b7: Have more open CORS policy
