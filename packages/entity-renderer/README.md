# Trifid plugin to render entities

## Quick start

Install this Trifid plugin using:

```sh
npm install @lindas/trifid-entity-renderer
```

And then add in the `config.yaml` file the following part:

```yaml
plugins:
  # […]
  entity-renderer:
    module: "@lindas/trifid-entity-renderer"
    config:
      # ignore some specific paths
      ignorePaths:
        - /query
```

## Define your own css/template

Specify the path where the handlebars template is located:

```yaml
plugins:
  # […]
  entity-renderer:
    module: "@lindas/trifid-entity-renderer"
    config:
      path: file:./some-path/your-template.hbs
```

## Rendering options

Under the hood, this plugin uses [rdf-entity-webcomponent](https://github.com/zazuko/rdf-entity-webcomponent), that accepts the same configuration options.

Add any of these options under the config section:

```yaml
plugins:
  # […]
  entity-renderer:
    module: "@lindas/trifid-entity-renderer"
    config:
      compactMode: false
      technicalCues: true
      embedNamedNodes: false
```

### Label properties and fallback

The ordered `labelProperties` list controls both labels already present in the
resource description and external label lookups. Its default remains the shared
component's list: `foaf:name`, `skos:prefLabel`, `schema:name`, then `rdfs:label`.
Consequently, a linked resource with only `rdfs:label` receives its human-readable
name without replacing a preferred `schema:name` when both are available.

Configure absolute property IRIs under the entity renderer, for example:

```yaml
config:
  labelProperties:
    - http://schema.org/name
    - http://www.w3.org/2000/01/rdf-schema#label
  labelLoader:
    chunkSize: 30
    concurrency: 2
```

IRI strings and RDF/JS named nodes are accepted; an empty list disables label
selection/lookups. Invalid property IRIs fail when the renderer is created.
External labels are fetched from named graphs in one bounded query per batch,
with the same namespace restrictions, timeout, cancellation and POST transport
as before. Their actual predicates and languages are retained for the existing
selector. Local labels keep precedence; no cross-request cache is introduced and
RDF representations are unchanged.

## Rewriting

You can configure if the plugin needs to perform any rewriting on the result to the SPARQL queries.

You can use the following configuration option `rewrite` and set it to one of those value:

- `auto` (default value): if the `datasetBaseUrl` configuration value is defined (globally or at the scope of this plugin), then it will behaves as if the value was set to `true`, else like `false`
- `true`: rewrite the result of the SPARQL queries by replacing the `datasetBaseUrl` value with the current domain.
- `false`: this will disable the rewriting mechanism. This is useful if your triples are already matching the domain name where your Trifid instance is deployed.

`rewriteResults` controls the response side of preview rewriting (#243). Its
default is `true`, preserving the existing environment-prefixed results. Set it
to `false` to keep stored canonical RDF identifiers while retaining request
namespace mapping. This is an optional response policy, not required for #249.

```yaml
config:
  rewrite: true
  rewriteResults: true # existing preview behavior; false preserves canonical results
  datasetBaseUrl: https://energy.ld.admin.ch/
```

When disabled, HTML roots, labels, graph metadata and redirect targets follow
canonical identity too, and `additionalRewrites` are not applied to responses.
Canonical HTML links may open the canonical public site. The option has no effect
when `rewrite: false`. Namespace isolation still requires exact canonical lookup
or one dataset base per explicitly mapped environment host.

## Follow redirects

Using SPARQL it is possible to define some redirects.
This plugin can follow those redirects and render the final resource, if the `followRedirects` configuration option is set to `true`.

The default value is `false`.

```yaml
plugins:
  # […]
  entity-renderer:
    module: "@lindas/trifid-entity-renderer"
    config:
      followRedirects: true
      redirectQuery: "…" # Select query used to get the redirect target ; needs to return a row with `?responseCode` and `?location` bindings.
```

The default redirect query supports `http://www.w3.org/2011/http#` and `http://www.w3.org/2006/http#` prefixes.

## Triplestore Backend Switching

This plugin supports switching between different triplestore backends (Stardog and GraphDB) via configuration or environment variable.

### Using Presets

Set the `triplestoreBackend` option to use a preset configuration:

```yaml
plugins:
  entity-renderer:
    module: "@lindas/trifid-entity-renderer"
    config:
      triplestoreBackend: env:TRIPLESTORE_BACKEND  # or 'stardog' or 'graphdb'
```

Available presets:

- **stardog** (default behavior): Uses CBD pragma for DESCRIBE queries, standard Stardog behavior
- **graphdb**: Uses outgoing-only DESCRIBE via `FROM <http://www.ontotext.com/describe/outgoing>`, enriches with named graph information

### Individual Options

You can also configure individual options for fine-grained control:

- `enrichWithNamedGraph`: Fetch and enrich named graph information for endpoints that don't return it in DESCRIBE (default: `false`)
- `namedGraphQuery`: Custom query for fetching named graph information (default: `SELECT ?p ?o ?g WHERE { GRAPH ?g { <{{iri}}> ?p ?o } }`)

Example for GraphDB compatibility without using the preset:

```yaml
plugins:
  entity-renderer:
    module: "@lindas/trifid-entity-renderer"
    config:
      enrichWithNamedGraph: true
      resourceExistsQuery: "ASK { GRAPH ?g { <{{iri}}> ?p ?o } }"
      resourceGraphQuery: "DESCRIBE <{{iri}}> FROM <http://www.ontotext.com/describe/outgoing>"
```

## Other configuration options

- `resourceExistsQuery`: The `ASK` query to check whether the resources exists or not
- `resourceGraphQuery`: The query to fetch the actual triples of the resource
- `containerExistsQuery`: The `ASK` query to check whether the container exists or not
- `containerGraphQuery`: The query to fetch the actual triples of the container
- `resourceNoSlash`: The handler will also check if there is a resource with a URL ending with a slash before running the container logic.
  Set this option to true to disable the resource exists query.
  Useful if you know there are no triples with container URLs.
- `additionalRewrites`: An array of additional rewrite rules, in case the default rewriting is enabled but it not enough.
  Each rule is either a string or an object with the following properties:
  - `find`: the string to find
  - `replace`: the string to replace with (optional, the default value will be the current hostname)
- `enableSchemaUrlRedirect`: If set to `true`, the plugin will perform a redirect if the URI contains a `schema:URL` predicate pointing to a resource of type `xsd:anyURI`.
  The default value is `false`.
  If enabled, the user can still disable this behavior by either:
  - setting the `disableSchemaUrlRedirect` query parameter to `true`
  - setting the `x-disable-schema-url-redirect` header to `true`
- `allowEndpointSwitch`: If set to `true`, the plugin will allow the user to switch the endpoint by setting the `endpoint` query parameter.
  This will inject a `endpointName` cookie while querying the SPARQL endpoint and is meant to be used with the `sparql-proxy` Trifid plugin.
  The default value is `false`.
  This option is experimental and might change or be removed in the future.
- `enrichWithNamedGraph`: If set to `true`, the plugin will perform an additional SPARQL query to fetch the named graph(s) containing the resource and enrich the dataset with this information.
  This is useful when using SPARQL endpoints (like GraphDB) that don't return graph information in DESCRIBE queries.
  The default value is `false`.
- `namedGraphQuery`: The SELECT query used to fetch the named graph(s) containing the resource.
  The default query is `SELECT DISTINCT ?g WHERE { GRAPH ?g { <{{iri}}> ?p ?o } }`.

## Run an example instance

```sh
npm run example-instance
```

And go to http://localhost:3000/ to see the result.


### Literal formatting

`literalFormatting` enables the shared component's generic literal formatters when
configured as an object; it is disabled by default. Configure it under `globals`
to share rules with every namespace renderer:

```yaml
globals:
  literalFormatting:
    timeZone: UTC
    properties:
      https://example.org/identifier:
        renderer: identifier
    datatypes:
      https://example.org/Missing:
        renderer: missingValue
```

Built-in XSD date/dateTime, numeric and boolean rules come from the shared
`@lindas/rdf-entity-webcomponent` package. Property rules override datatype rules;
`false` disables a rule or the whole feature. The library keeps unknown/invalid
values raw, preserves numeric precision by default and renders identifiers in
monospace. It does not modify the RDF dataset or RDF representations.

The existing selected Trifid language is forwarded directly as the formatting
locale, including `?lang=...`. `?highlightLanguage` affects label highlighting;
it does not independently change the formatting locale. No locale map or new
locale selector is introduced. Formatting performs no SPARQL queries. Intl helpers
are reused within a render without caching RDF data between requests.

This option requires `@lindas/rdf-entity-webcomponent` 4.8.0 or later, included in
this package's dependency and lockfile. Startup rejects an unsupported library
when the option is enabled. Geometry rendering is excluded.

### Request deadlines

`requestTimeout` optionally limits an entire dereference, in milliseconds.
The default is `0` (no additional Trifid deadline), preserving backend/proxy
timeouts. Set a positive value only when an explicit overall budget is wanted;
zero disables it. For example, a GraphDB three-minute query limit is not a
three-minute budget for an HTML page, which may issue several queries.
Client disconnects and deadlines cancel downstream queries and response bodies.
The label loader's existing `timeout` aborts an individual dispatched batch;
the first failed batch aborts its siblings and prevents later batches from
starting. Label timeout failures return HTTP 504, rather than a misleading
missing-resource response. Healthy requests still fetch all label batches.

The fixed worker count is per request, configured by `labelLoader.concurrency`.
There is no shared core query queue or new `globals.queryConcurrency` setting.
This does not bound total concurrent requests, graph sizes, or synchronous HTML
rendering; those require separate capacity controls and memory improvements.

### Collection pagination

Pagination is opt-in and does not assume a domain vocabulary. Configure the RDF
collection class, its forward membership predicate and the page size. For example,
share a model between all namespace renderers using globals:

```yaml
globals:
  collectionPagination:
    type: https://example.org/Collection
    membershipPredicate: https://example.org/member
    pageSize: 100
```

The same object can be configured under an individual entity renderer's `config`.
A renderer can override shared settings, for example just `pageSize`, or disable
pagination with `collectionPagination: false`. If no rule is configured, ordinary
resource rendering applies and no collection classification query is issued.
`type` and `membershipPredicate` must be absolute RDF IRIs. `pageSize` is a positive
integer, defaulting to `100`; clients cannot override it through query parameters.
LINDAS configures the `cube.link` model in its application configuration.

For standard resource existence queries and the GraphDB preset, HTML requests
combine existence and collection classification into one bounded SELECT. Ordinary
resources therefore need no extra query round trip. Custom existence queries keep
their configured semantics and use a separate classification check when applicable.
RDF representations bypass collection classification entirely.

A verified collection is queried for one member page plus one lookahead row,
instead of importing the complete membership relation. First, previous and next
links use canonical member IRI cursors. The URL options are `collectionAfter` and
`collectionBefore`; clients should follow generated links rather than construct
cursors. There is no total-member cutoff. Cursors order canonical IRIs; display
labels are still sorted within each page. Preview result rewriting changes displayed
IRIs while cursors query canonical data. Pages are live views, not snapshots across
concurrent dataset updates.

Generated links also carry `collectionPage`, a validated display position used for
the page number and item range. It never controls selection or adds COUNT/OFFSET
queries. The first page always starts at 1; older cursor-only links show only the
number of items returned. First-page and full-download URLs remove this position.
Positions follow navigation rather than proving absolute ranks: editing cursor or
position parameters, or changing the dataset/page size between requests, may shift
the displayed range. No total page or item count is claimed.

Member ordering compares IRI terms directly instead of applying STR to every sort
key. This preserves lexical IRI ordering while reducing work in GraphDB. The cursor
comparison still uses STR for a portable SPARQL string comparison. LIMIT bounds the
result sent to Trifid; it does not guarantee that GraphDB can avoid scanning or
sorting all matching members.

The HTML overview includes direct collection metadata and identifies itself as a
page. Nested blank-node metadata remains available in the complete RDF description.
Full-collection graph counts and an implicitly generated partial JSON-LD document
are omitted from the overview. Navigation is included in the rendered body, so both
stock and application-specific entity templates receive it.

Navigation is scoped to the current resource and the displayed membership
predicate, using the shared component's generic `rowControls` extension. It sits
above that property's values, not above the whole resource. The controlled
property keeps its own row in compact mode, while other properties group normally.
An empty page retains its property row and controls without adding RDF triples.
Only one configured property per resource is paginated, and links still reload
the full page. This requires `@lindas/rdf-entity-webcomponent` 4.9.0 or later;
pagination fails at startup with a clear upgrade message if support is missing.

Pagination applies to standard default-dataset DESCRIBE queries and GraphDB's outgoing
DESCRIBE preset. Custom graph queries, prefix collections, and collections with
non-IRI members retain their configured description path. The default dataset must
match the description's scope. GraphDB already merges its default and named graphs
there; the page query must not add another UNION over named graphs.
See [GraphDB query behavior](https://graphdb.ontotext.com/documentation/11.2/query-behavior.html#the-default-sparql-dataset).

The overview links to a complete N-Triples representation (`?format=nt`). It streams
through parsing and serialization with backpressure, without a complete indexed
dataset or output string. Disconnects, explicit deadlines and upstream failures also
stop streamed downloads. A failure after headers have been sent terminates the
transfer. Other RDF serializers retain their existing buffering behavior.

External labels are selected into a snapshot for the current render's language
preferences, without retaining and merging indexed batch RDF datasets. Property
priority and local-label precedence remain controlled by the existing UI selector.
There is no cross-user cache or UI-library release requirement. Label queries use
URL-encoded POST; `labelLoader.operation` can explicitly select another supported
client operation. Existing batch sizes, worker counts and deadlines are preserved.
