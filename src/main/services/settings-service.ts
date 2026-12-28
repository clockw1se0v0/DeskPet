import crypto from 'node:crypto'
import type { AppDatabase } from '../db'
import type { AccentColor, AppSettings, ModelProfile, QuickPromptItem } from '@shared/types'

const DEFAULT_QUICK_PROMPTS: QuickPromptItem[] = [
  { id: 'qp-today', title: '梳理今日安排', prompt: '结合我的今日待办与记录，帮我梳理接下来最值得先做的 3 件事' },
  { id: 'qp-review', title: '近期复盘', prompt: '回顾我最近 7 天的每日记录和已完成待办，做一份简洁的阶段小结' },
  { id: 'qp-notes', title: '整理随手记', prompt: '看看我最近的随手记，把可以变成行动的条目提炼成待办建议' }
]

export interface SecretCrypto {
  encrypt: (plain: string) => string
  decrypt: (cipher: string) => string
}

const fallbackCrypto: SecretCrypto = {
  encrypt: (plain) => Buffer.from(plain, 'utf8').toString('base64'),
  decrypt: (cipher) => Buffer.from(cipher, 'base64').toString('utf8')
}

export class SettingsService {
  private readonly secretCrypto: SecretCrypto

  constructor(
    private readonly database: AppDatabase,
    secretCrypto?: SecretCrypto,
    private readonly onChanged?: (scope: 'settings') => void
  ) {
    this.secretCrypto = secretCrypto ?? fallbackCrypto
  }

  public getRawMap(): Record<string, string> {
    const rows = this.database.db
      .prepare('SELECT key, value FROM settings')
      .all() as Array<{ key: string; value: string }>
    const map: Record<string, string> = {}
    for (const r of rows) map[r.key] = r.value
    return map
  }

  public get(): AppSettings {
    const m = this.getRawMap()
    const profiles = this.parseProfiles(m)
    const activeId =
      profiles.find((p) => p.id === m.active_model_profile_id)?.id ??
      profiles[0]?.id ??
      'default-profile'
    const activeProfile = profiles.find((p) => p.id === activeId) ?? profiles[0]

    let quickPrompts: QuickPromptItem[] = DEFAULT_QUICK_PROMPTS
    if (m.quick_prompts) {
      try {
        const parsed = JSON.parse(m.quick_prompts)
        if (Array.isArray(parsed)) {
          quickPrompts = parsed
            .filter((x): x is QuickPromptItem => Boolean(x && x.id && x.title && x.prompt))
            .slice(0, 12)
        }
      } catch {
        // fallback to defaults
      }
    }

    let petHappyLines: string[] = []
    if (m.pet_happy_lines) {
      try {
        const parsed = JSON.parse(m.pet_happy_lines)
        if (Array.isArray(parsed)) {
          petHappyLines = parsed
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .map((x) => x.trim())
            .slice(0, 20)
        }
      } catch {
        // fallback empty
      }
    }

    const rawAccent = m.accent_color
    const accentColor: AccentColor = (
      ['blue', 'pink', 'purple', 'green', 'orange'].includes(rawAccent) ? rawAccent : 'blue'
    ) as AccentColor

    return {
      model_protocol: activeProfile?.protocol || (m.model_protocol as AppSettings['model_protocol']) || 'openai',
      model_base_url: activeProfile?.base_url || m.model_base_url || 'https://api.openai.com/v1',
      model_name: activeProfile?.model_name || m.model_name || 'gpt-4o-mini',
      has_api_key: activeProfile ? activeProfile.has_api_key : Boolean(this.getApiKey()),
      active_model_profile_id: activeId,
      model_profiles: profiles,
      quick_prompts: quickPrompts,
      pet_happy_lines: petHappyLines,
      user_name: m.user_name || '你',
      pet_name: m.pet_name || 'Mochi',
      user_birthday: m.user_birthday || '',
      theme: (m.theme as AppSettings['theme']) || 'system',
      accent_color: accentColor,
      autostart: m.autostart === 'true',
      pet_visible: m.pet_visible !== 'false',
      pet_skin_id: m.pet_skin_id || 'builtin-mochi',
      pet_scale: Number(m.pet_scale || '1') || 1,
      pet_autonomous_actions: m.pet_autonomous_actions !== 'false',
      pet_edge_hide: m.pet_edge_hide !== 'false',
      pet_click_through: m.pet_click_through === 'true',
      pet_click_through_shortcut:
        m.pet_click_through_shortcut !== undefined ? m.pet_click_through_shortcut : 'Alt+Shift+P',
      pet_click_through_modifier: (
        m.pet_click_through_modifier === 'Ctrl' || m.pet_click_through_modifier === 'Shift'
          ? m.pet_click_through_modifier
          : 'Alt'
      ) as AppSettings['pet_click_through_modifier'],
      pet_note_shortcut: m.pet_note_shortcut || '',
      pet_toggle_visible_shortcut: m.pet_toggle_visible_shortcut || '',
      pet_focus_shortcut: m.pet_focus_shortcut || '',
      focus_default_minutes: (() => {
        const v = Number(m.focus_default_minutes)
        return Number.isFinite(v) && v >= 1 && v <= 180 ? Math.round(v) : 30
      })(),
      focus_auto_log_journal: m.focus_auto_log_journal === 'true',
      care_sedentary_enabled: m.care_sedentary_enabled !== 'false',
      care_sedentary_minutes: (() => {
        const v = Number(m.care_sedentary_minutes)
        return Number.isFinite(v) && v >= 15 && v <= 240 ? Math.round(v) : 60
      })(),
      care_late_night_enabled: m.care_late_night_enabled !== 'false',
      pet_shortcut: m.pet_shortcut !== undefined ? m.pet_shortcut : 'CommandOrControl+Shift+Space',
      dnd_enabled: m.dnd_enabled !== 'false',
      dnd_manual: m.dnd_manual === 'true',
      dnd_start: m.dnd_start || '22:00',
      dnd_end: m.dnd_end || '08:00',
      morning_brief_time: m.morning_brief_time !== undefined ? m.morning_brief_time : '',
      todo_remind_before_min:
        m.todo_remind_before_min !== undefined &&
        m.todo_remind_before_min !== '' &&
        Number.isFinite(Number(m.todo_remind_before_min))
          ? Math.max(0, Number(m.todo_remind_before_min))
          : 10,
      weekly_summary_enabled: m.weekly_summary_enabled === 'true',
      weekly_summary_day: Number(m.weekly_summary_day ?? '5'),
      weekly_summary_time: m.weekly_summary_time || '17:30',
      chitchat_enabled: m.chitchat_enabled === 'true',
      snow_enabled: m.snow_enabled !== 'false',
      browser_bridge_enabled: m.browser_bridge_enabled !== 'false',
      browser_bridge_port: (() => {
        const p = Number(m.browser_bridge_port)
        return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : 27182
      })(),
      browser_allow_actions: m.browser_allow_actions !== 'false',
      browser_confirm_actions: m.browser_confirm_actions === 'true',
      browser_watches_enabled: m.browser_watches_enabled !== 'false',
      auto_memory_enabled: m.auto_memory_enabled !== 'false',
      active_persona_id: m.active_persona_id || 'persona-warm'
    }
  }

