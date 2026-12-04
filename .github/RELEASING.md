# Release automation

Releases use GITHUB_TOKEN and npm trusted publishing (OIDC). GitHub Actions must
be allowed to create pull requests in Settings → Actions → General.

## Releasing

1. Merge the intended changes into main and let Changesets update the release PR.
2. On the release PR, select **Approve workflows to run**.
3. Wait for Tests, build, and CodeQL to pass, then merge the release PR to publish.

GitHub requires this approval for PRs created or updated with GITHUB_TOKEN.
If Changesets updates the PR again, approve the new workflows when ready to
release. Manually dispatched workflows do not satisfy required PR checks.

After publishing @lindas/trifid, Release explicitly dispatches Docker at the
published package tag because GITHUB_TOKEN tag pushes do not trigger push
workflows. Core-only and plugin-only releases do not build a Trifid image.

## Retiring lindas-trifid-gva

Verify the approved release-PR checks and an intended npm release. When Trifid
itself is published, also verify Docker publishes and signs the expected images.

Then delete GH_APP_ID and GH_PRIVATE_KEY. An organization administrator can
uninstall lindas-trifid-gva installation 90325572 after rechecking that its only
selected repository is SwissFederalArchives/lindas-trifid.

To retry Docker publishing, use `gh workflow run docker.yaml`
`--ref '@lindas/trifid@VERSION'`, replacing VERSION with the published version.
Run these commands from this repository's checkout.
