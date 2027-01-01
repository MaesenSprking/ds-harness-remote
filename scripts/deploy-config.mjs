export const BASIC_FIELDS = [
  { key: 'DSH_SERVER_ACCOUNT', label: '登录账号', description: 'Web 登录和设备授权使用的单账号' },
  { key: 'DSH_SERVER_PASSWORD', label: '登录密码', secret: true, description: '至少 12 个字符' },
  { key: 'DSH_SERVER_HOST', label: '宿主机监听地址', description: '本机或反代部署建议 127.0.0.1' },
  { key: 'DSH_SERVER_PORT', label: '宿主机端口', description: '仅用于宿主机端口映射，容器内固定 8080' },
  { key: 'DSH_SERVER_PUBLIC_URL', label: '公网访问地址', description: '公网部署必须是 HTTPS origin，例如 https://remote.example.com' },
  { key: 'DSH_SERVER_IMAGE_REPO', label: '镜像仓库', description: '默认使用 fork 发布的 GHCR 镜像' },
  { key: 'DSH_SERVER_IMAGE_TAG', label: '镜像标签', description: 'latest 或固定的 server-v* 发布标签' },
  { key: 'DSH_SERVER_TRUSTED_PROXY_IPS', label: '受信任代理 IP', description: '逗号分隔的裸 IP；直接暴露 8080 时留空；Nginx/Caddy 后填写其看到的来源 IP' },
]

export const ADVANCED_FIELDS = [
  { key: 'DSH_SERVER_LOG_LEVEL', label: '日志级别', description: 'debug / info / warn / error / silent' },
  { key: 'DSH_SERVER_WEBRTC_ENABLED', label: 'WebRTC 协调', description: '1 启用 LAN/P2P/TURN 协调，0 只用 Relay' },
  { key: 'DSH_SERVER_P2P_ENABLED', label: '独立 P2P 信令', description: '1 启用 /ws/v1/p2p，默认 0' },
  { key: 'DSH_SERVER_DEVICE_PAIRING_ENABLED', label: '设备扫码配对', description: '1 启用，0 关闭' },
  { key: 'DSH_SERVER_REFRESH_SLIDING_ENABLED', label: '滑动 refresh 续期', description: '1 开启每次轮换续期 30 天，默认固定 30 天' },
  { key: 'DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS', label: '刷新总期限上限', description: '仅滑动续期时使用，30–36500 天；留空不限' },
  { key: 'DSH_SERVER_HELLO_TIMEOUT_MS', label: 'WebSocket hello 超时', description: '1000–60000 毫秒' },
  { key: 'DSH_SERVER_HEARTBEAT_INTERVAL_MS', label: '心跳间隔', description: '5000–120000 毫秒' },
  { key: 'DSH_SERVER_HEARTBEAT_DISCONNECT_MS', label: '心跳断开阈值', description: '至少为心跳间隔两倍，最大 600000 毫秒' },
  { key: 'DSH_SERVER_FORCE_TERMINATE_GRACE_MS', label: '强制关闭宽限', description: '100–10000 毫秒' },
  { key: 'DSH_SERVER_MAX_FRAMES_PER_SEC', label: 'Relay 帧限速', description: '每连接方向每秒帧数，默认 512' },
  { key: 'DSH_SERVER_STUN_URLS', label: 'STUN URLs', description: '逗号分隔的 stun:/stuns: 地址' },
  { key: 'DSH_SERVER_TURN_URLS', label: 'TURN URLs', description: '逗号分隔的 turn:/turns: 地址' },
  { key: 'DSH_SERVER_TURN_SECRET', label: 'TURN 共享密钥', secret: true, description: 'coturn REST API 密钥；与服务端下发的临时凭据绑定' },
  { key: 'DSH_SERVER_TURN_USERNAME', label: 'TURN 静态用户名', description: '无法使用共享密钥时配置；与密码同时填写' },
  { key: 'DSH_SERVER_TURN_PASSWORD', label: 'TURN 静态密码', secret: true, description: '与 TURN 静态用户名同时填写' },
  { key: 'DSH_SERVER_TURN_TTL_SECONDS', label: 'TURN 凭据有效期', description: '60–3600 秒' },
  { key: 'DSH_SERVER_MAX_UPLOAD_BYTES', label: 'TURN/Relay 上传上限', description: '字节数；留空使用默认额度' },
  { key: 'DSH_SERVER_WEBRTC_FALLBACK_TIMEOUT_MS', label: 'WebRTC 回退提示', description: '毫秒；留空使用默认值' },
  { key: 'DSH_SERVER_ATTENTION_WEBHOOK_URL', label: '关注提醒 Webhook', description: '可选 HTTPS 地址；留空关闭' },
]

export const DEPLOY_KEYS = [...BASIC_FIELDS, ...ADVANCED_FIELDS].map(field => field.key)

