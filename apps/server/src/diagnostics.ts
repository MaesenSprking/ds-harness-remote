import type { RefreshPolicy } from './config.js'
import type { GatewaySnapshot } from './gateway.js'
import type { IceConfig } from './ice.js'

export type DiagnosticCheckStatus = 'pass' | 'info' | 'warn' | 'fail'
export type DiagnosticOverallStatus = 'healthy' | 'degraded' | 'unhealthy'

export interface DiagnosticCheck {
  id: string
  title: string
  status: DiagnosticCheckStatus
  detail: string
}

export interface DiagnosticPeer {
  id: string
  name: string
  role: 'host' | 'client'
  version: string
  modern: boolean
  capabilities: string[]
  lastPongAgeMs: number
  pendingHeartbeats: number
  bufferedAmount: number
  socketState: string
}

export interface DiagnosticLinkEndpoint {
  id: string
  name: string
}

export interface DiagnosticLinkRate {
  windowStart: number
  frames: number
  bytes: number
}

export interface DiagnosticLink {
  id: string
  host: DiagnosticLinkEndpoint
  client: DiagnosticLinkEndpoint
  stage: GatewaySnapshot['links'][number]['stage']
  selectedTransport?: string
  preferredTransports: string[]
  ageMs: number
  fastLan: boolean
  iceCandidates: number
  hostRelayCounter: number | null
  clientRelayCounter: number | null
  hostRelayRate: DiagnosticLinkRate | null
  clientRelayRate: DiagnosticLinkRate | null
}

export interface ConnectionDiagnostics {
  generatedAt: number
  version: string
  summary: {
    status: DiagnosticOverallStatus
    hostsOnline: number
    clientsOnline: number
    totalLinks: number
    readyLinks: number
    pendingLinks: number
    warnings: number
    failures: number
  }
  checks: DiagnosticCheck[]
  server: {
    publicUrl: string
    version: string
    node: string
    uptimeSeconds: number
    transportMode: 'webrtc+relay' | 'relay'
    webrtcEnabled: boolean
    p2pEnabled: boolean
    turnEnabled: boolean
    pairingEnabled: boolean
    trustedProxyConfigured: boolean
    heartbeatIntervalMs: number
    heartbeatDisconnectMs: number
    helloTimeoutMs: number
    maxFramesPerSec: number
    maxUploadBytes: number | null
    ice: {
      stunCount: number
      turnCount: number
      turnTtlSeconds: number
    }
    refreshPolicy: RefreshPolicy
    persistence: {
      healthy: boolean
      lastErrorAt?: number
      lastSuccessAt: number
    }
    droppedLinks: number
  }
  peers: DiagnosticPeer[]
  links: DiagnosticLink[]
}

export interface DiagnosticsInput {
  snapshot: GatewaySnapshot
  publicUrl: URL
  version: string
  nodeVersion: string
  uptimeSeconds: number
  trustedProxyConfigured: boolean
  persistence: { healthy: boolean; lastErrorAt?: number; lastSuccessAt: number }
  pairingEnabled: boolean
  p2pEnabled: boolean
  refreshPolicy: RefreshPolicy
  ice: IceConfig
  nameForDevice: (deviceId: string) => string
}

function isPrivateHostname(raw: string): boolean {
  const host = raw.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.local')) return true
  if (host.includes(':')) {
    return host === '::1' || /^f[cd][0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)
  }
  const octets = host.split('.').map(Number)
  if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false
  const [a, b] = octets
  return a === 10 || a === 127 || (a === 172 && b! >= 16 && b! <= 31)
    || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b! >= 64 && b! <= 127)
}

function check(
  id: string,
  title: string,
  status: DiagnosticCheckStatus,
  detail: string,
): DiagnosticCheck {
  return { id, title, status, detail }
}

