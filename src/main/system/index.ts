import fs from 'node:fs'
import path from 'node:path'
import { app, globalShortcut, Menu, nativeImage, Notification, Tray } from 'electron'
import type { SettingsService } from '../services/settings-service'
import type { WindowManager } from '../windows'

function createTrayIcon(): Electron.NativeImage {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'tray.png'),
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(process.resourcesPath, 'build', 'tray.png'),
    path.join(__dirname, '../../build/tray.png')
  ]
  const iconSize = process.platform === 'darwin' ? 18 : 16
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p)
      if (!img.isEmpty()) {
        return img.resize({ width: iconSize, height: iconSize, quality: 'best' })
      }
    }
  }
  return nativeImage.createEmpty()
}

export class SystemIntegration {
  private tray: Tray | null = null
  private registeredShortcuts: string[] = []

  constructor(
    private readonly settingsService: SettingsService,
    private readonly windowManager: WindowManager,
    private readonly onQuit: () => void,
    private readonly onToggleFocus?: () => void
  ) {}

  public init(): void {
    this.createTray()
    this.applyGlobalShortcut()
    this.applyAutoStart()
  }

  private createTray(): void {
    this.tray = new Tray(createTrayIcon())
    this.tray.setToolTip('DeskPet 个人助手')
    if (process.platform !== 'darwin') {
      this.tray.on('click', () => {
        this.windowManager.openMainWindow()
      })
    }
    this.tray.on('double-click', () => {
      this.windowManager.openMainWindow()
    })
    this.refreshTrayMenu()
  }

  public refreshTrayMenu(): void {
    if (!this.tray) return
    const settings = this.settingsService.get()
    const menu = Menu.buildFromTemplate([
      {
        label: '打开主窗口',
        click: () => this.windowManager.openMainWindow()
      },
      {
        label: settings.pet_visible ? '隐藏桌宠' : '显示桌宠',
        click: () => {
          this.windowManager.togglePetVisible()
          this.refreshTrayMenu()
        }
      },
      {
        label: settings.pet_click_through ? '关闭鼠标穿透' : '开启鼠标穿透',
        click: () => {
          const next = !settings.pet_click_through
          this.settingsService.update({ pet_click_through: next })
          this.windowManager.applyPetClickThrough(next)
          this.refreshTrayMenu()
        }
      },
      {
        label: settings.dnd_manual ? '关闭免打扰' : '开启免打扰',
        click: () => {
          const next = !settings.dnd_manual
          this.settingsService.update({ dnd_manual: next })
          this.windowManager.broadcast('pet:state-change', next ? 'sleeping' : 'idle')
          this.refreshTrayMenu()
        }
      },
      { type: 'separator' },
      {
        label: '退出 DeskPet',
        click: this.onQuit
      }
    ])
    this.tray.setContextMenu(menu)
  }

  public applyGlobalShortcut(): void {
    for (const acc of this.registeredShortcuts) {
      try {
        globalShortcut.unregister(acc)
      } catch {
        // Ignore
      }
    }
    this.registeredShortcuts = []

    const registerOne = (accelerator: string, handler: () => void) => {
      const trimmed = accelerator.trim()
      if (!trimmed || this.registeredShortcuts.includes(trimmed)) return
      try {
        if (globalShortcut.register(trimmed, handler)) {
          this.registeredShortcuts.push(trimmed)
        }
      } catch {
        // Ignore invalid shortcut
      }
    }

    const summonPet = (mode: 'ask' | 'note') => {
      if (this.settingsService.get().pet_click_through) {
        this.settingsService.update({ pet_click_through: false })
        this.windowManager.applyPetClickThrough(false)
        this.refreshTrayMenu()
      }
      const petWin = this.windowManager.createPetWindow()
      if (!petWin.isVisible()) petWin.show()
      this.windowManager.setPetExpanded(true)
      petWin.webContents.send('pet:focus-input', mode)
    }

    const settings = this.settingsService.get()
    registerOne(settings.pet_shortcut, () => summonPet('ask'))
    registerOne(settings.pet_click_through_shortcut, () => {
      const next = !this.settingsService.get().pet_click_through
      this.settingsService.update({ pet_click_through: next })
      this.windowManager.applyPetClickThrough(next)
      this.refreshTrayMenu()
    })
    registerOne(settings.pet_note_shortcut, () => summonPet('note'))
    registerOne(settings.pet_toggle_visible_shortcut, () => {
      this.windowManager.togglePetVisible()
      this.refreshTrayMenu()
    })
    registerOne(settings.pet_focus_shortcut, () => {
      this.onToggleFocus?.()
    })
  }

  public applyAutoStart(): void {
    const enabled = this.settingsService.get().autostart
    try {
      if (app.isPackaged) {
        app.setLoginItemSettings({
          openAtLogin: enabled,
          ...(process.platform === 'win32' ? { args: ['--autostart'] } : {})
        })
      } else {
        app.setLoginItemSettings({
          openAtLogin: enabled,
          path: process.execPath,
          args: [path.resolve(app.getAppPath()), '--autostart']
        })
      }
    } catch {
      // Ignore in dev environments
    }
  }

  public sendSystemNotification(title: string, body: string, route?: string): void {
    if (Notification.isSupported()) {
      const iconCandidates = [
        path.join(app.getAppPath(), 'build', 'icon.png'),
        path.join(process.resourcesPath, 'build', 'icon.png'),
        path.join(__dirname, '../../build/icon.png')
      ]
      const iconPath = iconCandidates.find((p) => fs.existsSync(p))
      const notif = new Notification({
        title,
        body,
        ...(iconPath ? { icon: nativeImage.createFromPath(iconPath) } : {})
      })
      notif.on('click', () => {
        this.windowManager.openMainWindow(route)
      })
      notif.show()
    }
  }

  public dispose(): void {
    globalShortcut.unregisterAll()
    this.tray?.destroy()
  }
}
