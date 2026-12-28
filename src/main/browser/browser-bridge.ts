import crypto from 'node:crypto'
import http from 'node:http'
import type { Duplex } from 'node:stream'
import type {
  BrowserBridgeStatus,
  BrowserClientInfo,
  BrowserPageWatch,
  PetBubbleNotification
} from '@shared/types'
import type { AppDatabase } from '../db'

export const BROWSER_BRIDGE_PORT = 27182
const AUTO_PORT_SPAN = 8
const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const WATCHES_STATE_KEY = 'browser_page_watches_v1'

export type WatchAiEvaluator = (input: {
  name: string
  title: string
  url: string
  text: string
  condition: string
}) => Promise<{ shouldNotify: boolean; summary: string }>

export type BuiltinPageFetcher = (
  url: string,
  timeoutMs?: number
) => Promise<{ title: string; url: string; text: string }>

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

interface ConnectedBrowser {
  info: BrowserClientInfo
  socket: Duplex
  buffer: Buffer
  fragments: Buffer[]
  fragmentsBytes: number
  pending: Map<string, PendingRequest>
}

interface IncomingRpcMessage {
  type?: string
  id?: string
  ok?: boolean
  result?: unknown
  error?: string
  browser?: string
  version?: string
  activeTab?: { tabId: number; title: string; url: string } | null
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length
  let header: Buffer
  if (len < 126) {
    header = Buffer.alloc(2)
    header[0] = 0x80 | opcode
    header[1] = len
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | opcode
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, payload])
}

function sendWsText(socket: Duplex, text: string): void {
  if (socket.destroyed || !socket.writable) return
  const payload = Buffer.from(text, 'utf8')
  socket.write(encodeWsFrame(0x1, payload))
}

function sendWsPong(socket: Duplex, payload: Buffer): void {
  if (socket.destroyed || !socket.writable) return
  socket.write(encodeWsFrame(0xa, payload))
}

function sendWsClose(socket: Duplex): void {
  if (socket.destroyed || !socket.writable) return
  socket.write(encodeWsFrame(0x8, Buffer.alloc(0)))
}

function normalizeBrowserName(raw?: string): 'Chrome' | 'Edge' | 'Chromium' {
  const lower = (raw ?? '').toLowerCase()
  if (lower.includes('edge')) return 'Edge'
  if (lower.includes('chrome')) return 'Chrome'
  return 'Chromium'
}

function hashText(text: string): string {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 16)
}

export class BrowserBridge {
  private server: http.Server | null = null
  private closingPromise: Promise<void> | null = null
  private clients = new Map<string, ConnectedBrowser>()
  private watchTimer: NodeJS.Timeout | null = null
  private checkingWatches = new Set<string>()
  private watchSources = new Map<string, 'tab' | 'fetch' | 'builtin'>()
  private running = false
  private enabled = true
  private watchesEnabled = true
  private preferredPort = BROWSER_BRIDGE_PORT
  private activePort = BROWSER_BRIDGE_PORT
  private lastError: string | null = null
  private aiEvaluator?: WatchAiEvaluator
  private builtinFetcher?: BuiltinPageFetcher

  constructor(
    private readonly database: AppDatabase,
    private readonly extensionDir: string,
    private readonly onNotify: (notification: PetBubbleNotification) => void,
    private readonly onChanged?: (scope: 'browser') => void
  ) {}

  public setAiEvaluator(evaluator: WatchAiEvaluator): void {
    this.aiEvaluator = evaluator
  }

  public setBuiltinFetcher(fetcher: BuiltinPageFetcher | null): void {
    this.builtinFetcher = fetcher ?? undefined
    this.syncWatchTimer()
  }

  private syncWatchTimer(): void {
    const shouldTick = this.watchesEnabled && (this.enabled || Boolean(this.builtinFetcher))
    if (shouldTick && !this.watchTimer) {
      this.watchTimer = setInterval(() => {
        void this.tickWatches()
      }, 15_000)
    } else if (!shouldTick && this.watchTimer) {
      clearInterval(this.watchTimer)
      this.watchTimer = null
    }
  }