export function evaluateConnectionDiagnostics(input: DiagnosticsInput): ConnectionDiagnostics {
  const { snapshot, publicUrl, ice } = input
  const peers: DiagnosticPeer[] = snapshot.peers
    .map(peer => ({ ...peer, name: input.nameForDevice(peer.id) }))
    .sort((left, right) => left.role.localeCompare(right.role) || left.name.localeCompare(right.name))
  const links: DiagnosticLink[] = snapshot.links.map(link => ({
    id: link.id,
    host: { id: link.host, name: input.nameForDevice(link.host) },
    client: { id: link.client, name: input.nameForDevice(link.client) },
    stage: link.stage,
    ...(link.selectedTransport === undefined ? {} : { selectedTransport: link.selectedTransport }),
    preferredTransports: link.preferredTransports,
    ageMs: link.ageMs,
    fastLan: link.fastLan,
    iceCandidates: link.iceCandidates,
    hostRelayCounter: link.hostRelayCounter,
    clientRelayCounter: link.clientRelayCounter,
    hostRelayRate: link.hostRelayRate,
    clientRelayRate: link.clientRelayRate,
  }))

  const hostsOnline = new Set(peers.filter(peer => peer.role === 'host').map(peer => peer.id)).size
  const clientsOnline = new Set(peers.filter(peer => peer.role === 'client').map(peer => peer.id)).size
  const readyLinks = links.filter(link => link.stage === 'ready').length
  const pendingLinks = links.length - readyLinks
  const checks: DiagnosticCheck[] = []

  const publicIsLocal = isPrivateHostname(publicUrl.hostname)
  if (publicUrl.protocol === 'https:') {
    checks.push(check('public-url', '公网地址协议', 'pass', `已配置 HTTPS 公网地址：${publicUrl.origin}`))
  } else if (publicIsLocal) {
    checks.push(check('public-url', '公网地址协议', 'info', `当前为局域网/本机 HTTP 地址：${publicUrl.origin}；公网部署请使用 HTTPS。`))
  } else {
    checks.push(check('public-url', '公网地址协议', 'warn', `公网地址使用 HTTP：${publicUrl.origin}。DSH Go 公网地址要求 HTTPS，移动数据下可能无法连接。`))
  }

  checks.push(hostsOnline > 0
    ? check('online-hosts', 'Host 在线状态', 'pass', `${hostsOnline} 台 Host 在线，${clientsOnline} 台 Client 已连接。`)
    : check('online-hosts', 'Host 在线状态', 'warn', '当前没有在线 Host，客户端无法建立远程连接。'))

  checks.push(input.persistence.healthy
    ? check('persistence', '状态存储', 'pass', '状态文件最近一次写入成功。')
    : check('persistence', '状态存储', 'fail', '状态文件最近一次写入失败，请检查数据卷权限、磁盘空间和挂载状态。'))

  const silentThreshold = snapshot.config.heartbeatIntervalMs * 2
  const stalePeers = peers.filter(peer => peer.lastPongAgeMs > silentThreshold)
  const criticalPeers = peers.filter(peer => peer.lastPongAgeMs > snapshot.config.heartbeatDisconnectMs)
  checks.push(criticalPeers.length > 0
    ? check('heartbeat', '控制连接心跳', 'fail', `${criticalPeers.length} 个连接已超过心跳断开阈值（${snapshot.config.heartbeatDisconnectMs}ms）。`)
    : stalePeers.length > 0
      ? check('heartbeat', '控制连接心跳', 'warn', `${stalePeers.length} 个连接超过两个心跳周期未收到有效心跳。`)
      : check('heartbeat', '控制连接心跳', 'pass', `心跳周期 ${snapshot.config.heartbeatIntervalMs}ms，当前无明显心跳超时。`))

  const stalePending = links.filter(link => link.stage !== 'ready' && link.ageMs > 10_000)
  const stuckPending = stalePending.filter(link => link.ageMs > 25_000)
  checks.push(stuckPending.length > 0
    ? check('pending-links', '连接建立进度', 'fail', `${stuckPending.length} 条逻辑连接超过 25 秒仍未就绪，接近服务端 30 秒清理阈值。`)
    : stalePending.length > 0
      ? check('pending-links', '连接建立进度', 'warn', `${stalePending.length} 条逻辑连接超过 10 秒仍在等待建连。`)
      : check('pending-links', '连接建立进度', 'pass', '没有长时间停留在等待/握手阶段的逻辑连接。'))

  const hostsWithoutRelay = peers.filter(peer => peer.role === 'host' && !peer.capabilities.includes('transport.relay'))
  checks.push(hostsWithoutRelay.length > 0
    ? check('relay-capability', 'Relay 能力', 'fail', `${hostsWithoutRelay.length} 台在线 Host 未声明 transport.relay，Relay 客户端无法连接。`)
    : check('relay-capability', 'Relay 能力', 'pass', '在线端点具备 Relay 能力；未协商 WebRTC 时仍可通过 Control Relay 转发。'))

  checks.push(input.trustedProxyConfigured
    ? check('trusted-proxy', '反向代理信任', 'pass', '已配置受信任代理地址，将按单个 X-Forwarded-For 识别真实客户端。')
    : check('trusted-proxy', '反向代理信任', 'info', '未配置受信任代理；如果部署在 Nginx/Caddy 后，请设置 DSH_SERVER_TRUSTED_PROXY_IPS，否则客户端共享代理 IP 的限流额度。'))

  checks.push(ice.turnUrls.length > 0
    ? check('turn', 'TURN/ICE 配置', 'pass', `STUN ${ice.stunUrls.length} 项，TURN ${ice.turnUrls.length} 项；不可直连时可尝试 TURN。`)
    : check('turn', 'TURN/ICE 配置', 'info', '未配置 TURN；客户端会使用 LAN/P2P，失败时回退 WebSocket Relay。'))

  checks.push(input.p2pEnabled
    ? check('p2p-signaling', '独立 P2P 信令', 'info', '独立 /ws/v1/p2p 信令接口已启用。')
    : check('p2p-signaling', '独立 P2P 信令', 'info', '独立 /ws/v1/p2p 信令接口未启用（不影响主连接 Relay）。'))

  const warnings = checks.filter(item => item.status === 'warn').length
  const failures = checks.filter(item => item.status === 'fail').length
  const status: DiagnosticOverallStatus = failures > 0 ? 'unhealthy' : warnings > 0 ? 'degraded' : 'healthy'

  return {
    generatedAt: snapshot.generatedAt,
    version: input.version,
    summary: {
      status,
      hostsOnline,
      clientsOnline,
      totalLinks: links.length,
      readyLinks,
      pendingLinks,
      warnings,
      failures,
    },
    checks,
    server: {
      publicUrl: publicUrl.origin,
      version: input.version,
      node: input.nodeVersion,
      uptimeSeconds: Math.max(0, Math.round(input.uptimeSeconds)),
      transportMode: snapshot.config.webrtcEnabled ? 'webrtc+relay' : 'relay',
      webrtcEnabled: snapshot.config.webrtcEnabled,
      p2pEnabled: input.p2pEnabled,
      turnEnabled: snapshot.config.turnEnabled,
      pairingEnabled: input.pairingEnabled,
      trustedProxyConfigured: input.trustedProxyConfigured,
      heartbeatIntervalMs: snapshot.config.heartbeatIntervalMs,
      heartbeatDisconnectMs: snapshot.config.heartbeatDisconnectMs,
      helloTimeoutMs: snapshot.config.helloTimeoutMs,
      maxFramesPerSec: snapshot.config.maxFramesPerSec,
      maxUploadBytes: snapshot.config.maxUploadBytes,
      ice: {
        stunCount: ice.stunUrls.length,
        turnCount: ice.turnUrls.length,
        turnTtlSeconds: ice.turnTtlSeconds,
      },
      refreshPolicy: input.refreshPolicy,
      persistence: input.persistence,
      droppedLinks: snapshot.droppedLinks,
    },
    peers,
    links,
  }
}
