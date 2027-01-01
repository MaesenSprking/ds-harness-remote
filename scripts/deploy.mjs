#!/usr/bin/env node
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'
import {
  ADVANCED_FIELDS,
  BASIC_FIELDS,
  DEPLOY_KEYS,
  parseEnvText,
  redactedConfig,
  setEnvValues,
  validateDeployConfig,
} from './deploy-config.mjs'

const ROOT = resolve(dirname(fileURLToPath(new URL(import.meta.url))), '..')

function usage() {
  console.log(`用法:
  node scripts/deploy.mjs
  node scripts/deploy.mjs --yes --account owner@example.com --password '...' --public-url https://remote.example.com --tag latest
  node scripts/deploy.mjs --advanced
  node scripts/deploy.mjs --dry-run --set DSH_SERVER_IMAGE_TAG=latest

选项:
  --yes               不进行交互确认（必填项必须由现有 .env、--set 或快捷参数提供）
  --advanced          进入高级配置项交互
  --dry-run           只生成并校验配置摘要，不写 .env、不执行 Docker
  --no-pull           跳过 docker compose pull
  --no-start          只写 .env，不启动服务
  --config <file>     以指定 env 文件为基线（默认已有 .env，否则 .env.example）
  --set KEY=VALUE     设置任意配置项，可重复
  --account <value>   DSH_SERVER_ACCOUNT 快捷方式
  --password <value>  DSH_SERVER_PASSWORD 快捷方式（不推荐在 shell 历史中传递）
  --public-url <url>  DSH_SERVER_PUBLIC_URL 快捷方式
  --host <address>    DSH_SERVER_HOST 快捷方式
  --port <number>     DSH_SERVER_PORT 快捷方式
  --proxy-ips <ips>   DSH_SERVER_TRUSTED_PROXY_IPS 快捷方式
  --image <repo>      DSH_SERVER_IMAGE_REPO 快捷方式
  --tag <tag>         DSH_SERVER_IMAGE_TAG 快捷方式

交互模式会提示基础配置，并询问是否进入高级配置。密码输入不会回显。`)
}

function parseArgs(argv) {
  const options = {
    yes: false, advanced: false, dryRun: false, noPull: false, noStart: false,
    config: undefined, sets: {},
  }
  const shortcuts = {
    '--account': 'DSH_SERVER_ACCOUNT', '--password': 'DSH_SERVER_PASSWORD',
    '--public-url': 'DSH_SERVER_PUBLIC_URL', '--host': 'DSH_SERVER_HOST',
    '--port': 'DSH_SERVER_PORT', '--proxy-ips': 'DSH_SERVER_TRUSTED_PROXY_IPS',
    '--image': 'DSH_SERVER_IMAGE_REPO', '--tag': 'DSH_SERVER_IMAGE_TAG',
  }
  const valueFlags = new Set(['--config', ...Object.keys(shortcuts)])
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') { usage(); process.exit(0) }
    if (arg === '--yes' || arg === '-y') { options.yes = true; continue }
    if (arg === '--advanced') { options.advanced = true; continue }
    if (arg === '--dry-run') { options.dryRun = true; continue }
    if (arg === '--no-pull') { options.noPull = true; continue }
    if (arg === '--no-start') { options.noStart = true; continue }
    if (valueFlags.has(arg)) {
      const value = argv[index + 1]
      if (value === undefined) throw new Error(`${arg} 缺少参数值`)
      index += 1
      if (arg === '--config') options.config = value
      else options.sets[shortcuts[arg]] = value
      continue
    }
    if (arg === '--set') {
      const pair = argv[index + 1]
      if (pair === undefined || !pair.includes('=')) throw new Error('--set 需要 KEY=VALUE 格式')
      index += 1
      const position = pair.indexOf('=')
      options.sets[pair.slice(0, position)] = pair.slice(position + 1)
      continue
    }
    throw new Error(`未知参数：${arg}`)
  }
  return options
}

