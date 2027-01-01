# ds-harness-remote 自部署 Server（个人 fork）

上游项目：[liguobao/ds-harness-remote](https://github.com/liguobao/ds-harness-remote)。

本仓库只保留自部署 Server（`apps/server`）及其构建依赖（`packages/protocol`）。Host 插件、桌面端、Android/iOS、浏览器扩展、独立 Relay 节点、完整 Remote Web/Admin、上游发布流水线和上游开发脚本均已移除，仅保留本 fork 的标签发布工作流。客户端和 Host 插件请继续使用上游发布版本，完整功能与协议说明见上游仓库。

## 本 fork 的修改

### 1. 只维护 Server

- 仓库裁剪为 `apps/server`、`packages/protocol` 和最小构建配置，便于自建部署。
- 根目录直接提供 `Dockerfile`、`compose.yaml` 和 `.env.example`。
- Compose 不再引用上游 `ghcr.io/liguobao/ds-harness-remote/server` 镜像，而是构建当前 fork。

### 2. Relay 保活与稳定性

- Server 按逻辑连接和发送方向分别计算 Relay 帧/字节预算；一条 Relay 连接超限或目的端背压时，只关闭对应的逻辑连接，不再断开承载多个 Client 的 Host Control WebSocket。
- Relay 转发使用独立的高水位控制；慢消费者通知不会反过来触发 Host 断线。
- Host 在串行业务处理队列之外即时回复心跳，避免 Relay 大流量或卡住的异步处理延迟 pong。
- Client 增加基于 `hello.ack` 协商心跳周期的入站静默看门狗；连续 3 个周期没有入站控制帧时重建连接。仅本地发送流量不续期，自部署 Server 没有 `ControlLease` 也可检测半开连接。
- 移动数据切网后旧 Control WebSocket 可能暂时半开；新连接请求遇到旧的 pending 连接配额时，会淘汰超过客户端握手预算的 pending 连接并继续，不再让后续 `connect.request` 持续被 `RATE_LIMITED` 拒绝。近期并发竞速仍受每设备/每 Host 3 个 pending 的上限保护。
- 补充 `connect.request`、Host 接受/拒绝、pending 超时和配额拒绝的结构化日志，便于定位移动数据下连接建立的阻塞点。
- 未引入独立 Relay 节点，Relay 仍通过 Control WebSocket 转发 Noise 密文。

### 3. 同步的上游 Server 更新

- 支持可选的滑动 refresh 期限：默认保持首次授权后的 30 天固定期限；设置 `DSH_SERVER_REFRESH_SLIDING_ENABLED=1` 后，每次成功轮换 refresh token 从当时起续期 30 天，可用 `DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS` 设置总期限上限。
- 后继 refresh 凭据过期后停止恢复并统一返回 401，不再错误地按 503 内部错误处理。
- `packages/protocol/src` 对齐上游当前版本；上游的移动端、插件和桌面端改动不纳入这个 Server-only fork。

### 4. 连接诊断、部署助手与同步助手

- 管理页新增 **连接诊断**（`/app/diagnostics`）和 `GET /api/v1/diagnostics`：汇总在线 Host/Client、逻辑连接阶段、实际选中的传输、Relay 计数/发送窗口、心跳和 Server 运行配置，并给出公网协议、存储、心跳、pending 连接、Relay 能力、受信任代理和 ICE/TURN 等检查结果。
- `/ready` 与 `/readyz` 会检查状态存储是否健康；`/healthz` 仍用于轻量存活检查，并在响应中返回实际服务端版本。
- 新增交互式镜像部署助手 `node scripts/deploy.mjs`，可配置镜像仓库/标签、账号密码、监听地址、公网地址、受信任代理以及高级的心跳/Relay/刷新期限/TURN 等配置项。
- 新增上游同步助手 `node scripts/sync-upstream.mjs`，按 `apps/server/src` 和 `packages/protocol/src` 范围生成同步计划；遇到 fork 自己修改过的文件时拒绝覆盖并列出人工合并项。
- 恢复关键路径回归测试：使用 Node 原生测试运行器覆盖 refresh 策略、存储健康状态、诊断 API、Relay 连接隔离和 pending 连接恢复。

## Docker 部署

`git clone` 后不能零配置直接执行 `docker compose up`，因为 Server 强制要求 `DSH_SERVER_ACCOUNT` 和至少 12 位的 `DSH_SERVER_PASSWORD`。clone 后创建并编辑 `.env`，然后就可以直接用 Compose 本地构建和启动：

```bash
git clone https://github.com/MaesenSprking/ds-harness-remote.git
cd ds-harness-remote
cp .env.example .env
# 编辑 .env：至少设置 DSH_SERVER_ACCOUNT 和 DSH_SERVER_PASSWORD
docker compose up -d --build
```

- 首次执行 `docker compose up -d` 时也会按根目录 `Dockerfile` 构建；修改代码后请加 `--build`（或先执行 `docker compose build`）。
- 默认只监听宿主机 `127.0.0.1:8080`，打开 <http://localhost:8080>。
- 公网部署请使用 HTTPS 反向代理，将 `DSH_SERVER_PUBLIC_URL` 设为实际访问的 origin，并转发 `/ws/v1/connect` 的 WebSocket Upgrade。代理空闲超时应大于 75 秒。
- 数据保存在 `server-data` 卷的 `/data` 中。升级前先备份；不要执行 `docker compose down -v`。

### 命令行部署助手

交互式配置并拉取已发布镜像：

```bash
node scripts/deploy.mjs
```

脚本会提示必填项（账号、密码、公网地址、端口和镜像标签），可选择进入高级配置，最终写入 `.env` 并执行 `docker compose pull server`、`docker compose up -d --no-build server`。密码输入不会回显；已有 `.env` 会被读取作为默认值。

非交互示例：

```bash
node scripts/deploy.mjs --yes \
  --account owner@example.com \
  --password '<至少12位密码>' \
  --public-url https://remote.example.com \
  --tag latest
```

只校验并查看计划、不写文件也不操作 Docker：

```bash
node scripts/deploy.mjs --dry-run --advanced
```

也可以直接通过 `.env` 的 `DSH_SERVER_IMAGE_REPO` 指定其他兼容镜像仓库。公网部署仍必须配置 HTTPS 反向代理或隧道，并转发 `/ws/v1/connect` 的 WebSocket Upgrade。

## 标签构建与发布

[Server Build and Release](.github/workflows/server-release.yml) 不再在每次 `main` 更新时构建、打标签或发布 Release。只有推送 `server-v*` Git 标签时才会发布；工作流会校验标签确实指向当前构建的提交：

```bash
git tag -a server-v0.5.22-fork.4.<短提交> -m "Server build"
git push origin server-v0.5.22-fork.4.<短提交>
```

标签触发后工作流会：

1. 使用 Node.js 22 和 pnpm 9.15.4 安装依赖，执行 `pnpm build`、`pnpm check` 和回归测试 `pnpm test`。
2. 构建 `linux/amd64`、`linux/arm64` 镜像，推送到 `ghcr.io/maesensprking/ds-harness-remote/server`，使用该 Git 标签和 `latest` 两个镜像标签。
3. 在该 Git 标签上创建或更新 GitHub Release，不自动创建新 Git 标签。
4. 在 Release 中附加两个架构的 `docker load` 镜像压缩包和 `SHA256SUMS`。
5. 每次成功发布后只保留最近 **3** 次 `server-v*` 构建；更早的 GitHub Release 构建资产及对应的 GHCR 镜像版本会被删除，Git 标签本身保留。

Pull request 只运行编译、类型检查和回归测试，不发布镜像或 Release；也可以在 Actions 页面选择已有标签手动触发工作流。标签带有 `server-` 前缀，与从上游继承的 `v*` 标签区分。

### 使用已发布镜像

[compose.yaml](compose.yaml) 保留本地 `build`，同时支持通过 `DSH_SERVER_IMAGE_REPO` 和 `DSH_SERVER_IMAGE_TAG` 指定已发布镜像。默认使用 `latest`，可拉取并启动：

```bash
docker compose pull server
docker compose up -d --no-build server
```

生产部署建议在 `.env` 中固定版本，升级时再修改：

```dotenv
DSH_SERVER_IMAGE_TAG=server-v0.5.22-fork.4.<短提交>
```

需要离线安装时，从对应 GitHub Release 下载服务器架构的 `ds-harness-remote-server-*.tar.gz`，加载后使用相同变量启动：

```bash
docker load -i ds-harness-remote-<标签>-linux-amd64.tar.gz
docker compose up -d --no-build server
```

继续使用 `docker compose up -d --build` 会基于当前工作树重新构建本地镜像，适合开发验证。

## 连接诊断

登录 Web 管理页后，在“我的设备”页点击“连接诊断”即可打开 `/app/diagnostics`。页面每 5 秒自动刷新，也可以手动运行检测或复制 JSON；诊断内容只包含连接元数据，不包含 token、密钥、Prompt、终端输出或密文。

命令行检查：

```bash
curl -s http://127.0.0.1:8080/healthz
curl -s http://127.0.0.1:8080/ready
```

## 本地构建

需要 Node.js 22 和 pnpm 9.15.4：

```bash
pnpm install --frozen-lockfile
pnpm build
```

产物位于 `apps/server/dist`。协议包和 Server 的静态检查可用 `pnpm check`。

回归测试（包含临时部署配置和同步助手测试）：

```bash
pnpm test
```

## 上游同步助手

同步计划只查看，不修改工作区：

```bash
node scripts/sync-upstream.mjs
```

创建同步分支并应用安全变更：

```bash
node scripts/sync-upstream.mjs --apply
```

助手默认执行 `git fetch upstream --prune`，同步范围是 `apps/server/src` 和 `packages/protocol/src`，同步进度记录在 `.upstream-sync.json`。如果上游修改了 fork 自己改过的文件（例如 `apps/server/src/gateway.ts`），脚本会拒绝自动应用并列出需要人工合并的文件，避免覆盖 Relay 保活和移动数据修复。

## License

上游与本 fork 均使用 [MIT](LICENSE)。
