import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { WebSocket } from 'ws'
import { createControlFrame } from '@ds-harness-remote/protocol'
import { createRemoteServer } from '../dist/server.js'

const account = 'owner@example.com'
const password = 'local-test-password-123'

async function request(base, path, method = 'GET', body, token) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: response.status, data: await response.json() }
}

class Wire {
  messages = []
  waiters = []
  constructor(ws) {
    this.ws = ws
    ws.on('message', raw => {
      this.messages.push(JSON.parse(raw.toString()))
      for (const wake of this.waiters.splice(0)) wake()
    })
  }
  send(type, payload) { this.ws.send(JSON.stringify(createControlFrame(type, payload))) }
  async next(type, timeout = 4000) {
    const until = Date.now() + timeout
    while (Date.now() < until) {
      const index = this.messages.findIndex(message => message.type === type)
      if (index >= 0) return this.messages.splice(index, 1)[0].payload
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 50)
        this.waiters.push(() => { clearTimeout(timer); resolve() })
      })
    }
    throw new Error(`Missing frame ${type}`)
  }
}

async function startServer() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-server-gateway-'))
  const app = createRemoteServer({
    account,
    password,
    dataFile: join(dir, 'state.json'),
    publicUrl: 'https://remote.example.com',
    logLevel: 'silent',
    devicePairing: false,
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const base = `http://127.0.0.1:${app.server.address().port}`
  const login = await request(base, '/auth/login', 'POST', { email: account, password })
  assert.equal(login.status, 200)
  return { app, base, dir, accountToken: login.data.token, sockets: [] }
}

async function register(base, accountToken, role) {
  const descriptor = {
    deviceId: randomUUID(),
    identityKey: randomBytes(32).toString('base64url'),
    name: `test-${role}`,
    role,
    platform: 'linux',
    clientVersion: '0.7.0',
  }
  const result = await request(base, '/devices/register', 'POST', { v: 1, device: descriptor }, accountToken)
  assert.equal(result.status, 200)
  return { ...descriptor, accessToken: result.data.accessToken }
}

async function openControl(env, device) {
  const ws = new WebSocket(`${env.base.replace('http:', 'ws:')}/ws/v1/connect`)
  env.sockets.push(ws)
  await once(ws, 'open')
  const wire = new Wire(ws)
  wire.send('hello', {
    role: device.role,
    deviceId: device.deviceId,
    accessToken: device.accessToken,
    protocols: [1],
    capabilities: ['transport.relay'],
    clientVersion: '0.7.0',
  })
  const ack = await wire.next('hello.ack')
  assert.equal(ack.protocol, 1)
  return wire
}

async function closeEnv(env) {
  for (const socket of env.sockets) {
    try { socket.close() } catch { /* already closed */ }
  }
  await env.app.close()
  rmSync(env.dir, { recursive: true, force: true })
}

test('diagnostics expose authenticated, redacted connection state and checks', async () => {
  const env = await startServer()
  try {
    const health = await fetch(`${env.base}/healthz`).then(response => response.json())
    assert.equal(health.status, 'ok')
    assert.match(health.version, /^self-hosted\//)
    const readyResponse = await fetch(`${env.base}/ready`)
    assert.equal(readyResponse.status, 200)
    const ready = await readyResponse.json()
    assert.equal(ready.status, 'ready')
    assert.equal(ready.persistence.healthy, true)

    const unauthorized = await fetch(`${env.base}/api/v1/diagnostics`)
    assert.equal(unauthorized.status, 401)

    const host = await register(env.base, env.accountToken, 'host')
    const client = await register(env.base, env.accountToken, 'client')
    const hostWire = await openControl(env, host)

    let diagnostics = await request(env.base, '/diagnostics', 'GET', undefined, env.accountToken)
    assert.equal(diagnostics.status, 200)
    assert.equal(diagnostics.data.summary.hostsOnline, 1)
    assert.equal(diagnostics.data.summary.clientsOnline, 0)
    assert.ok(diagnostics.data.checks.some(check => check.id === 'public-url' && check.status === 'pass'))
    assert.ok(diagnostics.data.peers.some(peer => peer.name === host.name && peer.role === 'host' && peer.socketState === 'open'))

    const clientWire = await openControl(env, client)
    clientWire.send('connect.request', { hostDeviceId: host.deviceId, preferredTransports: ['relay'] })
    const incoming = await hostWire.next('connect.incoming')
    diagnostics = await request(env.base, '/diagnostics', 'GET', undefined, env.accountToken)
    assert.equal(diagnostics.status, 200)
    assert.equal(diagnostics.data.summary.totalLinks, 1)
    assert.equal(diagnostics.data.summary.pendingLinks, 1)
    assert.equal(diagnostics.data.links[0].stage, 'pending')
    assert.equal(diagnostics.data.links[0].host.name, host.name)
    assert.equal(diagnostics.data.links[0].client.name, client.name)

    hostWire.send('connect.accepted', { connectionId: incoming.connectionId })
    assert.equal((await clientWire.next('connect.accepted')).connectionId, incoming.connectionId)
    clientWire.send('transport.selected', {
      connectionId: incoming.connectionId,
      targetDeviceId: host.deviceId,
      transport: 'relay',
    })
    await hostWire.next('transport.selected')

    diagnostics = await request(env.base, '/diagnostics', 'GET', undefined, env.accountToken)
    assert.equal(diagnostics.status, 200)
    assert.equal(diagnostics.data.summary.status, 'healthy')
    assert.equal(diagnostics.data.summary.readyLinks, 0)
    assert.equal(diagnostics.data.summary.pendingLinks, 1)
    assert.equal(diagnostics.data.links[0].stage, 'accepted')
    assert.equal(diagnostics.data.links[0].selectedTransport, 'relay')
    assert.ok(diagnostics.data.checks.some(check => check.id === 'relay-capability' && check.status === 'pass'))
  } finally {
    await closeEnv(env)
  }
})

test('stale pending connections are replaced for the same client and host without affecting fresh probes', async () => {
  const env = await startServer()
  try {
    const host = await register(env.base, env.accountToken, 'host')
    const client = await register(env.base, env.accountToken, 'client')
    const hostWire = await openControl(env, host)
    const pending = []
    for (let index = 0; index < 3; index += 1) {
      const wire = await openControl(env, client)
      pending.push(wire)
      wire.send('connect.request', { hostDeviceId: host.deviceId, preferredTransports: ['relay'] })
      await hostWire.next('connect.incoming')
    }

    const fourth = await openControl(env, client)
    fourth.send('connect.request', { hostDeviceId: host.deviceId, preferredTransports: ['relay'] })
    const limited = await fourth.next('error')
    assert.equal(limited.code, 'RATE_LIMITED')

    await new Promise(resolve => setTimeout(resolve, 8_300))
    const fifth = await openControl(env, client)
    fifth.send('connect.request', { hostDeviceId: host.deviceId, preferredTransports: ['relay'] })
    const incoming = await hostWire.next('connect.incoming')
    hostWire.send('connect.accepted', { connectionId: incoming.connectionId })
    const accepted = await fifth.next('connect.accepted')
    assert.equal(accepted.connectionId, incoming.connectionId)

    const diagnostics = await request(env.base, '/diagnostics', 'GET', undefined, env.accountToken)
    assert.equal(diagnostics.status, 200)
    assert.equal(diagnostics.data.summary.clientsOnline, 1)
    assert.ok(diagnostics.data.links.some(link => link.id === incoming.connectionId && link.stage === 'accepted'))
    void pending
  } finally {
    await closeEnv(env)
  }
})
