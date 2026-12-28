import { BrowserWindow, app } from 'electron'

export const WEB_WATCH_PARTITION = 'persist:deskpet-web-watch'

export interface BuiltinWatchFetchResult {
  title: string
  url: string
  text: string
}

const EXTRACT_PAGE_SCRIPT = `(() => {
  const title = document.title || '';
  const url = location.href || '';
  const body = document.body;
  if (!body) return { title, url, text: '' };
  const raw = (body.innerText || body.textContent || '').replace(/\\s+/g, ' ').trim();
  return { title, url, text: raw.slice(0, 20000) };
})()`

function buildCleanUserAgent(): string {
  const base = app.userAgentFallback || ''
  const cleaned = base
    .replace(/\s*Electron\/[^\s]+/gi, '')
    .replace(/\s*DeskPet\/[^\s]+/gi, '')
    .trim()
  return (
    cleaned ||
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  )
}

export class BuiltinWebWatcher {
  private loginWindow: BrowserWindow | null = null
  private activeFetchWindow: BrowserWindow | null = null
  private disposed = false
  private queueTail: Promise<unknown> = Promise.resolve()

  /**
   * Fetch and render a webpage silently in an off-screen Chromium window
   * sharing the persistent watch session (cookies/localStorage preserved).
   */
  public fetchPage(url: string, timeoutMs = 20_000): Promise<BuiltinWatchFetchResult> {
    if (this.disposed) {
      return Promise.reject(new Error('内置后台网页监控已停止'))
    }
    const task = this.queueTail
      .catch(() => {})
      .then(() => this.runSingleFetch(url, timeoutMs))
    this.queueTail = task
    return task
  }

  private async runSingleFetch(url: string, timeoutMs: number): Promise<BuiltinWatchFetchResult> {
    if (this.disposed) {
      throw new Error('内置后台网页监控已停止')
    }
    if (!/^https?:\/\//i.test(url)) {
      throw new Error('仅支持 http:// 或 https:// 网址')
    }

    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: {
        partition: WEB_WATCH_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    })
    this.activeFetchWindow = win

    win.webContents.setAudioMuted(true)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const ua = buildCleanUserAgent()

    let timeoutHandle: NodeJS.Timeout | null = null

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const onFinish = () => done()
        const onFail = (
          _e: Electron.Event,
          errorCode: number,
          errorDesc: string,
          _validatedUrl: string,
          isMainFrame: boolean
        ) => {
          // Ignore subresource failures or benign aborts (-3)
          if (!isMainFrame || errorCode === -3) return
          done(new Error(`加载失败 (${errorCode}): ${errorDesc || '网络错误'}`))
        }
        const done = (err?: Error) => {
          if (settled) return
          settled = true
          if (timeoutHandle) {
            clearTimeout(timeoutHandle)
            timeoutHandle = null
          }
          if (!win.isDestroyed()) {
            win.webContents.removeListener('did-finish-load', onFinish)
            win.webContents.removeListener('did-fail-load', onFail)
          }
          if (err) reject(err)
          else resolve()
        }

        timeoutHandle = setTimeout(() => {
          done(new Error('内置后台加载网页超时'))
        }, timeoutMs)

        win.webContents.on('did-finish-load', onFinish)
        win.webContents.on('did-fail-load', onFail)

        void win.loadURL(url, { userAgent: ua }).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err)
          // ERR_ABORTED (-3) can happen on normal client-side redirects
          if (msg.includes('ERR_ABORTED') || msg.includes('-3')) return
          done(err instanceof Error ? err : new Error(msg))
        })
      })

      // Give SPA frameworks (React/Vue/Next) a brief moment to hydrate DOM content
      const deadline = Date.now() + 2600
      let result: BuiltinWatchFetchResult = { title: '', url, text: '' }
      while (!win.isDestroyed()) {
        await new Promise((r) => setTimeout(r, 650))
        if (win.isDestroyed()) break
        const extracted = (await win.webContents.executeJavaScript(
          EXTRACT_PAGE_SCRIPT,
          true
        )) as BuiltinWatchFetchResult
        result = {
          title: String(extracted?.title ?? ''),
          url: String(extracted?.url ?? url),
          text: String(extracted?.text ?? '')
        }
        if (result.text.length >= 120 || Date.now() >= deadline) {
          break
        }
      }
      return result
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle)
      if (this.activeFetchWindow === win) {
        this.activeFetchWindow = null
      }
      if (!win.isDestroyed()) {
        win.destroy()
      }
    }
  }

  /**
   * Open a visible login window sharing the same persistent partition so the user
   * can sign in once to sites that require authentication.
   */
  public openLoginWindow(url: string): void {
    const targetUrl = /^https?:\/\//i.test(url.trim()) ? url.trim() : 'https://example.com'
    const ua = buildCleanUserAgent()
    let hostLabel = targetUrl
    try {
      hostLabel = new URL(targetUrl).hostname
    } catch {
      // keep raw
    }

    if (this.loginWindow && !this.loginWindow.isDestroyed()) {
      this.loginWindow.setTitle(`网页监控登录 · ${hostLabel}（登录完成后关闭此窗口即可）`)
      if (this.loginWindow.isMinimized()) this.loginWindow.restore()
      this.loginWindow.show()
      this.loginWindow.focus()
      void this.loginWindow.loadURL(targetUrl, { userAgent: ua }).catch(() => {})
      return
    }

    const win = new BrowserWindow({
      width: 1120,
      height: 760,
      title: `网页监控登录 · ${hostLabel}（登录完成后关闭此窗口即可）`,
      autoHideMenuBar: true,
      webPreferences: {
        partition: WEB_WATCH_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    this.loginWindow = win
    win.on('closed', () => {
      if (this.loginWindow === win) {
        this.loginWindow = null
      }
    })
    // Allow OAuth/SSO popups inside the same persistent session
    win.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
      if (/^https?:\/\//i.test(popupUrl)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 600,
            height: 720,
            autoHideMenuBar: true,
            webPreferences: {
              partition: WEB_WATCH_PARTITION,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true
            }
          }
        }
      }
      return { action: 'deny' }
    })

    void win.loadURL(targetUrl, { userAgent: ua }).catch(() => {})
  }

  public dispose(): void {
    this.disposed = true
    if (this.activeFetchWindow && !this.activeFetchWindow.isDestroyed()) {
      this.activeFetchWindow.destroy()
      this.activeFetchWindow = null
    }
    if (this.loginWindow && !this.loginWindow.isDestroyed()) {
      this.loginWindow.destroy()
      this.loginWindow = null
    }
  }
}
