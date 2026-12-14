import path from 'node:path'
import fs from 'node:fs'
import { app, BrowserWindow, Menu, nativeImage, nativeTheme, screen, shell } from 'electron'
import type { AppDatabase } from '../db'
import type { SettingsService } from '../services/settings-service'

const BASE_PET_SIZE = 92
const TOAST_BUBBLE_WIDTH = 256
const TOAST_EXTRA_HEIGHT = 156
const DEFAULT_BUBBLE_WIDTH = 360
const DEFAULT_BUBBLE_HEIGHT = 460
const MIN_BUBBLE_WIDTH = 260
const MIN_BUBBLE_HEIGHT = 280

export type ResizeDir = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se'

export class WindowManager {
  public mainWindow: BrowserWindow | null = null
  public petWindow: BrowserWindow | null = null
  public isQuitting = false
  public onExpandedChange?: (expanded: boolean) => void
  private petExpanded = false
  private petToast = false
  private petAnchor: { x: number; y: number } | null = null
  private dragStartCursor: { x: number; y: number } | null = null
  private dragStartWinPos: { x: number; y: number } | null = null
  private resizeStartCursor: { x: number; y: number } | null = null
  private resizeStartBounds: Electron.Rectangle | null = null
  private resizeDir: ResizeDir = 'nw'
  private isResizingBubble = false
  private bubbleWidth = DEFAULT_BUBBLE_WIDTH
  private bubbleHeight = DEFAULT_BUBBLE_HEIGHT
  private dockedEdge: 'left' | 'right' | null = null
  private edgeHidden = false
  private edgeHideTimer: NodeJS.Timeout | null = null
  private edgeAnimTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly database: AppDatabase,
    private readonly settingsService: SettingsService
  ) {
    const savedSize = this.database.getLocalState('pet_bubble_size')
    if (savedSize) {
      try {
        const parsed = JSON.parse(savedSize) as { width?: number; height?: number }
        if (parsed.width) {
          this.bubbleWidth = Math.max(MIN_BUBBLE_WIDTH, parsed.width)
        }
        if (parsed.height) {
          this.bubbleHeight = Math.max(MIN_BUBBLE_HEIGHT, parsed.height)
        }
      } catch {
        // Use defaults
      }
    }
  }

  private getPreloadPath(): string {
    return path.join(__dirname, '../preload/index.cjs')
  }

  private getAppIconPath(filename: 'icon.ico' | 'icon.png'): string | undefined {
    const candidates = [
      path.join(process.resourcesPath, 'build', filename),
      path.join(app.getAppPath(), 'build', filename),
      path.join(__dirname, '../../build', filename)
    ]
    for (const p of candidates) {
      if (fs.existsSync(p)) return p
    }
    return undefined
  }

  private getAppIcon(): Electron.NativeImage | undefined {
    const p =
      process.platform === 'win32'
        ? (this.getAppIconPath('icon.ico') ?? this.getAppIconPath('icon.png'))
        : (this.getAppIconPath('icon.png') ?? this.getAppIconPath('icon.ico'))
    if (p) {
      const img = nativeImage.createFromPath(p)
      if (!img.isEmpty()) return img
    }
    return undefined
  }

  private loadRenderer(win: BrowserWindow, page: 'main' | 'pet'): void {
    win.webContents.on('did-fail-load', (_e, code, desc, url) => {
      console.error(`[Window:${page}] did-fail-load (${code}): ${desc} -> ${url}`)
    })
    if (process.env.ELECTRON_RENDERER_URL) {
      const base = process.env.ELECTRON_RENDERER_URL.replace(/\/+$/, '')
      void win.loadURL(`${base}/${page}/index.html`)
    } else {
      void win.loadFile(path.join(__dirname, `../renderer/${page}/index.html`))
    }
  }

  public createMainWindow(showOnReady = true): BrowserWindow {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (showOnReady) {
        this.mainWindow.show()
        this.mainWindow.focus()
      }
      return this.mainWindow
    }

    const theme = this.settingsService.get().theme
    const isDark = theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors)

    const win = new BrowserWindow({
      width: 1180,
      height: 760,
      minWidth: 880,
      minHeight: 600,
      show: false,
      title: 'DeskPet',
      icon: this.getAppIcon(),
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
      ...(process.platform === 'darwin'
        ? { trafficLightPosition: { x: 14, y: 11 } }
        : {
            titleBarOverlay: {
              color: '#00000000',
              symbolColor: isDark ? '#A1A1A6' : '#6E6E73',
              height: 36
            }
          }),
      backgroundColor: isDark ? '#141416' : '#FBFBFD',
      webPreferences: {
        preload: this.getPreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })

    win.setMenuBarVisibility(false)
    win.on('ready-to-show', () => {
      if (showOnReady) {
        win.show()
      }
    })

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        void shell.openExternal(url)
      }
      return { action: 'deny' }
    })

    win.webContents.on('will-navigate', (event, url) => {
      const currentUrl = win.webContents.getURL()
      if (url !== currentUrl && (url.startsWith('http://') || url.startsWith('https://'))) {
        if (!process.env.ELECTRON_RENDERER_URL || !url.startsWith(process.env.ELECTRON_RENDERER_URL)) {
          event.preventDefault()
          void shell.openExternal(url)
        }
      }
    })

    win.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault()
        win.hide()
      }
    })

    this.loadRenderer(win, 'main')
    this.mainWindow = win
    return win
  }

  public openMainWindow(route?: string): void {
    // Collapse pet popup bubble cleanly when opening Main Window / Settings
    if (this.petExpanded) {
      this.setPetExpanded(false)
      this.petWindow?.webContents.send('pet:collapse')
    }

    const win = this.createMainWindow()
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    if (route) {
      if (win.webContents.isLoading()) {
        win.webContents.once('did-finish-load', () => {
          win.webContents.send('main:navigate', route)
        })
      } else {
        win.webContents.send('main:navigate', route)
      }
    }
  }

  private getPetCollapsedSize(): number {
    const scale = Math.max(0.5, Math.min(1.6, this.settingsService.get().pet_scale || 1))
    return Math.round(BASE_PET_SIZE * scale)
  }

  private getLockedPetSize(): { width: number; height: number } {
    if (this.petExpanded) {
      return { width: this.bubbleWidth, height: this.bubbleHeight }
    }
    const size = this.getPetCollapsedSize()
    if (this.petToast) {
      return { width: TOAST_BUBBLE_WIDTH, height: size + TOAST_EXTRA_HEIGHT }
    }
    return { width: size, height: size }
  }

  private getInitialPetPosition(size: number): { x: number; y: number } {
    const saved = this.database.getLocalState('pet_window_pos')
    if (saved) {
      try {
        const pos = JSON.parse(saved) as { x: number; y: number }
        const displays = screen.getAllDisplays()
        const onScreen = displays.some((d) => {
          const wa = d.workArea
          return (
            pos.x >= wa.x - size / 2 &&
            pos.x <= wa.x + wa.width - size / 2 &&
            pos.y >= wa.y - size / 2 &&
            pos.y <= wa.y + wa.height - size / 2
          )
        })
        if (onScreen) return pos
      } catch {
        // Fallback to default
      }
    }
    const wa = screen.getPrimaryDisplay().workArea
    return {
      x: wa.x + wa.width - size - 24,
      y: wa.y + wa.height - size - 24
    }
  }

  public createPetWindow(): BrowserWindow {
    if (this.petWindow && !this.petWindow.isDestroyed()) {
      return this.petWindow
    }

    const size = this.getPetCollapsedSize()
    const pos = this.getInitialPetPosition(size)
    this.petAnchor = pos

    const win = new BrowserWindow({
      width: size,
      height: size,
      x: pos.x,
      y: pos.y,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: false,
      icon: this.getAppIcon(),
      focusable: true,
      webPreferences: {
        preload: this.getPreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })

    win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        void shell.openExternal(url)
      }
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (event, url) => {
      const currentUrl = win.webContents.getURL()
      if (url !== currentUrl && (url.startsWith('http://') || url.startsWith('https://'))) {
        if (!process.env.ELECTRON_RENDERER_URL || !url.startsWith(process.env.ELECTRON_RENDERER_URL)) {
          event.preventDefault()
          void shell.openExternal(url)
        }
      }
    })
    this.loadRenderer(win, 'pet')
    this.petWindow = win

    win.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault()
        this.togglePetVisible(false)
      }
    })

    win.on('closed', () => {
      this.clearEdgeTimers()
      if (this.petWindow === win) {
        this.petWindow = null
      }
      this.petExpanded = false
      this.petToast = false
      this.edgeHidden = false
      this.onExpandedChange?.(false)
    })

    // Click outside the expanded pet bubble -> auto-collapse immediately
    win.on('blur', () => {
      if (!this.petExpanded || this.isResizingBubble) return
      setTimeout(() => {
        if (this.petWindow && !this.petWindow.isDestroyed() && !this.petWindow.isFocused() && this.petExpanded && !this.isResizingBubble) {
          this.setPetExpanded(false)
          this.petWindow.webContents.send('pet:collapse')
        }
      }, 90)
    })

    if (this.settingsService.get().pet_visible) {
      win.once('ready-to-show', () => {
        win.showInactive()
        this.applyPetClickThrough()
      })
    } else {
      win.hide()
    }
    return win
  }

  public applyPetClickThrough(force?: boolean): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return
    const enabled = force ?? this.settingsService.get().pet_click_through
    if (enabled) {
      if (this.petExpanded) {
        this.setPetExpanded(false)
        this.petWindow.webContents.send('pet:collapse')
      }
      this.petWindow.setIgnoreMouseEvents(true, { forward: true })
    } else {
      this.petWindow.setIgnoreMouseEvents(false)
    }
  }

  public togglePetVisible(force?: boolean): boolean {
    const win = this.createPetWindow()
    const nextVisible = force !== undefined ? force : !win.isVisible()
    if (nextVisible) {
      win.showInactive()
    } else {
      this.clearEdgeTimers()
      this.edgeHidden = false
      this.petToast = false
      this.setPetExpanded(false)
      win.webContents.send('pet:collapse')
      win.hide()
    }
    this.settingsService.update({ pet_visible: nextVisible })
    return nextVisible
  }

  public applyPetScale(): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return
    if (this.petExpanded || this.petToast) return
    this.clearEdgeTimers()
    this.edgeHidden = false
    const size = this.getPetCollapsedSize()
    const base = this.petAnchor ?? this.petWindow.getBounds()
    const wa = screen.getDisplayMatching({ x: base.x, y: base.y, width: size, height: size }).workArea
    let x = base.x
    if (this.dockedEdge === 'left') {
      x = wa.x + 4
    } else if (this.dockedEdge === 'right') {
      x = wa.x + wa.width - size - 4
    } else {
      x = Math.max(wa.x + 4, Math.min(x, wa.x + wa.width - size - 4))
    }
    const y = Math.max(wa.y + 4, Math.min(base.y, wa.y + wa.height - size - 4))
    this.petAnchor = { x: Math.round(x), y: Math.round(y) }
    this.petWindow.setBounds({ x: this.petAnchor.x, y: this.petAnchor.y, width: size, height: size })
    if (this.dockedEdge && this.settingsService.get().pet_edge_hide) {
      this.scheduleEdgeHide(600)
    }
  }

  public setPetToast(active: boolean): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return
    if (this.petExpanded) return
    if (this.petToast === active) return

    const collapsedSize = this.getPetCollapsedSize()
    const current = this.petWindow.getBounds()

    if (active) {
      this.clearEdgeTimers()
      this.edgeHidden = false
      const anchor = this.petAnchor ?? { x: current.x, y: current.y }
      this.petAnchor = anchor
      const display = screen.getDisplayMatching({
        x: anchor.x,
        y: anchor.y,
        width: collapsedSize,
        height: collapsedSize
      })
      const wa = display.workArea
      const toastW = TOAST_BUBBLE_WIDTH
      const toastH = collapsedSize + TOAST_EXTRA_HEIGHT
      const targetX = Math.max(
        wa.x + 8,
        Math.min(anchor.x + collapsedSize - toastW, wa.x + wa.width - toastW - 8)
      )
      const targetY = Math.max(wa.y + 8, anchor.y + collapsedSize - toastH)

      this.petWindow.setIgnoreMouseEvents(false)
      this.petWindow.setBounds({
        x: Math.round(targetX),
        y: Math.round(targetY),
        width: toastW,
        height: toastH
      })
    } else {
      const anchor = this.petAnchor ?? { x: current.x, y: current.y }
      this.petWindow.setBounds({
        x: Math.round(anchor.x),
        y: Math.round(anchor.y),
        width: collapsedSize,
        height: collapsedSize
      })
    }

    this.petToast = active
    if (!active && this.settingsService.get().pet_click_through) {
      this.petWindow.setIgnoreMouseEvents(true, { forward: true })
    }
    if (!active && this.dockedEdge && this.settingsService.get().pet_edge_hide) {
      this.scheduleEdgeHide(600)
    }
  }

  public setPetExpanded(expanded: boolean): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return
    if (this.petExpanded === expanded) return

    const collapsedSize = this.getPetCollapsedSize()
    const current = this.petWindow.getBounds()

    if (expanded) {
      this.clearEdgeTimers()
      const anchor =
        (this.petToast || this.edgeHidden) && this.petAnchor
          ? this.petAnchor
          : { x: current.x, y: current.y }
      this.edgeHidden = false
      this.petAnchor = anchor
      this.petToast = false
      const display = screen.getDisplayMatching({
        x: anchor.x,
        y: anchor.y,
        width: collapsedSize,
        height: collapsedSize
      })
      const wa = display.workArea
      const effectiveW = Math.min(this.bubbleWidth, Math.max(280, wa.width - 16))
      const effectiveH = Math.min(this.bubbleHeight, Math.max(320, wa.height - 16))
      const openRight = anchor.x < wa.x + wa.width / 2
      const targetX = openRight
        ? Math.min(anchor.x, wa.x + wa.width - effectiveW - 8)
        : Math.max(wa.x + 8, anchor.x + collapsedSize - effectiveW)
      const targetY = Math.max(wa.y + 8, anchor.y + collapsedSize - effectiveH)

      this.petWindow.setIgnoreMouseEvents(false)
      this.petWindow.setBounds({
        x: Math.round(targetX),
        y: Math.round(targetY),
        width: effectiveW,
        height: effectiveH
      })
      this.petWindow.focus()
    } else {
      this.petToast = false
      const anchor = this.petAnchor ?? { x: current.x, y: current.y }
      this.petWindow.setBounds({
        x: Math.round(anchor.x),
        y: Math.round(anchor.y),
        width: collapsedSize,
        height: collapsedSize
      })
    }

    this.petExpanded = expanded
    this.onExpandedChange?.(expanded)
    if (!expanded && this.settingsService.get().pet_click_through) {
      this.petWindow.setIgnoreMouseEvents(true, { forward: true })
    }
    if (!expanded && this.dockedEdge && this.settingsService.get().pet_edge_hide) {
      this.scheduleEdgeHide(600)
    }
  }

  public setPetIgnoreMouse(ignore: boolean, bypassClickThrough = false): void {
    if (!this.petWindow || this.petWindow.isDestroyed() || this.petExpanded || this.petToast) return
    if (this.settingsService.get().pet_click_through && !bypassClickThrough) {
      this.petWindow.setIgnoreMouseEvents(true, { forward: true })
      return
    }
    this.petWindow.setIgnoreMouseEvents(ignore, { forward: true })
  }

  private clearEdgeTimers(): void {
    if (this.edgeHideTimer) {
      clearTimeout(this.edgeHideTimer)
      this.edgeHideTimer = null
    }
    if (this.edgeAnimTimer) {
      clearInterval(this.edgeAnimTimer)
      this.edgeAnimTimer = null
    }
  }

  private animatePetX(targetX: number, y: number, width: number, height: number): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return
    if (this.edgeAnimTimer) {
      clearInterval(this.edgeAnimTimer)
      this.edgeAnimTimer = null
    }
    const startX = this.petWindow.getBounds().x
    const delta = targetX - startX
    if (Math.abs(delta) <= 2) {
      this.petWindow.setBounds({ x: Math.round(targetX), y: Math.round(y), width, height })
      return
    }
    let step = 0
    const totalSteps = 8
    this.edgeAnimTimer = setInterval(() => {
      if (!this.petWindow || this.petWindow.isDestroyed() || this.petExpanded || this.petToast || this.dragStartCursor) {
        if (this.edgeAnimTimer) {
          clearInterval(this.edgeAnimTimer)
          this.edgeAnimTimer = null
        }
        return
      }
      step += 1
      const t = step / totalSteps
      const eased = 1 - (1 - t) * (1 - t)
      const curX = Math.round(startX + delta * eased)
      this.petWindow.setBounds({ x: curX, y: Math.round(y), width, height })
      if (step >= totalSteps && this.edgeAnimTimer) {
        clearInterval(this.edgeAnimTimer)
        this.edgeAnimTimer = null
      }
    }, 16)
  }

  private scheduleEdgeHide(delayMs = 420): void {
    this.clearEdgeTimers()
    if (!this.dockedEdge || !this.settingsService.get().pet_edge_hide) return
    this.edgeHideTimer = setTimeout(() => {
      this.edgeHideTimer = null
      if (
        !this.petWindow ||
        this.petWindow.isDestroyed() ||
        !this.dockedEdge ||
        this.petExpanded ||
        this.petToast ||
        this.dragStartCursor ||
        !this.settingsService.get().pet_edge_hide
      ) {
        return
      }
      const b = this.petWindow.getBounds()
      const { width, height } = this.getLockedPetSize()
      const wa = screen.getDisplayMatching(b).workArea
      const anchorX = this.petAnchor?.x ?? b.x
      const anchorY = this.petAnchor?.y ?? b.y
      // Prevent peek-in/peek-out bounce if cursor is still in the docked edge zone
      const cursor = screen.getCursorScreenPoint()
      const inY = cursor.y >= anchorY - 10 && cursor.y <= anchorY + height + 10
      const inX =
        this.dockedEdge === 'left'
          ? cursor.x >= wa.x - 4 && cursor.x <= anchorX + width + 10
          : cursor.x >= anchorX - 10 && cursor.x <= wa.x + wa.width + 4
      if (inX && inY) {
        this.scheduleEdgeHide(320)
        return
      }
      const hiddenX =
        this.dockedEdge === 'left'
          ? wa.x - Math.round(width * 0.56)
          : wa.x + wa.width - Math.round(width * 0.44)
      this.edgeHidden = true
      this.animatePetX(hiddenX, anchorY, width, height)
    }, delayMs)
  }

  public revealPetFromEdge(clearDock = true): void {
    this.clearEdgeTimers()
    if (clearDock) this.dockedEdge = null
    if (!this.edgeHidden || !this.petWindow || this.petWindow.isDestroyed() || this.petExpanded || this.petToast) {
      this.edgeHidden = false
      return
    }
    const { width, height } = this.getLockedPetSize()
    const b = this.petWindow.getBounds()
    const targetX = this.petAnchor?.x ?? b.x
    const targetY = this.petAnchor?.y ?? b.y
    this.edgeHidden = false
    this.animatePetX(targetX, targetY, width, height)
  }

  public setPetEdgeHover(hovered: boolean): void {
    if (!this.dockedEdge || this.petExpanded || this.petToast || this.dragStartCursor) return
    if (hovered) {
      this.revealPetFromEdge(false)
    } else if (this.settingsService.get().pet_edge_hide) {
      this.scheduleEdgeHide(380)
    }
  }

  public startPetDrag(): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return
    this.clearEdgeTimers()
    this.edgeHidden = false
    this.dragStartCursor = screen.getCursorScreenPoint()
    const b = this.petWindow.getBounds()
    this.dragStartWinPos = { x: b.x, y: b.y }
  }

  public updatePetDrag(): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return
    if (!this.dragStartCursor || !this.dragStartWinPos) return
    const cursor = screen.getCursorScreenPoint()
    const nextX = Math.round(this.dragStartWinPos.x + (cursor.x - this.dragStartCursor.x))
    const nextY = Math.round(this.dragStartWinPos.y + (cursor.y - this.dragStartCursor.y))
    // Always pass locked width & height via setBounds to prevent Windows DPI window-growth bug!
    const { width, height } = this.getLockedPetSize()
    this.petWindow.setBounds({ x: nextX, y: nextY, width, height })
    if (!this.petExpanded) {
      if (this.petToast) {
        const collapsedSize = this.getPetCollapsedSize()
        this.petAnchor = {
          x: nextX + width - collapsedSize,
          y: nextY + height - collapsedSize
        }
      } else {
        this.petAnchor = { x: nextX, y: nextY }
      }
    }
  }

  public endPetDrag(): void {
    this.dragStartCursor = null
    this.dragStartWinPos = null
    this.snapPetToEdge()
  }

  public nudgePetPosition(dx: number): { moved: boolean; hitEdge: boolean } {
    if (
      !this.petWindow ||
      this.petWindow.isDestroyed() ||
      this.petExpanded ||
      this.petToast ||
      this.dragStartCursor ||
      this.dockedEdge
    ) {
      return { moved: false, hitEdge: false }
    }
    const b = this.petWindow.getBounds()
    const wa = screen.getDisplayMatching(b).workArea
    const minX = wa.x + 8
    const maxX = Math.max(minX, wa.x + wa.width - b.width - 8)
    const rawNextX = Math.round(b.x + dx)
    const clampedX = Math.max(minX, Math.min(maxX, rawNextX))
    const hitEdge = clampedX !== rawNextX
    if (clampedX === b.x) {
      return { moved: false, hitEdge: true }
    }
    this.petWindow.setBounds({ x: clampedX, y: b.y, width: b.width, height: b.height })
    this.petAnchor = { x: clampedX, y: b.y }
    return { moved: true, hitEdge }
  }

  public startBubbleResize(dir: ResizeDir = 'nw'): void {
    if (!this.petWindow || this.petWindow.isDestroyed() || !this.petExpanded) return
    this.isResizingBubble = true
    this.resizeDir = dir
    this.resizeStartCursor = screen.getCursorScreenPoint()
    this.resizeStartBounds = this.petWindow.getBounds()
  }

  public updateBubbleResize(): void {
    if (!this.petWindow || this.petWindow.isDestroyed() || !this.petExpanded) return
    if (!this.resizeStartCursor || !this.resizeStartBounds) return
    const cursor = screen.getCursorScreenPoint()
    const wa = screen.getDisplayMatching(this.resizeStartBounds).workArea
    const maxW = Math.max(MIN_BUBBLE_WIDTH, wa.width - 24)
    const maxH = Math.max(MIN_BUBBLE_HEIGHT, wa.height - 24)

    const dx = cursor.x - this.resizeStartCursor.x
    const dy = cursor.y - this.resizeStartCursor.y
    const b = this.resizeStartBounds

    let left = b.x
    let top = b.y
    let right = b.x + b.width
    let bottom = b.y + b.height

    if (this.resizeDir.includes('w')) {
      const nextW = Math.max(MIN_BUBBLE_WIDTH, Math.min(maxW, b.width - dx))
      left = right - nextW
    }
    if (this.resizeDir.includes('e')) {
      const nextW = Math.max(MIN_BUBBLE_WIDTH, Math.min(maxW, b.width + dx))
      right = left + nextW
    }
    if (this.resizeDir.includes('n')) {
      const nextH = Math.max(MIN_BUBBLE_HEIGHT, Math.min(maxH, b.height - dy))
      top = bottom - nextH
    }
    if (this.resizeDir.includes('s')) {
      const nextH = Math.max(MIN_BUBBLE_HEIGHT, Math.min(maxH, b.height + dy))
      bottom = top + nextH
    }

    const nextW = Math.round(right - left)
    const nextH = Math.round(bottom - top)
    this.bubbleWidth = nextW
    this.bubbleHeight = nextH
    this.petWindow.setBounds({
      x: Math.round(left),
      y: Math.round(top),
      width: nextW,
      height: nextH
    })
  }

  public endBubbleResize(): void {
    this.isResizingBubble = false
    this.resizeStartCursor = null
    this.resizeStartBounds = null
    this.database.setLocalState(
      'pet_bubble_size',
      JSON.stringify({ width: this.bubbleWidth, height: this.bubbleHeight })
    )
  }

  public snapPetToEdge(): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return
    this.clearEdgeTimers()
    const bounds = this.petWindow.getBounds()
    const { width, height } = this.getLockedPetSize()
    const wa = screen.getDisplayMatching(bounds).workArea
    const snapDist = 28
    let x = bounds.x
    let y = bounds.y
    let nextDock: 'left' | 'right' | null = null

    if (x <= wa.x + snapDist) {
      x = wa.x + 4
      nextDock = 'left'
    } else if (x + width >= wa.x + wa.width - snapDist) {
      x = wa.x + wa.width - width - 4
      nextDock = 'right'
    }
    if (Math.abs(y - wa.y) < snapDist) y = wa.y + 4
    if (Math.abs(y + height - (wa.y + wa.height)) < snapDist) {
      y = wa.y + wa.height - height - 4
    }

    this.petWindow.setBounds({ x: Math.round(x), y: Math.round(y), width, height })
    if (!this.petExpanded) {
      if (this.petToast) {
        const collapsedSize = this.getPetCollapsedSize()
        this.petAnchor = {
          x: Math.round(x + width - collapsedSize),
          y: Math.round(y + height - collapsedSize)
        }
      } else {
        this.petAnchor = { x: Math.round(x), y: Math.round(y) }
      }
      this.database.setLocalState('pet_window_pos', JSON.stringify(this.petAnchor))
      this.edgeHidden = false
      if (!this.petToast && this.settingsService.get().pet_edge_hide && nextDock) {
        this.dockedEdge = nextDock
        this.scheduleEdgeHide(450)
      } else {
        this.dockedEdge = null
      }
    }
  }

  public showPetContextMenu(
    onQuit: () => void,
    options?: {
      skins?: Array<{
        id: string
        name: string
        persona_id?: string
        custom_actions?: Array<{ id: string; name: string }>
      }>
      onSelectSkin?: (skinId: string) => void
      onPlayAction?: (actionName: string) => void
      focusState?: import('@shared/types').FocusSessionState
      onStartFocus?: (minutes: number) => void
      onToggleFocusPause?: () => void
      onStopFocus?: () => void
      onToggleClickThrough?: () => void
    }
  ): void {
    if (!this.petWindow || this.petWindow.isDestroyed()) return
    const settings = this.settingsService.get()
    const skins = options?.skins ?? []
    const activeSkin = skins.find((s) => s.id === settings.pet_skin_id) ?? skins[0]
    const customActions = activeSkin?.custom_actions ?? []

    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: '打开主窗口',
        click: () => this.openMainWindow()
      }
    ]

    if (options?.onStartFocus) {
      const f = options.focusState
      const isFocusRunning = f && f.phase !== 'idle'
      const defaultMin = settings.focus_default_minutes || 30
      const idleSubmenu: Electron.MenuItemConstructorOptions[] = [
        ...(defaultMin !== 30 && defaultMin !== 60
          ? [{ label: `默认专注 (${defaultMin} 分钟)`, click: () => options.onStartFocus?.(defaultMin) }]
          : []),
        { label: '专注 30 分钟', click: () => options.onStartFocus?.(30) },
        { label: '专注 1 小时', click: () => options.onStartFocus?.(60) },
        { type: 'separator' },
        { label: '自定义时长...', click: () => this.openMainWindow('focus') }
      ]
      template.push({
        label: isFocusRunning
          ? `专注中 (${Math.floor(f.remaining_sec / 60)}:${String(f.remaining_sec % 60).padStart(2, '0')})`
          : '专注模式',
        submenu: isFocusRunning
          ? [
              {
                label: f.paused ? '继续专注' : '暂停专注',
                click: () => options.onToggleFocusPause?.()
              },
              {
                label: '结束专注',
                click: () => options.onStopFocus?.()
              },
              { type: 'separator' },
              { label: '打开专注页面', click: () => this.openMainWindow('focus') }
            ]
          : idleSubmenu
      })
    }

    if (skins.length > 0 && options?.onSelectSkin) {
      template.push({
        label: '切换皮肤',
        submenu: skins.map((s) => ({
          label: s.name,
          type: 'radio',
          checked: s.id === settings.pet_skin_id,
          click: () => options.onSelectSkin!(s.id)
        }))
      })
    }

    if (customActions.length > 0 && options?.onPlayAction) {
      template.push({
        label: '表演动作',
        submenu: customActions.map((a) => ({
          label: a.name,
          click: () => options.onPlayAction!(a.name)
        }))
      })
    }

    template.push(
      { type: 'separator' },
      {
        label: settings.pet_click_through ? '关闭鼠标穿透' : '开启鼠标穿透',
        click: () => options?.onToggleClickThrough?.()
      },
      {
        label: settings.dnd_manual ? '关闭免打扰' : '开启免打扰',
        click: () => {
          const next = !settings.dnd_manual
          this.settingsService.update({ dnd_manual: next })
          this.broadcast('pet:state-change', next ? 'sleeping' : 'idle')
        }
      },
      {
        label: '隐藏桌宠',
        click: () => this.togglePetVisible(false)
      },
      {
        label: '设置',
        click: () => this.openMainWindow('settings')
      },
      { type: 'separator' },
      {
        label: '退出',
        click: onQuit
      }
    )

    const menu = Menu.buildFromTemplate(template)
    menu.popup({ window: this.petWindow })
  }

  public broadcast(channel: string, payload: unknown): void {
    for (const win of [this.mainWindow, this.petWindow]) {
      if (win && !win.isDestroyed()) {
        win.webContents.send(channel, payload)
      }
    }
  }
}
