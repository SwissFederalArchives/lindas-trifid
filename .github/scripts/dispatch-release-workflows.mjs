import { pathToFileURL } from 'node:url'

// Explicit dispatches still run when Changesets pushes with GITHUB_TOKEN.
export async function dispatchReleaseWorkflows ({
  repository,
  token,
  apiUrl = 'https://api.github.com',
  pullRequestNumber = '',
  published = false,
  publishedPackages = '[]',
}, request = fetch) {
  if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new Error('A valid GitHub repository is required')
  }
  if (!token) throw new Error('GITHUB_TOKEN is required')
  if (pullRequestNumber && !/^[1-9]\d*$/.test(String(pullRequestNumber))) {
    throw new Error('Invalid release pull request number')
  }

  const packages = published ? JSON.parse(publishedPackages || '[]') : []
  if (!Array.isArray(packages)) throw new Error('Published packages must be an array')
  const dispatches = []
  const api = async (path, method = 'GET', body) => {
    const response = await request(apiUrl + '/repos/' + repository + path, {
      method,
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2022-11-28',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      throw new Error('GitHub API ' + method + ' ' + path + ' failed: ' + response.status)
    }
    return response
  }

  if (pullRequestNumber) {
    const response = await api('/pulls/' + pullRequestNumber)
    const pr = await response.json()
    if (pr.state !== 'open' || pr.head?.repo?.full_name !== repository ||
        !pr.head?.ref?.startsWith('changeset-release/')) {
      throw new Error('Release checks require an open Changesets PR in this repository')
    }
    for (const workflow of ['test.yaml', 'codeql.yaml']) {
      dispatches.push({ workflow, ref: pr.head.ref })
    }
  }

  for (const pkg of packages) {
    if (pkg.name !== '@lindas/trifid' && pkg.name !== 'trifid') continue
    if (typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(pkg.version)) {
      throw new Error('Invalid published Trifid version')
    }
    dispatches.push({ workflow: 'docker.yaml', ref: pkg.name + '@' + pkg.version })
  }

  for (const { workflow, ref } of dispatches) {
    await api('/actions/workflows/' + workflow + '/dispatches', 'POST', { ref })
  }
  return dispatches
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const dispatches = await dispatchReleaseWorkflows({
      repository: process.env.GITHUB_REPOSITORY,
      token: process.env.GITHUB_TOKEN,
      apiUrl: process.env.GITHUB_API_URL,
      pullRequestNumber: process.env.RELEASE_PULL_REQUEST,
      published: process.env.RELEASE_PUBLISHED === 'true',
      publishedPackages: process.env.RELEASE_PACKAGES,
    })
    for (const { workflow, ref } of dispatches) {
      console.log('Dispatched ' + workflow + ' at ' + ref)
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
