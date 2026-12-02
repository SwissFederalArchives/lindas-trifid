# Release automation

The Release workflow uses the repository's built-in GITHUB_TOKEN and npm trusted
publishing (OIDC). It does not need a GitHub App or a personal access token.
In Settings → Actions → General, allow GitHub Actions to create pull requests.

Changesets creates or updates the release PR on pushes to main. The release
workflow explicitly dispatches test.yaml and codeql.yaml at the release PR's
branch because pushes made with GITHUB_TOKEN do not trigger ordinary push
workflows. Dispatch failures fail the release job and must be investigated.

After npm publication, the workflow dispatches docker.yaml only if the published
package list includes @lindas/trifid (or the legacy name trifid). It dispatches at
the package tag, so checkout, image metadata, and signing use the released commit.
Publishing only a plugin or core package does not publish a Trifid Docker image.
The existing Docker registry destinations and credentials still apply.

## Retiring lindas-trifid-gva

Keep the existing installation and secrets until the migration is merged and
the replacement workflow has been verified:

1. Confirm the Release run updates the release PR and dispatches both CI
   workflows at the new release-branch commit. Check that the release PR receives
   successful build, test, and CodeQL checks.
2. Verify an intended npm release through the existing trusted-publishing setup.
   When @lindas/trifid is released, verify the dispatched Docker run targets its
   package tag and publishes and signs the expected images. A core-only release
   does not exercise Docker publishing.
3. Delete repository secrets GH_APP_ID and GH_PRIVATE_KEY after confirming no
   active workflow still uses them.
4. An organization administrator can uninstall installation 90325572 of
   lindas-trifid-gva. Its selected repository is SwissFederalArchives/lindas-trifid.
   Recheck that selection before uninstalling.

## Retrying a failed dispatch

From an authenticated GitHub CLI, CI can be dispatched again without publishing:

```sh
gh workflow run test.yaml --repo SwissFederalArchives/lindas-trifid --ref changeset-release/main
gh workflow run codeql.yaml --repo SwissFederalArchives/lindas-trifid --ref changeset-release/main
```

For an already published Trifid package, Docker can be retried at its exact tag:

```sh
gh workflow run docker.yaml --repo SwissFederalArchives/lindas-trifid --ref '@lindas/trifid@VERSION'
```

Replace VERSION with the published version. Docker dispatches on ordinary
branches are skipped.
