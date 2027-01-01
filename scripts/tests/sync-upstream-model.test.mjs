import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatSyncPlan,
  isRelevantUpstreamPath,
  splitRelevantFiles,
} from '../sync-upstream-model.mjs'

test('upstream sync scope only selects Server and protocol source paths', () => {
  assert.equal(isRelevantUpstreamPath('apps/server/src/gateway.ts'), true)
  assert.equal(isRelevantUpstreamPath('packages/protocol/src/index.ts'), true)
  assert.equal(isRelevantUpstreamPath('apps/server/tests/server.test.ts'), false)
  assert.equal(isRelevantUpstreamPath('packages/plugin/src/server-connection.ts'), false)
  assert.equal(isRelevantUpstreamPath('packages/protocol/fixtures/protocol/v1/control.json'), false)
  const split = splitRelevantFiles([
    'apps/server/src/store.ts',
    'apps/server/README.md',
    'packages/protocol/src/usage-quota.ts',
    'packages/app-core/App.tsx',
  ])
  assert.deepEqual(split.relevant, ['apps/server/src/store.ts', 'packages/protocol/src/usage-quota.ts'])
  assert.deepEqual(split.excluded, ['apps/server/README.md', 'packages/app-core/App.tsx'])
})

test('sync plan separates safe files from fork-modified conflicts and is human-readable', () => {
  const plan = {
    upstreamRef: 'upstream/main',
    upstreamCommit: '1234567890abcdef1234567890abcdef12345678',
    lastSyncedCommit: 'abcdef1234567890abcdef1234567890abcdef12',
    excludedCommitCount: 7,
    commits: [
      { hash: '1234567890abcdef1234567890abcdef12345678', subject: 'fix(server): example' },
    ],
    safeFiles: ['apps/server/src/store.ts'],
    conflictFiles: ['apps/server/src/gateway.ts'],
  }
  const text = formatSyncPlan(plan)
  assert.match(text, /相关提交：1/)
  assert.match(text, /需要人工合并/)
  assert.match(text, /gateway\.ts/)
  assert.match(text, /store\.ts/)
})
