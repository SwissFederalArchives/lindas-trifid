import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchReleaseWorkflows } from './dispatch-release-workflows.mjs'

const config = {
  repository: 'SwissFederalArchives/lindas-trifid',
  token: 'test-token',
}
const releasePR = {
  state: 'open',
  head: {
    ref: 'changeset-release/main',
    repo: { full_name: config.repository },
  },
}

function mockAPI (pr = releasePR) {
  const calls = []
  const request = async (url, options) => {
    calls.push({ url, ...options })
    return options.method === 'GET'
      ? new Response(JSON.stringify(pr))
      : new Response(null, { status: 204 })
  }
  return { calls, request }
}

test('dispatches both CI workflows at the release PR branch', async () => {
  const { calls, request } = mockAPI()
  const dispatched = await dispatchReleaseWorkflows({ ...config, pullRequestNumber: '74' }, request)
  assert.deepEqual(dispatched, [
    { workflow: 'test.yaml', ref: 'changeset-release/main' },
    { workflow: 'codeql.yaml', ref: 'changeset-release/main' },
  ])
  assert.equal(calls[0].url, 'https://api.github.com/repos/' + config.repository + '/pulls/74')
  for (const call of calls.slice(1)) {
    assert.equal(call.method, 'POST')
    assert.equal(call.headers.authorization, 'Bearer test-token')
    assert.deepEqual(JSON.parse(call.body), { ref: 'changeset-release/main' })
  }
})

test('dispatches Docker at the published scoped Trifid tag only', async () => {
  const { calls, request } = mockAPI()
  const dispatched = await dispatchReleaseWorkflows({
    ...config,
    published: true,
    publishedPackages: JSON.stringify([
      { name: '@lindas/trifid-core', version: '7.1.8' },
      { name: '@lindas/trifid', version: '7.1.4' },
    ]),
  }, request)
  assert.deepEqual(dispatched, [{ workflow: 'docker.yaml', ref: '@lindas/trifid@7.1.4' }])
  assert.equal(calls.length, 1)
  assert.deepEqual(JSON.parse(calls[0].body), { ref: '@lindas/trifid@7.1.4' })
})

test('supports the legacy unscoped Trifid tag', async () => {
  const { request } = mockAPI()
  assert.deepEqual(await dispatchReleaseWorkflows({
    ...config,
    published: true,
    publishedPackages: '[{"name":"trifid","version":"7.1.4"}]',
  }, request), [{ workflow: 'docker.yaml', ref: 'trifid@7.1.4' }])
})

test('does not publish Docker for core-only releases or unpublished packages', async () => {
  const { calls, request } = mockAPI()
  assert.deepEqual(await dispatchReleaseWorkflows({
    ...config,
    published: true,
    publishedPackages: '[{"name":"@lindas/trifid-core","version":"7.1.8"}]',
  }, request), [])
  assert.deepEqual(await dispatchReleaseWorkflows({
    ...config,
    published: false,
    publishedPackages: '[{"name":"@lindas/trifid","version":"7.1.4"}]',
  }, request), [])
  assert.deepEqual(calls, [])
})

test('does nothing when Changesets produces neither a PR nor a release', async () => {
  const { calls, request } = mockAPI()
  assert.deepEqual(await dispatchReleaseWorkflows(config, request), [])
  assert.deepEqual(calls, [])
})

test('refuses CI dispatches for closed PRs, forks, and non-release branches', async () => {
  for (const pr of [
    { ...releasePR, state: 'closed' },
    { ...releasePR, head: { ...releasePR.head, repo: { full_name: 'someone/fork' } } },
    { ...releasePR, head: { ...releasePR.head, ref: 'unrelated-branch' } },
  ]) {
    const { calls, request } = mockAPI(pr)
    await assert.rejects(dispatchReleaseWorkflows({
      ...config, pullRequestNumber: '74',
    }, request), /open Changesets PR/)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].method, 'GET')
  }
})

test('fails on malformed action outputs before dispatching workflows', async () => {
  const { calls, request } = mockAPI()
  for (const extra of [
    { pullRequestNumber: '../main' },
    { published: true, publishedPackages: 'not JSON' },
    { published: true, publishedPackages: '{}' },
    { published: true, publishedPackages: '[{"name":"@lindas/trifid","version":"invalid"}]' },
  ]) {
    await assert.rejects(dispatchReleaseWorkflows({ ...config, ...extra }, request))
  }
  assert.deepEqual(calls, [])
})

test('reports API failures instead of silently losing CI or Docker dispatches', async () => {
  const request = async () => new Response(null, { status: 403 })
  await assert.rejects(dispatchReleaseWorkflows({
    ...config, pullRequestNumber: '74',
  }, request), /GET \/pulls\/74 failed: 403/)
  await assert.rejects(dispatchReleaseWorkflows({
    ...config,
    published: true,
    publishedPackages: '[{"name":"@lindas/trifid","version":"7.1.4"}]',
  }, request), /POST .*docker.yaml\/dispatches failed: 403/)
})
