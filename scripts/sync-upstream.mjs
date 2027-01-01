#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatSyncPlan, UPSTREAM_SCOPE } from './sync-upstream-model.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const STATE_PATH = join(ROOT, '.upstream-sync.json')
const UPSTREAM_REF = 'upstream/main'

function usage() {
  console.log(`用法:
  node scripts/sync-upstream.mjs                 只读生成同步计划
  node scripts/sync-upstream.mjs --apply         创建同步分支、应用安全源码变更并提交
  node scripts/sync-upstream.mjs --init          将当前 upstream/main 记录为同步基线
  node scripts/sync-upstream.mjs --json          以 JSON 输出计划

选项:
  --no-fetch         不执行 git fetch upstream --prune
  --branch <name>    --apply 时指定新分支名
  --help             显示帮助

范围:
  ${UPSTREAM_SCOPE.join(', ')}

该助手会跳过已从 fork 删除的移动端、插件、桌面端、文档和测试目录。
如果上游改了 fork 自己修改过的文件（例如 apps/server/src/gateway.ts），
会拒绝自动应用并列出需要人工合并的文件；不会覆盖 fork 的 Relay 改动。`)
}

function parseArgs(argv) {
  const options = { apply: false, init: false, json: false, fetch: true, branch: undefined, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--apply') options.apply = true
    else if (arg === '--init') options.init = true
    else if (arg === '--json') options.json = true
    else if (arg === '--no-fetch') options.fetch = false
    else if (arg === '--branch') {
      options.branch = argv[index + 1]
      if (!options.branch) throw new Error('--branch 缺少分支名')
      index += 1
    } else throw new Error(`未知参数：${arg}`)
  }
  return options
}

