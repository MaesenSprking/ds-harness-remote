import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Layout,
  Row,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd'
import type { TableColumnsType } from 'antd'
import {
  ArrowLeftOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  CopyOutlined,
  ExclamationCircleFilled,
  GithubOutlined,
  InfoCircleFilled,
  ReloadOutlined,
} from '@ant-design/icons'
import { useCallback, useEffect, useState } from 'react'
import {
  api,
  RequestError,
  type ConnectionDiagnostics,
  type DiagnosticCheckStatus,
  type DiagnosticLink,
  type DiagnosticPeer,
} from './api'
import { navigate } from './main'
import { SiteFooter } from './SiteFooter'
import { ThemeToggle } from './ThemeToggle'

const { Paragraph, Text, Title } = Typography

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor((seconds % 86_400) / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  if (days > 0) return `${days}天 ${hours}小时`
  if (hours > 0) return `${hours}小时 ${minutes}分`
  if (minutes > 0) return `${minutes}分 ${seconds % 60}秒`
  return `${seconds}秒`
}

function formatAge(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}秒`
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}分 ${Math.floor((ms % 60_000) / 1000)}秒`
  return `${Math.floor(ms / 3_600_000)}小时 ${Math.floor((ms % 3_600_000) / 60_000)}分`
}

function rateText(rate: DiagnosticLink['hostRelayRate']): string {
  if (!rate) return '—'
  const kib = rate.bytes >= 1024 ? `${(rate.bytes / 1024).toFixed(1)} KiB` : `${rate.bytes} B`
  return `${rate.frames} 帧 / ${kib}`
}

function CheckIcon({ status }: { status: DiagnosticCheckStatus }) {
  if (status === 'pass') return <CheckCircleFilled className="diag-check-icon is-pass" />
  if (status === 'warn') return <ExclamationCircleFilled className="diag-check-icon is-warn" />
  if (status === 'fail') return <CloseCircleFilled className="diag-check-icon is-fail" />
  return <InfoCircleFilled className="diag-check-icon is-info" />
}

function transportLabel(link: DiagnosticLink): string {
  if (link.selectedTransport) return link.selectedTransport.toUpperCase()
  return link.preferredTransports.map(value => value.toUpperCase()).join(' / ') || '—'
}

