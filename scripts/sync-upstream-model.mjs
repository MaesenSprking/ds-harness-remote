export const UPSTREAM_SCOPE = ['apps/server/src', 'packages/protocol/src']

export function isRelevantUpstreamPath(path, scope = UPSTREAM_SCOPE) {
  return scope.some(prefix => path === prefix || path.startsWith(`${prefix}/`))
}

export function splitRelevantFiles(files, scope = UPSTREAM_SCOPE) {
  return {
    relevant: files.filter(file => isRelevantUpstreamPath(file, scope)),
    excluded: files.filter(file => !isRelevantUpstreamPath(file, scope)),
  }
}

export function formatSyncPlan(plan) {
  const lines = [
    `上游：${plan.upstreamRef} @ ${plan.upstreamCommit.slice(0, 12)}`,
    `上次同步：${plan.lastSyncedCommit ? plan.lastSyncedCommit.slice(0, 12) : '<未记录>'}`,
    `相关提交：${plan.commits.length}，未涉及 Server/协议源码的上游提交：${plan.excludedCommitCount}`,
  ]
  if (plan.commits.length > 0) {
    lines.push('', '相关提交：')
    for (const commit of plan.commits) lines.push(`  - ${commit.hash.slice(0, 12)} ${commit.subject}`)
  }
  lines.push('', `可自动应用的源码文件：${plan.safeFiles.length}`)
  for (const file of plan.safeFiles) lines.push(`  - ${file}`)
  if (plan.conflictFiles.length > 0) {
    lines.push('', `需要人工合并的 fork 修改文件：${plan.conflictFiles.length}`)
    for (const file of plan.conflictFiles) lines.push(`  - ${file}`)
  }
  if (plan.commits.length === 0) lines.push('', '没有新的 Server/协议源码更新。')
  return lines.join('\n')
}
