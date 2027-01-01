export interface Account { account: string }
export interface Device {
  deviceId: string; name: string; role: 'host' | 'client'; platform: string;
  clientVersion: string; harnessVersion?: string; online: boolean; lastSeenAt?: number;
}
export interface DeviceList { items: Device[]; serverUrl: string; transport: string }
export type DiagnosticCheckStatus = 'pass' | 'info' | 'warn' | 'fail'
export interface DiagnosticCheck {
  id: string; title: string; status: DiagnosticCheckStatus; detail: string
}
export interface DiagnosticPeer {
  id: string; name: string; role: 'host' | 'client'; version: string; modern: boolean;
  capabilities: string[]; lastPongAgeMs: number; pendingHeartbeats: number;
  bufferedAmount: number; socketState: string
}
export interface DiagnosticRate { windowStart: number; frames: number; bytes: number }
export interface DiagnosticLink {
  id: string; host: { id: string; name: string }; client: { id: string; name: string };
  stage: 'pending' | 'accepted' | 'handshake' | 'ready'; selectedTransport?: string;
  preferredTransports: string[]; ageMs: number; fastLan: boolean; iceCandidates: number;
  hostRelayCounter: number | null; clientRelayCounter: number | null;
  hostRelayRate: DiagnosticRate | null; clientRelayRate: DiagnosticRate | null
}
export interface ConnectionDiagnostics {
  generatedAt: number; version: string;
  summary: {
    status: 'healthy' | 'degraded' | 'unhealthy'; hostsOnline: number; clientsOnline: number;
    totalLinks: number; readyLinks: number; pendingLinks: number; warnings: number; failures: number
  };
  checks: DiagnosticCheck[];
  server: {
    publicUrl: string; version: string; node: string; uptimeSeconds: number;
    transportMode: 'webrtc+relay' | 'relay'; webrtcEnabled: boolean; p2pEnabled: boolean;
    turnEnabled: boolean; pairingEnabled: boolean; trustedProxyConfigured: boolean;
    heartbeatIntervalMs: number; heartbeatDisconnectMs: number; helloTimeoutMs: number;
    maxFramesPerSec: number; maxUploadBytes: number | null;
    ice: { stunCount: number; turnCount: number; turnTtlSeconds: number };
    refreshPolicy: { sliding: boolean; maxLifetimeDays?: number };
    persistence: { healthy: boolean; lastErrorAt?: number; lastSuccessAt: number };
    droppedLinks: number
  };
  peers: DiagnosticPeer[];
  links: DiagnosticLink[]
}
export class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
export async function api<T>(path: string, body?: unknown, method?: 'GET' | 'POST' | 'DELETE'): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/v1${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10000),
    })
  } catch { throw new RequestError('连接失败，请重试。', 0) }
  const data = await response.json()
  if (!response.ok) {
    const messages: Record<string, string> = { AUTH_INVALID: '账号或密码错误，请重试。', ACCOUNT_AUTH_REQUIRED: '登录已过期，请重新登录。', RATE_LIMITED: '请求频繁，请稍后重试。', DEVICE_NOT_FOUND: '设备不存在，请刷新后重试。', DEVICE_REVOKED: '该设备已被撤销，请重新登录。' }
    throw new RequestError(messages[data.error?.code] ?? '请求失败，请稍后重试。', response.status)
  }
  return data as T
}