function unquote(raw) {
  const value = raw.trim()
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value) } catch { return value.slice(1, -1) }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1)
  return value
}

/** Parse the simple KEY=VALUE format we write and Compose reads. */
export function parseEnvText(text) {
  const values = {}
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line)
    if (match) values[match[1]] = unquote(match[2])
  }
  return values
}

export function formatEnvValue(value) {
  const text = value === undefined || value === null ? '' : String(value)
  if (text === '') return ''
  return /^[A-Za-z0-9_./:@%+,=-]+$/.test(text) && !text.startsWith('#') ? text : JSON.stringify(text)
}

/** Update existing keys in place and append missing keys without dropping comments. */
export function setEnvValues(text, values) {
  const pending = new Map(Object.entries(values).map(([key, value]) => [key, formatEnvValue(value)]))
  const output = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)
    if (match && pending.has(match[1])) {
      output.push(`${match[1]}=${pending.get(match[1])}`)
      pending.delete(match[1])
      continue
    }
    if (match && output.some(entry => entry.startsWith(`${match[1]}=`))) continue
    output.push(line)
  }
  while (output.length > 0 && output.at(-1) === '') output.pop()
  for (const [key, value] of pending) output.push(`${key}=${value}`)
  return `${output.join('\n')}\n`
}

export function isPrivateOrLocalHost(hostname) {
  const host = String(hostname).replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.local')) return true
  if (host.includes(':')) return host === '::1' || /^f[cd][0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false
  const [a, b] = parts
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
}

export function validateDeployConfig(config) {
  const errors = []
  const warnings = []
  const account = String(config.DSH_SERVER_ACCOUNT ?? '').trim()
  const password = String(config.DSH_SERVER_PASSWORD ?? '')
  if (!account) errors.push('DSH_SERVER_ACCOUNT 不能为空')
  if (password.length < 12) errors.push('DSH_SERVER_PASSWORD 至少需要 12 个字符')
  if (!String(config.DSH_SERVER_HOST ?? '').trim()) errors.push('DSH_SERVER_HOST 不能为空')
  const port = Number(config.DSH_SERVER_PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('DSH_SERVER_PORT 必须是 1–65535 的整数')
  if (!String(config.DSH_SERVER_IMAGE_REPO ?? '').trim()) errors.push('DSH_SERVER_IMAGE_REPO 不能为空')
  if (!String(config.DSH_SERVER_IMAGE_TAG ?? '').trim()) errors.push('DSH_SERVER_IMAGE_TAG 不能为空')
  try {
    const url = new URL(String(config.DSH_SERVER_PUBLIC_URL ?? ''))
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      errors.push('DSH_SERVER_PUBLIC_URL 必须是 HTTP(S) origin（不能带路径、查询或账号密码）')
    } else if (url.protocol === 'http:' && !isPrivateOrLocalHost(url.hostname)) {
      warnings.push('公网 HTTP 地址通常无法被 DSH Go 移动端连接，公网部署请改用 HTTPS 反向代理/隧道')
    }
  } catch {
    errors.push('DSH_SERVER_PUBLIC_URL 不是有效 URL')
  }
  const boolKey = key => ['0', '1', 'true', 'false'].includes(String(config[key] ?? '').trim().toLowerCase())
  for (const key of ['DSH_SERVER_WEBRTC_ENABLED', 'DSH_SERVER_P2P_ENABLED', 'DSH_SERVER_DEVICE_PAIRING_ENABLED', 'DSH_SERVER_REFRESH_SLIDING_ENABLED']) {
    if (!boolKey(key)) errors.push(`${key} 必须是 0 或 1`)
  }
  const sliding = String(config.DSH_SERVER_REFRESH_SLIDING_ENABLED ?? '').trim().toLowerCase() === '1'
    || String(config.DSH_SERVER_REFRESH_SLIDING_ENABLED ?? '').trim().toLowerCase() === 'true'
  const maxDays = String(config.DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS ?? '').trim()
  if (maxDays !== '') {
    if (!sliding) errors.push('DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS 需要同时开启滑动续期')
    else if (!/^\d+$/.test(maxDays) || Number(maxDays) < 30 || Number(maxDays) > 36500) {
      errors.push('DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS 必须是 30–36500 的整数')
    }
  }
  const logLevel = String(config.DSH_SERVER_LOG_LEVEL ?? '').trim()
  if (!['debug', 'info', 'warn', 'error', 'silent'].includes(logLevel)) errors.push('DSH_SERVER_LOG_LEVEL 必须是 debug/info/warn/error/silent')
  return { errors, warnings }
}

export function redactedConfig(config) {
  const result = {}
  for (const [key, value] of Object.entries(config)) {
    result[key] = /PASSWORD|SECRET|TOKEN/.test(key) && value ? '***' : value
  }
  return result
}
