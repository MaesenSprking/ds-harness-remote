import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { parseRefreshPolicy } from '../dist/config.js'
import { Store } from '../dist/store.js'

const account = 'owner@example.com'
const password = 'local-test-password-123'
const day = 86_400_000
const descriptor = () => ({
  deviceId: randomUUID(),
  name: 'refresh-check',
  identityKey: randomBytes(32).toString('base64url'),
  role: 'client',
  platform: 'linux',
  clientVersion: '0.7.0',
})
const codeOf = error => error && typeof error === 'object' && 'code' in error ? error.code : undefined

function withClock(run) {
  return async () => {
    const realNow = Date.now
    let now = Date.UTC(2027, 0, 1)
    Date.now = () => now
    const dir = mkdtempSync(join(tmpdir(), 'dsh-server-store-'))
    try {
      await run({ dir, now: () => now, advance: ms => { now += ms } })
    } finally {
      Date.now = realNow
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

test('refresh policy validates flags, caps, and default fixed expiry', withClock(async ({ dir, now, advance }) => {
  assert.deepEqual(parseRefreshPolicy({}), { sliding: false })
  assert.deepEqual(parseRefreshPolicy({ DSH_SERVER_REFRESH_SLIDING_ENABLED: '1', DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS: '60' }), { sliding: true, maxLifetimeDays: 60 })
  assert.throws(() => parseRefreshPolicy({ DSH_SERVER_REFRESH_SLIDING_ENABLED: 'yes' }))
  assert.throws(() => parseRefreshPolicy({ DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS: '60' }))
  assert.throws(() => parseRefreshPolicy({ DSH_SERVER_REFRESH_SLIDING_ENABLED: '1', DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS: '29' }))

  const store = new Store(join(dir, 'fixed.json'), account, password)
  const device = descriptor()
  const start = now()
  const first = await store.register(device)
  assert.equal(first.refreshTokenExpiresAt, start + 30 * day)
  advance(10 * day)
  const second = await store.refresh(device.deviceId, first.refreshToken)
  assert.equal(second.refreshTokenExpiresAt, first.refreshTokenExpiresAt)
  await store.flush()
}))

test('sliding renewal honors the absolute lifetime cap and expired successors return TOKEN_EXPIRED', withClock(async ({ dir, now, advance }) => {
  const storePath = join(dir, 'sliding.json')
  let store = new Store(storePath, account, password, true, { sliding: true, maxLifetimeDays: 31 })
  const device = descriptor()
  const start = now()
  const first = await store.register(device)
  assert.equal(first.refreshTokenExpiresAt, start + 30 * day)
  advance(day)
  const second = await store.refresh(device.deviceId, first.refreshToken)
  assert.equal(second.refreshTokenExpiresAt, start + 31 * day)
  await store.flush()

  store = new Store(storePath, account, password, true, { sliding: true, maxLifetimeDays: 31 })
  advance(30 * day)
  await assert.rejects(() => store.refresh(device.deviceId, first.refreshToken), error => codeOf(error) === 'TOKEN_EXPIRED')
  await assert.rejects(() => store.refresh(device.deviceId, second.refreshToken), error => codeOf(error) === 'TOKEN_EXPIRED')
  await store.flush()
}))

test('persistence status reflects a failed state write and recovers after a later success', withClock(async ({ dir }) => {
  const storePath = join(dir, 'state.json')
  const store = new Store(storePath, account, password)
  const device = descriptor()
  await store.register(device)
  assert.equal(store.persistenceStatus().healthy, true)
  mkdirSync(`${storePath}.tmp`)
  await assert.rejects(() => store.rename(device.deviceId, 'blocked-write'))
  assert.equal(store.persistenceStatus().healthy, false)
  assert.equal(typeof store.persistenceStatus().lastErrorAt, 'number')
  rmSync(`${storePath}.tmp`, { recursive: true, force: true })
  await store.rename(device.deviceId, 'write-recovered')
  assert.equal(store.persistenceStatus().healthy, true)
  await store.flush()
}))
