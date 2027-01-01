import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  formatEnvValue,
  isPrivateOrLocalHost,
  parseEnvText,
  redactedConfig,
  setEnvValues,
  validateDeployConfig,
} from '../deploy-config.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const examplePath = resolve(root, '.env.example')
const example = () => parseEnvText(readFileSync(examplePath, 'utf8'))
const validConfig = () => ({
  ...example(),
  DSH_SERVER_ACCOUNT: 'me@example.com',
  DSH_SERVER_PASSWORD: 'a-long-enough-password',
})

test('env parser and writer preserve comments, quoted values, and unrelated keys', () => {
  const parsed = parseEnvText('# comment\nA=one\nB="two words"\nC=\'single\'\nD=x#y\n')
  assert.deepEqual(parsed, { A: 'one', B: 'two words', C: 'single', D: 'x#y' })
  assert.equal(formatEnvValue('two words'), '"two words"')
  assert.equal(formatEnvValue(''), '')
  const updated = setEnvValues('# keep me\nA=old\nB=keep\n\n', { A: 'two words', C: 'new value' })
  assert.match(updated, /# keep me/)
  assert.match(updated, /B=keep/)
  assert.match(updated, /A="two words"/)
  assert.match(updated, /C="new value"/)
  assert.equal(parseEnvText(updated).A, 'two words')
  assert.equal(updated.split(/\n/).filter(line => line.startsWith('A=')).length, 1)
  assert.equal(updated.split(/\n/).filter(line => line.startsWith('B=')).length, 1)
})

test('deployment validation covers required credentials, origins, refresh policy, and proxy warnings', () => {
  const base = validConfig()
  assert.deepEqual(validateDeployConfig(base), { errors: [], warnings: [] })

  const bad = {
    ...base,
    DSH_SERVER_ACCOUNT: '',
    DSH_SERVER_PASSWORD: 'short',
    DSH_SERVER_PORT: '70000',
    DSH_SERVER_PUBLIC_URL: 'https://example.com/path?query=1',
    DSH_SERVER_IMAGE_TAG: '',
    DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS: '30',
    DSH_SERVER_LOG_LEVEL: 'verbose',
  }
  const badResult = validateDeployConfig(bad)
  assert.ok(badResult.errors.length >= 6)

  const publicHttp = validateDeployConfig({ ...base, DSH_SERVER_PUBLIC_URL: 'http://remote.example.com' })
  assert.equal(publicHttp.errors.length, 0)
  assert.ok(publicHttp.warnings.some(warning => warning.includes('HTTPS')))

  const sliding = validateDeployConfig({
    ...base,
    DSH_SERVER_REFRESH_SLIDING_ENABLED: '1',
    DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS: '365',
  })
  assert.deepEqual(sliding.errors, [])
  assert.equal(isPrivateOrLocalHost('192.168.1.10'), true)
  assert.equal(isPrivateOrLocalHost('100.64.0.1'), true)
  assert.equal(isPrivateOrLocalHost('remote.example.com'), false)
  assert.equal(redactedConfig({ DSH_SERVER_ACCOUNT: 'me', DSH_SERVER_PASSWORD: 'secret', DSH_SERVER_TURN_SECRET: 'secret' }).DSH_SERVER_PASSWORD, '***')
})

test('deploy CLI dry-run validates overrides without writing .env or invoking Docker', () => {
  const result = spawnSync(process.execPath, [
    'scripts/deploy.mjs', '--yes', '--dry-run', '--config', '.env.example',
    '--account', 'me@example.com', '--password', 'a-long-enough-password',
    '--public-url', 'https://remote.example.com', '--tag', 'latest',
  ], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /DSH_SERVER_PUBLIC_URL=https:\/\/remote\.example\.com/)
  assert.match(result.stdout, /仅校验配置/)
  assert.doesNotMatch(result.stdout, /a-long-enough-password/)
})
