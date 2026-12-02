# Release automation

Releases use GITHUB_TOKEN and npm trusted publishing (OIDC). GitHub Actions must
be allowed to create pull requests in Settings → Actions → General.

GITHUB_TOKEN pushes do not trigger ordinary push workflows. After Changesets
updates the release PR, Release explicitly dispatches Tests and CodeQL at its
branch. After publishing @lindas/trifid, it dispatches Docker at the published
package tag. Core-only and plugin-only releases do not build a Trifid image.

## Retiring lindas-trifid-gva

After merging the migration, verify a release-PR update and its dispatched checks,
then verify an intended npm release. When Trifid itself is published, also verify
Docker publishes and signs the expected images.

Then delete GH_APP_ID and GH_PRIVATE_KEY. An organization administrator can
uninstall lindas-trifid-gva installation 90325572 after rechecking that its only
selected repository is SwissFederalArchives/lindas-trifid.

Failed dispatches can be retried with `gh workflow run test.yaml` (or `codeql.yaml`)
`--ref changeset-release/main`. For Docker, use `gh workflow run docker.yaml`
`--ref '@lindas/trifid@VERSION'`, replacing VERSION with the published version.
Run these commands from this repository's checkout.