function readText(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

async function askSecret(rl, label, current) {
  output.write(`${label}${current ? '（已设置，回车保留）' : ''}: `)
  const original = rl._writeToOutput
  try {
    // readline writes both the prompt and typed characters through this hook.
    // Suppress submissions until Enter so the secret never appears on screen.
    rl._writeToOutput = function writeSecret(chunk) {
      if (chunk.includes('\n') || chunk.includes('\r')) output.write('\n')
    }
    const answer = await rl.question('')
    return answer === '' ? current : answer
  } finally {
    rl._writeToOutput = original
  }
}

async function askField(rl, field, current) {
  if (field.secret) return await askSecret(rl, field.label, current)
  const shown = current === '' ? '空' : current
  const answer = await rl.question(`${field.label} [${shown}]（${field.description}）: `)
  return answer === '' ? current : answer.trim()
}

async function confirm(rl, question, fallback = true) {
  const hint = fallback ? 'Y/n' : 'y/N'
  const answer = (await rl.question(`${question} [${hint}]: `)).trim().toLowerCase()
  if (answer === '') return fallback
  return answer === 'y' || answer === 'yes'
}

function printPlan(config, options) {
  console.log('\n部署配置摘要：')
  const visible = redactedConfig(config)
  for (const key of DEPLOY_KEYS) {
    if (visible[key] === undefined) continue
    console.log(`  ${key}=${visible[key] === '' ? '<空>' : visible[key]}`)
  }
  console.log('\n计划动作：')
  if (options.dryRun) {
    console.log('  - 仅校验配置（dry-run，不写文件）')
    return
  }
  console.log(`  - 写入 ${resolve(ROOT, '.env')}`)
  if (!options.noPull) console.log('  - docker compose pull server')
  if (!options.noStart) console.log('  - docker compose up -d --no-build server')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const templatePath = resolve(ROOT, '.env.example')
  const defaultConfigPath = existsSync(resolve(ROOT, '.env')) ? resolve(ROOT, '.env') : templatePath
  const configPath = options.config === undefined ? defaultConfigPath : resolve(process.cwd(), options.config)
  const templateText = readText(templatePath)
  if (options.config !== undefined && !existsSync(configPath)) {
    throw new Error(`指定的配置文件不存在：${configPath}`)
  }
  const sourceText = readText(configPath) || templateText
  if (!sourceText) throw new Error('找不到 .env 或 .env.example，无法生成配置')
  const current = { ...parseEnvText(templateText), ...parseEnvText(sourceText), ...options.sets }
  const originalPort = current.DSH_SERVER_PORT
  const originalPublicUrl = current.DSH_SERVER_PUBLIC_URL

  const interactive = !options.yes
  const rl = createInterface({ input, output, terminal: Boolean(input.isTTY) })
  try {
    if (interactive) {
      console.log('DSH Remote Server 部署助手')
      console.log('直接回车保留方括号中的当前值；密码输入不会显示。\n')
      for (const field of BASIC_FIELDS) {
        if (field.key === 'DSH_SERVER_PUBLIC_URL'
          && (originalPublicUrl === '' || originalPublicUrl === `http://localhost:${originalPort}`)) {
          current.DSH_SERVER_PUBLIC_URL = `http://localhost:${current.DSH_SERVER_PORT}`
        }
        current[field.key] = await askField(rl, field, String(current[field.key] ?? ''))
      }
      const configureAdvanced = options.advanced || await confirm(rl, '是否配置高级选项（TURN、心跳、刷新期限、Webhook 等）', false)
      if (configureAdvanced) {
        console.log('\n高级配置：直接回车保留当前值。')
        for (const field of ADVANCED_FIELDS) {
          current[field.key] = await askField(rl, field, String(current[field.key] ?? ''))
        }
      }
    }

    const validation = validateDeployConfig(current)
    if (String(current.DSH_SERVER_ACCOUNT ?? '').trim() === 'owner@example.com'
      || String(current.DSH_SERVER_PASSWORD ?? '') === 'replace-with-a-long-random-password') {
      validation.errors.push('仍在使用 .env.example 的占位账号/密码，请先设置真实的 DSH_SERVER_ACCOUNT 和 DSH_SERVER_PASSWORD')
    }
    if (validation.errors.length > 0) {
      console.error('\n配置校验失败：')
      for (const error of validation.errors) console.error(`  - ${error}`)
      process.exitCode = 1
      return
    }
    if (validation.warnings.length > 0) {
      console.warn('\n配置提醒：')
      for (const warning of validation.warnings) console.warn(`  - ${warning}`)
    }

    printPlan(current, options)
    if (options.dryRun) return
    if (interactive && !(await confirm(rl, '确认写入 .env 并继续', true))) {
      console.log('已取消。')
      return
    }

    const nextText = setEnvValues(sourceText, current)
    const temporary = `${resolve(ROOT, '.env')}.tmp-${process.pid}`
    writeFileSync(temporary, nextText, { mode: 0o600 })
    renameSync(temporary, resolve(ROOT, '.env'))
    try { chmodSync(resolve(ROOT, '.env'), 0o600) } catch { /* Windows best effort */ }
    console.log(`\n已写入 ${resolve(ROOT, '.env')}（权限 0600，密码不会打印）。`)

    if (options.noPull && options.noStart) return
    const dockerCheck = spawnSync('docker', ['compose', 'version'], { cwd: ROOT, stdio: 'ignore' })
    if (dockerCheck.error || dockerCheck.status !== 0) {
      console.error('未找到可用的 Docker Compose。配置已保存，但未执行容器操作。')
      process.exitCode = 1
      return
    }
    if (!options.noPull) {
      console.log('\n拉取镜像：docker compose pull server')
      const pull = spawnSync('docker', ['compose', 'pull', 'server'], { cwd: ROOT, stdio: 'inherit' })
      if (pull.status !== 0) {
        console.error('镜像拉取失败，未启动服务。配置已保留在 .env。')
        process.exitCode = 1
        return
      }
    }
    if (!options.noStart) {
      console.log('\n启动服务：docker compose up -d --no-build server')
      const up = spawnSync('docker', ['compose', 'up', '-d', '--no-build', 'server'], { cwd: ROOT, stdio: 'inherit' })
      if (up.status !== 0) {
        console.error('服务启动失败，请检查 docker compose logs server。')
        process.exitCode = 1
        return
      }
      console.log(`\n完成。访问地址：${current.DSH_SERVER_PUBLIC_URL}`)
    }
  } finally {
    rl.close()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