export function DiagnosticsPage({ account, onSignedOut }: { account: string; onSignedOut: () => void }) {
  const [data, setData] = useState<ConnectionDiagnostics>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [updated, setUpdated] = useState('')
  const [auto, setAuto] = useState(true)
  const [copied, setCopied] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setError('')
    try {
      const result = await api<ConnectionDiagnostics>('/diagnostics')
      setData(result)
      setUpdated(new Date(result.generatedAt).toLocaleTimeString('zh-CN'))
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) onSignedOut()
      else setError(err instanceof Error ? err.message : '诊断数据加载失败，请重试。')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [onSignedOut])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!auto) return
    const timer = window.setInterval(() => { void load(true) }, 5000)
    return () => window.clearInterval(timer)
  }, [auto, load])

  async function logout() {
    setLoggingOut(true)
    try { await api('/auth/logout', {}); onSignedOut() }
    catch (err) { setError(err instanceof Error ? err.message : '退出失败，请重试。') }
    finally { setLoggingOut(false) }
  }

  async function copySnapshot() {
    if (!data) return
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('复制失败，请检查浏览器剪贴板权限。')
    }
  }

  const overall = data?.summary.status ?? 'degraded'
  const alertType = overall === 'healthy' ? 'success' : overall === 'degraded' ? 'warning' : 'error'
  const alertMessage = overall === 'healthy' ? '连接状态健康' : overall === 'degraded' ? '连接状态需要关注' : '连接状态异常'
  const alertDescription = data
    ? overall === 'healthy'
      ? '当前未发现需要处理的服务端连接问题。'
      : `检测到 ${data.summary.warnings} 项提醒、${data.summary.failures} 项异常，请查看下方检查结果。`
    : '正在评估服务端连接状态…'

  const peerColumns: TableColumnsType<DiagnosticPeer> = [
    { title: '设备', key: 'name', render: (_: unknown, peer) => <Space size={8}><span className={`host-status-dot ${peer.socketState === 'open' ? 'is-online' : ''}`} /><Text strong>{peer.name}</Text><Tag>{peer.role === 'host' ? 'Host' : 'Client'}</Tag></Space> },
    { title: '版本', dataIndex: 'version', key: 'version' },
    { title: 'Socket', dataIndex: 'socketState', key: 'socketState', render: (state: string) => <Tag color={state === 'open' ? 'green' : 'default'}>{state}</Tag> },
    { title: '最后心跳', dataIndex: 'lastPongAgeMs', key: 'lastPongAgeMs', render: (value: number) => formatAge(value) },
    { title: '待答心跳', dataIndex: 'pendingHeartbeats', key: 'pendingHeartbeats' },
    { title: '发送缓冲', dataIndex: 'bufferedAmount', key: 'bufferedAmount', render: (value: number) => value > 0 ? `${(value / 1024).toFixed(1)} KiB` : '0' },
    { title: 'Relay 能力', key: 'relay', render: (_: unknown, peer) => peer.capabilities.includes('transport.relay') ? <Tag color="blue">支持</Tag> : <Tag color="red">缺失</Tag> },
    { title: '能力', key: 'capabilities', render: (_: unknown, peer) => <Tooltip title={peer.capabilities.join('\n')}><Text type="secondary">{peer.capabilities.length} 项</Text></Tooltip> },
  ]

  const linkColumns: TableColumnsType<DiagnosticLink> = [
    { title: 'Host → Client', key: 'route', render: (_: unknown, link) => <Space size={6}><Text strong>{link.host.name}</Text><Text type="secondary">→</Text><Text strong>{link.client.name}</Text></Space> },
    { title: '阶段', dataIndex: 'stage', key: 'stage', render: (stage: string) => <Tag color={stage === 'ready' ? 'green' : stage === 'pending' ? 'orange' : 'blue'}>{stage}</Tag> },
    { title: '传输', key: 'transport', render: (_: unknown, link) => <Tag color={link.selectedTransport === 'relay' ? 'purple' : 'blue'}>{transportLabel(link)}</Tag> },
    { title: '存活时间', dataIndex: 'ageMs', key: 'ageMs', render: (value: number) => formatAge(value) },
    { title: 'Host → Client 计数', dataIndex: 'hostRelayCounter', key: 'hostRelayCounter', render: (value: number | null) => value ?? '—' },
    { title: 'Client → Host 计数', dataIndex: 'clientRelayCounter', key: 'clientRelayCounter', render: (value: number | null) => value ?? '—' },
    { title: 'Host 发送窗口', dataIndex: 'hostRelayRate', key: 'hostRelayRate', render: (value: DiagnosticLink['hostRelayRate']) => rateText(value) },
    { title: 'Client 发送窗口', dataIndex: 'clientRelayRate', key: 'clientRelayRate', render: (value: DiagnosticLink['clientRelayRate']) => rateText(value) },
    { title: 'ICE 候选', dataIndex: 'iceCandidates', key: 'iceCandidates' },
  ]

  return <>
    <Layout.Header className="topbar product-topbar">
      <div className="topbar-inner">
        <div className="topbar-brand-group is-product">
          <a className="topbar-brand" href="/" aria-label="返回首页">
            <img className="topbar-brand-mark" src="/brand-whale.webp" alt="" width="40" height="40" />
            <span className="topbar-brand-copy"><Title level={3}>DeepSeek Harness Remote</Title><small>连接诊断</small></span>
          </a>
        </div>
        <div className="topbar-actions">
          <a className="topbar-github-link product-github-link" href="https://github.com/MaesenSprking/ds-harness-remote" target="_blank" rel="noreferrer" aria-label="GitHub"><GithubOutlined /> GitHub</a>
          <ThemeToggle />
          <Button type="text" loading={loggingOut} onClick={() => void logout()}>退出登录</Button>
        </div>
      </div>
    </Layout.Header>
    <Layout.Content className="product-content selfhost-content" id="main-content">
      <div className="app-area"><div className="workspace-view"><div className="hosts-page">
        <header className="workspace-page-header">
          <div>
            <Space size={8} wrap><Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/app/remote')}>返回设备</Button><Title level={2}>连接诊断</Title></Space>
            <Paragraph className="selfhost-account">{account}</Paragraph>
          </div>
          <Space className="workspace-page-actions" wrap>
            <Space size={8}><Text type="secondary">自动刷新</Text><Switch size="small" checked={auto} onChange={setAuto} /></Space>
            <Button icon={<CopyOutlined />} disabled={!data} onClick={() => void copySnapshot()}>{copied ? '已复制' : '复制诊断 JSON'}</Button>
            <Button type="primary" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>运行检测</Button>
          </Space>
        </header>

        {error && <Alert className="selfhost-error" type="error" showIcon message={error} />}
        <Alert className="diag-overall" type={alertType} showIcon message={alertMessage} description={alertDescription} />

        <Row gutter={[16, 16]} className="diag-stats">
          <Col xs={12} sm={8} lg={4}><Card size="small"><Statistic title="在线 Host" value={data?.summary.hostsOnline ?? '—'} /></Card></Col>
          <Col xs={12} sm={8} lg={4}><Card size="small"><Statistic title="在线 Client" value={data?.summary.clientsOnline ?? '—'} /></Card></Col>
          <Col xs={12} sm={8} lg={4}><Card size="small"><Statistic title="逻辑连接" value={data?.summary.totalLinks ?? '—'} /></Card></Col>
          <Col xs={12} sm={8} lg={4}><Card size="small"><Statistic title="就绪连接" value={data?.summary.readyLinks ?? '—'} /></Card></Col>
          <Col xs={12} sm={8} lg={4}><Card size="small"><Statistic title="等待中" value={data?.summary.pendingLinks ?? '—'} /></Card></Col>
          <Col xs={12} sm={8} lg={4}><Card size="small"><Statistic title="运行时间" value={data ? formatDuration(data.server.uptimeSeconds) : '—'} /></Card></Col>
        </Row>

        <Card className="page-card" title="检测结果" extra={updated ? <Text type="secondary">更新于 {updated}</Text> : undefined}>
          <div className="diag-check-list">
            {(data?.checks ?? []).map(item => (
              <div className="diag-check-item" key={item.id}>
                <CheckIcon status={item.status} />
                <div>
                  <Space size={8} wrap><Text strong>{item.title}</Text><Tag>{item.status.toUpperCase()}</Tag></Space>
                  <div><Text type="secondary">{item.detail}</Text></div>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="page-card" title="服务端运行配置">
          {data ? <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }}>
            <Descriptions.Item label="版本">{data.server.version}</Descriptions.Item>
            <Descriptions.Item label="Node.js">{data.server.node}</Descriptions.Item>
            <Descriptions.Item label="公网地址"><Text code>{data.server.publicUrl}</Text></Descriptions.Item>
            <Descriptions.Item label="传输模式">{data.server.transportMode}</Descriptions.Item>
            <Descriptions.Item label="心跳">{data.server.heartbeatIntervalMs}ms / 断开 {data.server.heartbeatDisconnectMs}ms</Descriptions.Item>
            <Descriptions.Item label="握手超时">{data.server.helloTimeoutMs}ms</Descriptions.Item>
            <Descriptions.Item label="Relay 帧限速">{data.server.maxFramesPerSec} 帧/秒</Descriptions.Item>
            <Descriptions.Item label="ICE">{data.server.ice.stunCount} STUN / {data.server.ice.turnCount} TURN</Descriptions.Item>
            <Descriptions.Item label="状态存储">{data.server.persistence.healthy ? <Tag color="green">正常</Tag> : <Tag color="red">写入失败</Tag>}</Descriptions.Item>
            <Descriptions.Item label="受信任代理">{data.server.trustedProxyConfigured ? <Tag color="green">已配置</Tag> : <Tag>未配置</Tag>}</Descriptions.Item>
            <Descriptions.Item label="设备配对">{data.server.pairingEnabled ? '已启用' : '已关闭'}</Descriptions.Item>
            <Descriptions.Item label="独立 P2P 信令">{data.server.p2pEnabled ? '已启用' : '已关闭'}</Descriptions.Item>
            <Descriptions.Item label="刷新策略">{data.server.refreshPolicy.sliding ? `滑动续期${data.server.refreshPolicy.maxLifetimeDays ? ` / 最长 ${data.server.refreshPolicy.maxLifetimeDays} 天` : ''}` : '固定 30 天'}</Descriptions.Item>
            <Descriptions.Item label="最大上传">{data.server.maxUploadBytes ? `${(data.server.maxUploadBytes / (1024 * 1024)).toFixed(1)} MiB` : '默认'}</Descriptions.Item>
            <Descriptions.Item label="已丢弃连接记录">{data.server.droppedLinks}</Descriptions.Item>
          </Descriptions> : <Text type="secondary">加载中…</Text>}
        </Card>

        <Card className="page-card" title="在线端点" extra={data ? <Text type="secondary">{data.peers.length} 个 WebSocket</Text> : undefined}>
          <Table<DiagnosticPeer> rowKey="id" columns={peerColumns} dataSource={data?.peers ?? []} loading={loading} pagination={false} scroll={{ x: 'max-content' }} />
        </Card>

        <Card className="page-card" title="逻辑连接" extra={data ? <Text type="secondary">{data.summary.totalLinks} 条</Text> : undefined}>
          <Table<DiagnosticLink> rowKey="id" columns={linkColumns} dataSource={data?.links ?? []} loading={loading} pagination={false} scroll={{ x: 'max-content' }} />
        </Card>
        <Paragraph className="selfhost-caption" type="secondary">诊断数据只包含连接元数据，不包含 token、Noise 密钥、Prompt、终端内容或密文。</Paragraph>
      </div></div></div>
    </Layout.Content>
    <SiteFooter />
  </>
}