  public update(patch: Partial<AppSettings> & { api_key?: string }): AppSettings {
    const now = Date.now()
    const stmt = this.database.db.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )

    this.database.transaction(() => {
      if (patch.api_key !== undefined) {
        const trimmed = patch.api_key.trim()
        if (trimmed) {
          this.database.setLocalState('encrypted_api_key', this.secretCrypto.encrypt(trimmed))
        } else {
          this.database.setLocalState('encrypted_api_key', '')
        }
      }

      for (const [key, value] of Object.entries(patch)) {
        if (key === 'api_key' || key === 'has_api_key' || key === 'model_profiles' || value === undefined) continue
        if (key === 'quick_prompts' || key === 'pet_happy_lines') {
          stmt.run(key, JSON.stringify(value), now)
        } else {
          stmt.run(key, String(value), now)
        }
      }
    })

    this.onChanged?.('settings')
    return this.get()
  }

  private parseProfiles(m: Record<string, string>): ModelProfile[] {
    if (m.model_profiles_json) {
      try {
        const parsed = JSON.parse(m.model_profiles_json) as Array<Omit<ModelProfile, 'has_api_key'>>
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((p) => ({
            id: String(p.id),
            name: String(p.name || '未命名配置'),
            protocol: (p.protocol || 'openai') as ModelProfile['protocol'],
            base_url: String(p.base_url || 'https://api.openai.com/v1'),
            model_name: String(p.model_name || 'gpt-4o-mini'),
            has_api_key: Boolean(this.getApiKey(p.id))
          }))
        }
      } catch {
        // fallback below
      }
    }
    const defaultId = 'default-profile'
    return [
      {
        id: defaultId,
        name: '默认配置',
        protocol: (m.model_protocol as ModelProfile['protocol']) || 'openai',
        base_url: m.model_base_url || 'https://api.openai.com/v1',
        model_name: m.model_name || 'gpt-4o-mini',
        has_api_key: Boolean(this.getApiKey(defaultId))
      }
    ]
  }

  private writeProfiles(profiles: ModelProfile[], activeId: string): void {
    const now = Date.now()
    const stmt = this.database.db.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    const stripped = profiles.map(({ id, name, protocol, base_url, model_name }) => ({
      id,
      name,
      protocol,
      base_url,
      model_name
    }))
    const active = profiles.find((p) => p.id === activeId) ?? profiles[0]
    this.database.transaction(() => {
      stmt.run('model_profiles_json', JSON.stringify(stripped), now)
      stmt.run('active_model_profile_id', active.id, now)
      stmt.run('model_protocol', active.protocol, now)
      stmt.run('model_base_url', active.base_url, now)
      stmt.run('model_name', active.model_name, now)
    })
  }

  public saveModelProfile(input: {
    id?: string
    name: string
    protocol: AppSettings['model_protocol']
    base_url: string
    model_name: string
    api_key?: string
    activate?: boolean
  }): AppSettings {
    const m = this.getRawMap()
    const profiles = this.parseProfiles(m)
    const targetId = input.id?.trim() || `profile-${crypto.randomUUID().slice(0, 8)}`
    const cleanName = input.name.trim() || input.model_name.trim() || '自定义模型'

    if (input.api_key !== undefined) {
      const trimmed = input.api_key.trim()
      if (trimmed) {
        const encrypted = this.secretCrypto.encrypt(trimmed)
        this.database.setLocalState(`encrypted_api_key_${targetId}`, encrypted)
        if (targetId === 'default-profile' || input.activate !== false) {
          this.database.setLocalState('encrypted_api_key', encrypted)
        }
      }
    }

    const idx = profiles.findIndex((p) => p.id === targetId)
    const nextItem: ModelProfile = {
      id: targetId,
      name: cleanName,
      protocol: input.protocol,
      base_url: input.base_url.trim(),
      model_name: input.model_name.trim(),
      has_api_key: Boolean(this.getApiKey(targetId))
    }
    if (idx >= 0) {
      profiles[idx] = nextItem
    } else {
      profiles.push(nextItem)
    }

    const currentActiveId = m.active_model_profile_id || profiles[0].id
    const nextActiveId = input.activate === false ? currentActiveId : targetId
    this.writeProfiles(profiles, nextActiveId)
    this.onChanged?.('settings')
    return this.get()
  }

  public activateModelProfile(id: string): AppSettings {
    const m = this.getRawMap()
    const profiles = this.parseProfiles(m)
    const matched = profiles.find((p) => p.id === id)
    if (!matched) throw new Error('未找到该模型配置')
    this.writeProfiles(profiles, matched.id)
    this.onChanged?.('settings')
    return this.get()
  }

  public deleteModelProfile(id: string): AppSettings {
    const m = this.getRawMap()
    const profiles = this.parseProfiles(m)
    if (profiles.length <= 1) {
      throw new Error('至少需要保留一个模型配置')
    }
    const next = profiles.filter((p) => p.id !== id)
    const nextActiveId =
      m.active_model_profile_id === id || !next.some((p) => p.id === m.active_model_profile_id)
        ? next[0].id
        : m.active_model_profile_id
    this.database.setLocalState(`encrypted_api_key_${id}`, '')
    this.writeProfiles(next, nextActiveId)
    this.onChanged?.('settings')
    return this.get()
  }

  public getApiKey(profileId?: string): string {
    const targetId =
      profileId ||
      this.database.db
        .prepare("SELECT value FROM settings WHERE key = 'active_model_profile_id'")
        .get() as { value?: string } | undefined
        ? (
            profileId ||
            (
              this.database.db
                .prepare("SELECT value FROM settings WHERE key = 'active_model_profile_id'")
                .get() as { value?: string } | undefined
            )?.value ||
            'default-profile'
          )
        : 'default-profile'

    const profileCipher = this.database.getLocalState(`encrypted_api_key_${targetId}`)
    if (profileCipher) {
      try {
        return this.secretCrypto.decrypt(profileCipher)
      } catch {
        // fallback below
      }
    }
    // Backward compatibility with legacy single encrypted_api_key for default-profile
    if (targetId === 'default-profile' || !profileId) {
      const legacyCipher = this.database.getLocalState('encrypted_api_key')
      if (!legacyCipher) return ''
      try {
        return this.secretCrypto.decrypt(legacyCipher)
      } catch {
        return ''
      }
    }
    return ''
  }
}