function git(args, options = {}) {
  const result = spawnSync('git', args, {
    cwd: ROOT,
    encoding: options.raw ? undefined : 'utf8',
    input: options.input,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0 && !options.allowFailure) {
    const detail = result.stderr ? String(result.stderr).trim() : `exit ${result.status}`
    throw new Error(`git ${args.join(' ')} 失败：${detail}`)
  }
  return result
}

function gitText(args, options = {}) {
  return String(git(args, options).stdout ?? '').trim()
}

function cleanWorktreeRequired() {
  const status = gitText(['status', '--porcelain'])
  if (status !== '') {
    throw new Error('工作区有未提交改动。请先提交或暂存，再执行 --apply/--init。')
  }
}

function readState() {
  if (!existsSync(STATE_PATH)) return undefined
  try { return JSON.parse(readFileSync(STATE_PATH, 'utf8')) }
  catch { throw new Error('.upstream-sync.json 不是有效 JSON，请检查或重新生成。') }
}

function writeState(commit) {
  const state = {
    upstreamRef: UPSTREAM_REF,
    lastSyncedCommit: commit,
    lastSyncedAt: new Date().toISOString(),
    scope: UPSTREAM_SCOPE,
  }
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`)
  return state
}

function fileExistsInCommit(commit, file) {
  return git(['cat-file', '-e', `${commit}:${file}`], { allowFailure: true }).status === 0
}

function localMatchesCommit(commit, file) {
  const result = git(['diff', '--quiet', commit, '--', file], { allowFailure: true })
  return result.status === 0
}

function buildPlan(lastSyncedCommit, upstreamCommit) {
  const totalUpstream = Number(gitText(['rev-list', '--count', `${lastSyncedCommit}..${UPSTREAM_REF}`]))
  const commits = gitText(['log', '--reverse', '--format=%H%x09%s', `${lastSyncedCommit}..${UPSTREAM_REF}`, '--', ...UPSTREAM_SCOPE])
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      const tab = line.indexOf('\t')
      return { hash: line.slice(0, tab), subject: line.slice(tab + 1) }
    })
  const files = gitText(['diff', '--name-only', lastSyncedCommit, UPSTREAM_REF, '--', ...UPSTREAM_SCOPE])
    .split(/\r?\n/)
    .filter(Boolean)
  const safeFiles = []
  const conflictFiles = []
  for (const file of files) {
    const existedAtLastSync = fileExistsInCommit(lastSyncedCommit, file)
    const existsLocally = existsSync(join(ROOT, file))
    const conflicted = existedAtLastSync ? !localMatchesCommit(lastSyncedCommit, file) : existsLocally
    ;(conflicted ? conflictFiles : safeFiles).push(file)
  }
  return {
    upstreamRef: UPSTREAM_REF,
    upstreamCommit,
    lastSyncedCommit,
    excludedCommitCount: Math.max(0, totalUpstream - commits.length),
    commits,
    files,
    safeFiles,
    conflictFiles,
  }
}

function outputPlan(plan, options) {
  if (options.json) {
    console.log(JSON.stringify(plan, null, 2))
    return
  }
  console.log(formatSyncPlan(plan))
}

function applyPlan(plan, options) {
  cleanWorktreeRequired()
  if (plan.conflictFiles.length > 0) {
    console.error('\n检测到 fork 修改过的文件也被上游改动，已拒绝自动应用：')
    for (const file of plan.conflictFiles) console.error(`  - ${file}`)
    console.error('\n请先在独立分支人工合并这些文件，确认后执行 `node scripts/sync-upstream.mjs --init` 更新同步基线。')
    process.exitCode = 2
    return
  }
  if (plan.commits.length === 0) {
    console.log('\n上游没有新的 Server/协议源码改动；更新同步基线即可。')
  }
  const date = new Date().toISOString().slice(0, 10).replaceAll('-', '')
  const branch = options.branch ?? `sync/upstream-${date}`
  if (git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { allowFailure: true }).status === 0) {
    throw new Error(`分支 ${branch} 已存在，请使用 --branch 指定其他名称。`)
  }
  const originalBranch = gitText(['branch', '--show-current']) || 'main'
  git(['switch', '-c', branch])
  try {
    if (plan.safeFiles.length > 0) {
      const patch = git(['diff', '--binary', plan.lastSyncedCommit, UPSTREAM_REF, '--', ...plan.safeFiles], { raw: true }).stdout
      const applied = spawnSync('git', ['apply', '--index', '--whitespace=nowarn'], {
        cwd: ROOT, input: patch, maxBuffer: 64 * 1024 * 1024,
      })
      if (applied.error) throw applied.error
      if (applied.status !== 0) throw new Error(`应用上游源码补丁失败：${String(applied.stderr ?? '').trim()}`)
    }
    writeState(plan.upstreamCommit)
    git(['add', '.upstream-sync.json'])
    if (gitText(['diff', '--cached', '--name-only']) !== '') {
      git(['commit', '-m', 'chore: sync upstream server and protocol sources', '-m', `Upstream: ${UPSTREAM_REF} @ ${plan.upstreamCommit}`])
    } else {
      console.log('\n没有文件变化，无需提交。')
    }
  } catch (error) {
    git(['switch', originalBranch], { allowFailure: true })
    git(['branch', '-D', branch], { allowFailure: true })
    throw error
  }
  console.log(`\n同步分支已创建：${branch}`)
  console.log(`上游基线已更新到 ${plan.upstreamCommit.slice(0, 12)}。`)
  console.log('下一步：')
  console.log(`  git push -u origin ${branch}`)
  console.log(`  gh pr create --base main --head ${branch} --title "chore: sync upstream server and protocol updates"`)
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) { usage(); return }
  if (options.init && options.apply) throw new Error('--init 与 --apply 不能同时使用')
  if (options.fetch) git(['fetch', 'upstream', '--prune'])
  const upstreamCommit = gitText(['rev-parse', UPSTREAM_REF])
  const state = readState()

  if (options.init) {
    cleanWorktreeRequired()
    const written = writeState(upstreamCommit)
    console.log(`已记录同步基线 ${UPSTREAM_REF} @ ${written.lastSyncedCommit.slice(0, 12)}。`)
    console.log('请提交 .upstream-sync.json 的改动。')
    return
  }

  if (!state?.lastSyncedCommit) {
    throw new Error('缺少 .upstream-sync.json。首次使用请先人工确认当前同步状态，再执行 `node scripts/sync-upstream.mjs --init`。')
  }
  const lastSyncedCommit = String(state.lastSyncedCommit)
  if (git(['merge-base', '--is-ancestor', lastSyncedCommit, UPSTREAM_REF], { allowFailure: true }).status !== 0) {
    throw new Error(`上次同步提交 ${lastSyncedCommit.slice(0, 12)} 不在当前 ${UPSTREAM_REF} 历史中，可能发生了强制推送；请人工检查。`)
  }
  const plan = buildPlan(lastSyncedCommit, upstreamCommit)
  outputPlan(plan, options)
  if (options.apply) applyPlan(plan, options)
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