  public isRunning(): boolean {
    return this.running
  }

  public isEnabled(): boolean {
    return this.enabled
  }

  public setPort(port: number): void {
    const valid = Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : BROWSER_BRIDGE_PORT
    if (this.preferredPort === valid) return
    this.preferredPort = valid
    if (this.enabled) {
      this.stop()
      this.start()
    } else {
      this.activePort = valid
      this.onChanged?.('browser')
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (enabled) {
      this.start()
    } else {
      this.stop()
    }
    this.onChanged?.('browser')
  }

  public setWatchesEnabled(enabled: boolean): void {
    this.watchesEnabled = enabled
    this.syncWatchTimer()
    this.onChanged?.('browser')
  }

  public start(): void {
    if (!this.enabled || this.server) return
    if (this.closingPromise) {
      void this.closingPromise.finally(() => {
        if (this.enabled && !this.server) this.start()
      })
      return
    }
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, clients: this.clients.size }))
        return
      }
      res.writeHead(404)
      res.end('Not Found')
    })

    server.on('upgrade', (req, socket, head) => {
      const origin = String(req.headers.origin ?? '')
      // Strictly allow only browser extensions (block web pages & non-extension processes)
      const originAllowed =
        origin.startsWith('chrome-extension://') ||
        origin.startsWith('extension://')
      if (!originAllowed) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
        socket.destroy()
        return
      }

      const key = req.headers['sec-websocket-key']
      if (!key || typeof key !== 'string') {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
        socket.destroy()
        return
      }

      const accept = crypto
        .createHash('sha1')
        .update(key + WS_MAGIC_GUID)
        .digest('base64')

      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          '\r\n'
        ].join('\r\n')
      )

      this.attachClient(socket, head)
    })

    const maxOffset = this.preferredPort === BROWSER_BRIDGE_PORT ? AUTO_PORT_SPAN - 1 : 0
    let portOffset = 0

    const tryListen = () => {
      const candidatePort = this.preferredPort + portOffset
      this.activePort = candidatePort
      server.listen(candidatePort, '127.0.0.1')
    }

    server.on('error', (err: NodeJS.ErrnoException) => {
      if (this.server !== server) return
      if (err.code === 'EADDRINUSE' && portOffset < maxOffset) {
        portOffset += 1
        tryListen()
        return
      }
      this.running = false
      this.lastError =
        err.code === 'EADDRINUSE'
          ? `本地端口 ${this.activePort} 已被占用，请在下方更换其他端口`
          : err.message
      this.server = null
      this.onChanged?.('browser')
    })

    server.on('listening', () => {
      if (this.server !== server) return
      this.running = true
      this.lastError = null
      this.onChanged?.('browser')
    })

    this.server = server
    tryListen()
    this.syncWatchTimer()
  }

  public stop(stopWatches = false): void {
    if (stopWatches && this.watchTimer) {
      clearInterval(this.watchTimer)
      this.watchTimer = null
    }
    for (const client of this.clients.values()) {
      this.cleanupClient(client.info.id, '浏览器桥接已关闭')
      try {
        sendWsClose(client.socket)
        client.socket.destroy()
      } catch {
        // ignore
      }
    }
    this.clients.clear()
    if (this.server) {
      const closingServer = this.server
      this.server = null
      this.closingPromise = new Promise<void>((resolve) => {
        try {
          closingServer.closeAllConnections?.()
          closingServer.close(() => {
            this.closingPromise = null
            resolve()
          })
        } catch {
          this.closingPromise = null
          resolve()
        }
      })
    }
    this.running = false
    this.lastError = null
  }

  public getStatus(): BrowserBridgeStatus {
    return {
      running: this.running,
      enabled: this.enabled,
      watchesEnabled: this.watchesEnabled,
      port: this.activePort,
      preferredPort: this.preferredPort,
      lastError: this.lastError,
      extensionDir: this.extensionDir,
      clients: [...this.clients.values()]
        .map((c) => ({ ...c.info }))
        .sort((a, b) => b.lastActiveAt - a.lastActiveAt),
      watches: this.listWatches()
    }
  }

  public getConnectedSummaryForPrompt(): string {
    const clients = [...this.clients.values()].sort((a, b) => b.info.lastActiveAt - a.info.lastActiveAt)
    if (clients.length === 0) return ''
    const parts = clients.map((c) => {
      const tab = c.info.activeTab
      return tab?.title
        ? `${c.info.browser}（当前标签：${tab.title} - ${tab.url}）`
        : `${c.info.browser}（已连接）`
    })
    return `已连接浏览器：${parts.join('；')}`
  }

  private attachClient(socket: Duplex, head?: Buffer): void {
    const id = crypto.randomUUID()
    const now = Date.now()
    const client: ConnectedBrowser = {
      info: {
        id,
        browser: 'Chromium',
        version: '1.0.0',
        connectedAt: now,
        lastActiveAt: now
      },
      socket,
      buffer: head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0),
      fragments: [],
      fragmentsBytes: 0,
      pending: new Map()
    }
    this.clients.set(id, client)
    this.onChanged?.('browser')

    if (client.buffer.length > 0) {
      this.consumeFrames(client)
    }

    socket.on('data', (chunk: Buffer) => {
      client.buffer = Buffer.concat([client.buffer, chunk])
      this.consumeFrames(client)
    })

    socket.on('close', () => {
      this.cleanupClient(id, '浏览器插件连接已断开')
    })

    socket.on('error', () => {
      this.cleanupClient(id, '浏览器插件连接异常断开')
    })
  }

  private cleanupClient(id: string, reason: string): void {
    const client = this.clients.get(id)
    if (!client) return
    this.clients.delete(id)
    for (const [, p] of client.pending) {
      clearTimeout(p.timer)
      p.reject(new Error(reason))
    }
    client.pending.clear()
    this.onChanged?.('browser')
  }

  private consumeFrames(client: ConnectedBrowser): void {
    while (client.buffer.length >= 2) {
      const first = client.buffer[0]
      const second = client.buffer[1]
      const fin = (first & 0x80) !== 0
      const opcode = first & 0x0f
      const masked = (second & 0x80) !== 0
      let payloadLen = second & 0x7f
      let offset = 2

      if (payloadLen === 126) {
        if (client.buffer.length < 4) return
        payloadLen = client.buffer.readUInt16BE(2)
        offset = 4
      } else if (payloadLen === 127) {
        if (client.buffer.length < 10) return
        payloadLen = Number(client.buffer.readBigUInt64BE(2))
        offset = 10
      }

      if (!masked) {
        sendWsClose(client.socket)
        client.socket.destroy()
        this.cleanupClient(client.info.id, '收到未掩码的非法客户端帧')
        return
      }

      if (payloadLen > 10 * 1024 * 1024) {
        sendWsClose(client.socket)
        client.socket.destroy()
        this.cleanupClient(client.info.id, '收到异常超大数据帧，已断开连接')
        return
      }

      const maskLen = masked ? 4 : 0
      const totalLen = offset + maskLen + payloadLen
      if (client.buffer.length < totalLen) return

      const mask = masked ? client.buffer.subarray(offset, offset + 4) : null
      const rawPayload = Buffer.from(client.buffer.subarray(offset + maskLen, totalLen))
      client.buffer =
        totalLen === client.buffer.length
          ? Buffer.alloc(0)
          : Buffer.from(client.buffer.subarray(totalLen))

      if (mask) {
        for (let i = 0; i < rawPayload.length; i++) {
          rawPayload[i] ^= mask[i & 3]
        }
      }

      if (opcode === 0x8) {
        sendWsClose(client.socket)
        client.socket.destroy()
        this.cleanupClient(client.info.id, '浏览器插件主动断开连接')
        return
      }
      if (opcode === 0x9) {
        sendWsPong(client.socket, rawPayload)
        continue
      }
      if (opcode === 0xa) {
        continue
      }

      if (opcode === 0x1 || opcode === 0x0) {
        if (opcode === 0x1) {
          client.fragments = []
          client.fragmentsBytes = 0
        }
        client.fragmentsBytes += rawPayload.length
        if (client.fragmentsBytes > 10 * 1024 * 1024) {
          sendWsClose(client.socket)
          client.socket.destroy()
          this.cleanupClient(client.info.id, '分片消息超过 10MB 上限，已断开连接')
          return
        }
        client.fragments.push(rawPayload)
        if (fin) {
          const full = Buffer.concat(client.fragments).toString('utf8')
          client.fragments = []
          client.fragmentsBytes = 0
          this.handleMessage(client, full)
        }
      }
    }
  }

  private handleMessage(client: ConnectedBrowser, raw: string): void {
    let msg: IncomingRpcMessage
    try {
      msg = JSON.parse(raw) as IncomingRpcMessage
    } catch {
      return
    }

    if (msg.type === 'hello') {
      client.info.browser = normalizeBrowserName(msg.browser)
      if (msg.version) client.info.version = String(msg.version)
      if (msg.activeTab) client.info.activeTab = msg.activeTab
      client.info.lastActiveAt = Date.now()
      this.onChanged?.('browser')
      return
    }

    if (msg.type === 'active_tab') {
      client.info.activeTab = msg.activeTab ?? undefined
      client.info.lastActiveAt = Date.now()
      this.onChanged?.('browser')
      return
    }

    if (msg.type === 'ping') {
      sendWsText(client.socket, JSON.stringify({ type: 'pong', ts: Date.now() }))
      return
    }

    if (msg.type === 'response' && msg.id) {
      const pending = client.pending.get(msg.id)
      if (!pending) return
      client.pending.delete(msg.id)
      clearTimeout(pending.timer)
      if (msg.ok) {
        pending.resolve(msg.result)
      } else {
        pending.reject(new Error(msg.error || '浏览器执行失败'))
      }
    }
  }

  private pickClient(browser?: 'chrome' | 'edge'): ConnectedBrowser {
    const all = [...this.clients.values()].sort((a, b) => b.info.lastActiveAt - a.info.lastActiveAt)
    if (all.length === 0) {
      throw new Error(
        '尚未连接到 Chrome/Edge 浏览器插件。请在「设置 → 浏览器控制」中打开插件目录并在浏览器扩展管理页加载该插件。'
      )
    }
    if (browser) {
      const target = browser === 'edge' ? 'Edge' : 'Chrome'
      const matched = all.find((c) => c.info.browser === target)
      if (matched) return matched
      throw new Error(
        `当前未检测到 ${target} 插件连接（已连接：${all.map((c) => c.info.browser).join('、')}）。`
      )
    }
    return all[0]
  }

  public async sendCommand<T = unknown>(
    action: string,
    params: Record<string, unknown> = {},
    browser?: 'chrome' | 'edge',
    timeoutMs = 15_000
  ): Promise<{ browser: string; result: T }> {
    if (!this.enabled) {
      throw new Error('浏览器控制功能当前未开启，请在「设置 → 浏览器控制」中启用。')
    }
    const client = this.pickClient(browser)
    if (client.socket.destroyed || !client.socket.writable) {
      this.cleanupClient(client.info.id, '浏览器连接已失效')
      throw new Error('浏览器连接已断开，请稍后重试')
    }
    const id = crypto.randomUUID()
    const result = await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        client.pending.delete(id)
        reject(new Error(`浏览器操作超时（${action}）`))
      }, timeoutMs)

      client.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer
      })

      sendWsText(client.socket, JSON.stringify({ type: 'command', id, action, params }))
    })
    return { browser: client.info.browser, result }
  }

  // ---- Page Watch / Monitoring ----

  public listWatches(): BrowserPageWatch[] {
    const raw = this.database.getLocalState(WATCHES_STATE_KEY)
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      return (parsed as Partial<BrowserPageWatch>[]).map((w) => ({
        id: String(w.id ?? ''),
        name: String(w.name ?? ''),
        url: String(w.url ?? ''),
        browser: w.browser,
        mode: w.mode === 'change' ? 'change' : w.mode === 'ai' ? 'ai' : 'keyword',
        keyword: String(w.keyword ?? ''),
        interval_sec: Number(w.interval_sec) || 60,
        auto_reload: Boolean(w.auto_reload),
        pause_on_trigger: Boolean(w.pause_on_trigger),
        enabled: w.enabled !== false,
        last_checked_at: w.last_checked_at ?? null,
        last_triggered_at: w.last_triggered_at ?? null,
        last_excerpt: String(w.last_excerpt ?? ''),
        last_status: String(w.last_status ?? '等待首次检测'),
        created_at: Number(w.created_at) || 0,
        updated_at: Number(w.updated_at) || 0
      }))
    } catch {
      return []
    }
  }

  private persistWatches(watches: BrowserPageWatch[]): void {
    this.database.setLocalState(WATCHES_STATE_KEY, JSON.stringify(watches))
    this.onChanged?.('browser')
  }

  public saveWatch(
    input: Partial<Omit<BrowserPageWatch, 'browser'>> & {
      name: string
      url: string
      browser?: 'builtin' | 'chrome' | 'edge' | null | ''
    }
  ): BrowserPageWatch {
    const now = Date.now()
    const watches = this.listWatches()
    const normalizedUrl = input.url.trim()
    if (!/^https?:\/\//i.test(normalizedUrl)) {
      throw new Error('监控网址必须以 http:// 或 https:// 开头')
    }
    const normalizedBrowser: 'builtin' | 'chrome' | 'edge' | undefined =
      input.browser === 'builtin' || input.browser === 'chrome' || input.browser === 'edge'
        ? input.browser
        : undefined
    const interval = Math.max(15, Math.min(3600, Math.round(Number(input.interval_sec ?? 60) || 60)))

    if (input.id) {
      const idx = watches.findIndex((w) => w.id === input.id)
      if (idx === -1) throw new Error('未找到对应的网页监控任务')
      const existing = watches[idx]
      const updated: BrowserPageWatch = {
        ...existing,
        name: input.name.trim(),
        url: normalizedUrl,
        browser: input.browser !== undefined ? normalizedBrowser : existing.browser,
        mode: input.mode ?? existing.mode,
        keyword: input.keyword !== undefined ? input.keyword.trim() : existing.keyword,
        interval_sec: interval,
        auto_reload: input.auto_reload !== undefined ? input.auto_reload : existing.auto_reload,
        pause_on_trigger:
          input.pause_on_trigger !== undefined ? input.pause_on_trigger : existing.pause_on_trigger,
        enabled: input.enabled !== undefined ? input.enabled : existing.enabled,
        updated_at: now
      }
      watches[idx] = updated
      this.persistWatches(watches)
      return updated
    }

    const created: BrowserPageWatch = {
      id: crypto.randomUUID(),
      name: input.name.trim(),
      url: normalizedUrl,
      browser: normalizedBrowser,
      mode: input.mode ?? (input.keyword?.trim() ? 'keyword' : 'change'),
      keyword: input.keyword?.trim() ?? '',
      interval_sec: interval,
      auto_reload: input.auto_reload ?? false,
      pause_on_trigger: input.pause_on_trigger ?? false,
      enabled: input.enabled ?? true,
      last_checked_at: null,
      last_triggered_at: null,
      last_excerpt: '',
      last_status: '等待首次检测',
      created_at: now,
      updated_at: now
    }
    watches.unshift(created)
    this.persistWatches(watches)
    return created
  }

  public deleteWatch(id: string): void {
    const watches = this.listWatches().filter((w) => w.id !== id)
    this.persistWatches(watches)
  }

  public async checkWatchNow(id: string): Promise<{ ok: boolean; triggered: boolean; message: string }> {
    const watch = this.listWatches().find((w) => w.id === id)
    if (!watch) throw new Error('未找到对应的网页监控任务')
    return this.executeWatchCheck(watch, true)
  }

  private shouldUseBuiltinEngine(watch: BrowserPageWatch): boolean {
    if (watch.browser === 'builtin') return true
    if (watch.browser === 'chrome' || watch.browser === 'edge') return false
    // Auto mode: prefer connected external browser extension; fall back to builtin background engine
    if (this.enabled && this.clients.size > 0) return false
    return Boolean(this.builtinFetcher)
  }

  private async tickWatches(): Promise<void> {
    if (!this.watchesEnabled) return
    const now = Date.now()
    const watches = this.listWatches().filter((w) => w.enabled)
    for (const w of watches) {
      if (this.checkingWatches.has(w.id)) continue
      const useBuiltin = this.shouldUseBuiltinEngine(w)
      if (useBuiltin && !this.builtinFetcher) continue
      if (!useBuiltin && (!this.enabled || this.clients.size === 0)) continue
      const last = w.last_checked_at ?? 0
      if (now - last >= w.interval_sec * 1000) {
        void this.executeWatchCheck(w, false)
      }
    }
  }

  private async executeWatchCheck(
    watch: BrowserPageWatch,
    manual = false
  ): Promise<{ ok: boolean; triggered: boolean; message: string }> {
    if (this.checkingWatches.has(watch.id)) {
      return { ok: true, triggered: false, message: '正在检测中' }
    }
    this.checkingWatches.add(watch.id)
    try {
      let browserLabel = ''
      let result: {
        title: string
        url: string
        text: string
        source: 'tab' | 'fetch' | 'builtin'
      }

      if (this.shouldUseBuiltinEngine(watch)) {
        if (!this.builtinFetcher) {
          throw new Error('内置后台网页监控引擎不可用')
        }
        const fetched = await this.builtinFetcher(watch.url, 22_000)
        browserLabel = '内置后台'
        result = {
          title: fetched.title,
          url: fetched.url,
          text: fetched.text,
          source: 'builtin'
        }
      } else {
        const extBrowser =
          watch.browser === 'chrome' || watch.browser === 'edge' ? watch.browser : undefined
        const cmdRes = await this.sendCommand<{
          title: string
          url: string
          text: string
          source: 'tab' | 'fetch'
        }>(
          'check_watch',
          { url: watch.url, autoReload: watch.auto_reload },
          extBrowser,
          20_000
        )
        browserLabel = cmdRes.browser
        result = cmdRes.result
      }
      const browser = browserLabel

      const now = Date.now()
      // Re-fetch watch after async command to avoid stale state if user deleted/disabled mid-check
      const latestWatches = this.listWatches()
      const idx = latestWatches.findIndex((w) => w.id === watch.id)
      if (idx === -1) {
        return { ok: false, triggered: false, message: '监控任务已被删除' }
      }
      const currentWatch = latestWatches[idx]
      if (!manual && !currentWatch.enabled) {
        return { ok: true, triggered: false, message: '监控任务已暂停' }
      }

      const cleanText = String(result.text ?? '').replace(/\s+/g, ' ').trim()
      if (result.source === 'fetch' && cleanText.length < 60) {
        const spaHint = '后台抓取内容为空（该网站可能需在浏览器保持打开标签页才能渲染）'
        latestWatches[idx] = {
          ...currentWatch,
          last_checked_at: now,
          last_status: spaHint,
          updated_at: now
        }
        this.persistWatches(latestWatches)
        return { ok: true, triggered: false, message: spaHint }
      }
      const fingerprint = hashText(cleanText.slice(0, 6000))
      const prevExcerpt = currentWatch.last_excerpt
      const prevSource = this.watchSources.get(currentWatch.id)
      this.watchSources.set(currentWatch.id, result.source)
      let triggered = false
      let statusText = `已检测（${browser}）`
      let notifyBody = ''

      if (currentWatch.mode === 'ai') {
        if (!currentWatch.keyword) {
          statusText = '未填写 AI 判断条件，跳过检测'
        } else if (!this.aiEvaluator) {
          statusText = 'AI 评估服务不可用'
        } else {
          const evalRes = await this.aiEvaluator({
            name: currentWatch.name,
            title: result.title || currentWatch.name,
            url: result.url || currentWatch.url,
            text: cleanText,
            condition: currentWatch.keyword
          })
          const cooledDown =
            manual || !currentWatch.last_triggered_at || now - currentWatch.last_triggered_at > 10 * 60_000
          if (evalRes.shouldNotify && cooledDown) {
            triggered = true
            notifyBody = evalRes.summary
          }
          statusText = evalRes.shouldNotify
            ? `AI 判定触发：${evalRes.summary.slice(0, 48)}`
            : `AI 判定未触发：${evalRes.summary.slice(0, 48)}`
        }
      } else if (currentWatch.mode === 'keyword') {
        if (!currentWatch.keyword) {
          statusText = '未配置关键词，跳过匹配'
        } else {
          const kw = currentWatch.keyword.toLowerCase()
          const idxMatch = cleanText.toLowerCase().indexOf(kw)
          if (idxMatch >= 0) {
            const snippetStart = Math.max(0, idxMatch - 24)
            const snippet = cleanText.slice(snippetStart, idxMatch + currentWatch.keyword.length + 36)
            const cooledDown =
              manual || !currentWatch.last_triggered_at || now - currentWatch.last_triggered_at > 10 * 60_000
            if (cooledDown) {
              triggered = true
              notifyBody = `在「${result.title || currentWatch.name}」检测到关键词「${currentWatch.keyword}」：…${snippet}…`
            }
            statusText = `已匹配关键词「${currentWatch.keyword}」`
          } else {
            statusText = `未出现关键词「${currentWatch.keyword}」`
          }
        }
      } else {
        if (prevSource && prevSource !== result.source) {
          // Source switched between open tab DOM and background fetch; re-baseline to avoid false alert
          statusText = '已重新同步页面基准，持续监控中'
        } else if (prevExcerpt && prevExcerpt !== fingerprint) {
          triggered = true
          notifyBody = `网页「${result.title || currentWatch.name}」的内容刚刚发生了变化。`
          statusText = '检测到页面变化'
        } else if (!prevExcerpt) {
          statusText = '已记录初始基准，持续监控中'
        } else {
          statusText = '页面暂无变化'
        }
      }

      const shouldPause = triggered && currentWatch.pause_on_trigger
      latestWatches[idx] = {
        ...currentWatch,
        enabled: shouldPause ? false : currentWatch.enabled,
        last_checked_at: now,
        last_triggered_at: triggered ? now : currentWatch.last_triggered_at,
        last_excerpt: fingerprint,
        last_status: shouldPause ? `${statusText}（已触发并自动暂停）` : statusText,
        updated_at: now
      }
      this.persistWatches(latestWatches)

      if (triggered && notifyBody) {
        this.onNotify({
          id: crypto.randomUUID(),
          kind: 'browser_watch',
          title: `网页监控提醒 · ${currentWatch.name}`,
          body: notifyBody,
          actions: [
            {
              id: 'open_watched_url',
              label: '打开网页',
              kind: 'primary',
              payload: { url: currentWatch.url, browser: currentWatch.browser }
            }
          ],
          created_at: now
        })
      }

      return { ok: true, triggered, message: statusText }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const watches = this.listWatches()
      const idx = watches.findIndex((w) => w.id === watch.id)
      if (idx >= 0) {
        watches[idx] = {
          ...watches[idx],
          last_checked_at: Date.now(),
          last_status: `检测失败：${msg.slice(0, 60)}`,
          updated_at: Date.now()
        }
        this.persistWatches(watches)
      }
      return { ok: false, triggered: false, message: msg }
    } finally {
      this.checkingWatches.delete(watch.id)
    }
  }
}
