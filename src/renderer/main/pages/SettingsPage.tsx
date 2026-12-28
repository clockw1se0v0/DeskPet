import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FolderOpen,
  Globe,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload
} from 'lucide-react'
import type {
  AppSettings,
  BrowserBridgeStatus,
  PetSkin,
  PromptItem
} from '@shared/types'
import { MODEL_PRESETS, isLocalModelUrl, type ModelPreset } from '@shared/model-presets'
import { PetAvatar } from '@renderer/shared/PetAvatar'
import { MarkdownView } from '@renderer/shared/MarkdownView'
import { AppleSelect } from '@renderer/shared/AppleSelect'
import { ConfirmDialog } from '@renderer/shared/ConfirmDialog'
import { SkinDiyModal } from '../components/SkinDiyModal'
import type { ModelHealthState } from '../App'

export type SettingsTab = 'model' | 'pet' | 'prompts' | 'memories' | 'browser' | 'data'

function getSkinDisplayName(skin: PetSkin): string {
  if (skin.id === 'mochi') return 'Mochi'
  return skin.name.split(' · ')[0].trim() || skin.name
}

export function SettingsPage({
  refreshKey,
  onThemeChange,
  initialTabRequest,
  modelHealth,
  onModelHealthChange,
  onRecheckModel,
  onOpenScheduledWatches
}: {
  refreshKey: number
  onThemeChange: (theme: AppSettings['theme'], accent?: AppSettings['accent_color']) => void
  initialTabRequest?: { tab: SettingsTab; nonce: number } | null
  modelHealth?: ModelHealthState
  onModelHealthChange?: (next: ModelHealthState) => void
  onRecheckModel?: () => Promise<void>
  onOpenScheduledWatches?: (prefill?: { name: string; url: string }) => void
}) {
  const [tab, setTab] = useState<SettingsTab>(initialTabRequest?.tab ?? 'pet')
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [testing, setTesting] = useState(false)
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null)
  const [profileNameInput, setProfileNameInput] = useState('')
  const [profileProtocol, setProfileProtocol] = useState<AppSettings['model_protocol']>('openai')
  const [profileBaseUrl, setProfileBaseUrl] = useState('')
  const [profileModelName, setProfileModelName] = useState('')

  const [skins, setSkins] = useState<PetSkin[]>([])
  const [diyOpen, setDiyOpen] = useState(false)
  const [editingSkin, setEditingSkin] = useState<PetSkin | null>(null)
  const [recordingShortcutField, setRecordingShortcutField] = useState<string | null>(null)
  const [showHappyLines, setShowHappyLines] = useState(false)
  const [happyLinesDraft, setHappyLinesDraft] = useState('')

  const [prompts, setPrompts] = useState<PromptItem[]>([])
  const [editingPromptId, setEditingPromptId] = useState<string | null>(null)
  const [promptDraftName, setPromptDraftName] = useState('')
  const [promptDraftContent, setPromptDraftContent] = useState('')
  const [showScenePrompts, setShowScenePrompts] = useState(false)
  const [memoryProfile, setMemoryProfile] = useState('')
  const [memoryUpdatedAt, setMemoryUpdatedAt] = useState(0)
  const [editingMemoryProfile, setEditingMemoryProfile] = useState(false)
  const [memoryDraft, setMemoryDraft] = useState('')
  const [refreshingMemories, setRefreshingMemories] = useState(false)

  const [includeSkinsZip, setIncludeSkinsZip] = useState(true)
  const [dataDir, setDataDir] = useState('')
  const [browserStatus, setBrowserStatus] = useState<BrowserBridgeStatus | null>(null)
  const [bridgePortInput, setBridgePortInput] = useState('27182')
  const [toast, setToast] = useState<string | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const modelDirtyRef = useRef(false)
  const [pendingDelete, setPendingDelete] = useState<{
    kind: 'prompt' | 'skin' | 'memory'
    id: string
    name: string
  } | null>(null)

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    setToast(msg)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600)
  }

  const load = useCallback(async () => {
    const [s, sk, pr, memProfile, dir, br] = await Promise.all([
      window.deskPet.settings.get(),
      window.deskPet.skins.list(),
      window.deskPet.prompts.list(),
      window.deskPet.memories.getProfile(),
      window.deskPet.transfer.getDataDir(),
      window.deskPet.browser.getStatus()
    ])
    setSettings((prev) =>
      prev && modelDirtyRef.current
        ? {
            ...s,
            model_protocol: prev.model_protocol,
            model_base_url: prev.model_base_url,
            model_name: prev.model_name
          }
        : s
    )
    if (!modelDirtyRef.current) {
      const activeProf =
        s.model_profiles.find((p) => p.id === s.active_model_profile_id) ?? s.model_profiles[0]
      if (activeProf) {
        setEditingProfileId(activeProf.id)
        setProfileNameInput(activeProf.name)
        setProfileProtocol(activeProf.protocol)
        setProfileBaseUrl(activeProf.base_url)
        setProfileModelName(activeProf.model_name)
      }
    }
    setSkins(sk)
    setPrompts(pr)
    setMemoryProfile(memProfile.content)
    setMemoryUpdatedAt(memProfile.updated_at)
    setHappyLinesDraft((s.pet_happy_lines ?? []).join('\n'))
    setDataDir(dir)
    setBrowserStatus(br)
    setBridgePortInput(String(s.browser_bridge_port || 27182))
  }, [])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  useEffect(() => {
    if (initialTabRequest) {
      setTab(initialTabRequest.tab)
    }
  }, [initialTabRequest])

  const patchSettings = async (patch: Partial<AppSettings> & { api_key?: string }) => {
    const next = await window.deskPet.settings.update(patch)
    setSettings(next)
    if (patch.theme || patch.accent_color) onThemeChange(next.theme, next.accent_color)
    showToast('设置已保存')
  }

  if (!settings) return null

  const tabs: Array<[SettingsTab, string]> = [
    ['pet', '桌宠设置'],
    ['model', 'AI 模型'],
    ['prompts', '人设与指令'],
    ['memories', '长期记忆'],
    ['browser', '浏览器控制'],
    ['data', '通用']
  ]

  const personaList = prompts.filter((p) => p.kind === 'persona')

  const applySkinSelection = async (skin: PetSkin) => {
    const patch: Partial<AppSettings> = {
      pet_skin_id: skin.id,
      pet_name: getSkinDisplayName(skin)
    }
    if (skin.persona_id && personaList.some((p) => p.id === skin.persona_id)) {
      patch.active_persona_id = skin.persona_id
    }
    await patchSettings(patch)
  }

  return (
    <div className="h-full flex overflow-hidden">
      {/* Settings Sub-nav */}
      <aside
        className="w-[210px] shrink-0 border-r p-3 space-y-1"
        style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-surface)' }}
      >
        <div className="px-3 py-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
          设置
        </div>
        {tabs.map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`btn-press w-full text-left px-3 py-2 rounded-xl text-[13px] font-medium transition-colors ${
              tab === id
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            {label}
          </button>
        ))}
      </aside>

      {/* Settings Content */}
      <div className="flex-1 overflow-y-auto p-6 max-w-3xl w-full space-y-6">
        {tab === 'pet' && (
          <>
            <section className="space-y-3">
              <h2 className="text-base font-semibold">选择桌宠皮肤</h2>
              <div className="grid grid-cols-3 gap-3">
                {skins.map((skin) => {
                  const selected = settings.pet_skin_id === skin.id
                  const boundPersona = skin.persona_id
                    ? personaList.find((p) => p.id === skin.persona_id)
                    : null
                  return (
                    <div
                      key={skin.id}
                      onClick={() => void applySkinSelection(skin)}
                      className={`btn-press relative rounded-2xl border p-3.5 cursor-pointer flex flex-col items-center text-center transition-colors ${
                        selected ? '' : 'hover:border-[var(--border-strong)]'
                      }`}
                      style={{
                        background: 'var(--bg-surface)',
                        borderColor: selected ? 'var(--accent)' : 'var(--border-hairline)',
                        boxShadow: selected ? '0 0 0 2px var(--accent-soft)' : 'none'
                      }}
                    >
                      <PetAvatar skin={skin} state="idle" size={82} />
                      <div className="text-xs font-semibold mt-2">{skin.name}</div>
                      {boundPersona && (
                        <div
                          className="text-[10px] mt-1 px-2 py-0.5 rounded-full"
                          style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                        >
                          {boundPersona.name}
                        </div>
                      )}
                      {selected && (
                        <CheckCircle2
                          size={16}
                          className="absolute top-2.5 right-2.5"
                          style={{ color: 'var(--accent)' }}
                        />
                      )}
                      {!skin.is_builtin && (
                        <div className="absolute top-2 left-2 flex items-center gap-0.5">
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              setEditingSkin(skin)
                              setDiyOpen(true)
                            }}
                            className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                            style={{ color: 'var(--text-secondary)' }}
                            title="查看 / 编辑皮肤"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            onClick={async (e) => {
                              e.stopPropagation()
                              try {
                                const saved = await window.deskPet.skins.exportSkinZip(skin.id)
                                if (saved) showToast('皮肤包已导出')
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : '导出失败')
                              }
                            }}
                            className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                            style={{ color: 'var(--text-secondary)' }}
                            title="导出皮肤包 (.zip)"
                          >
                            <Download size={12} />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              setPendingDelete({ kind: 'skin', id: skin.id, name: skin.name })
                            }}
                            className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                            style={{ color: 'var(--danger)' }}
                            title="删除自定义皮肤"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              <div
                className="rounded-2xl border p-3.5 flex flex-wrap items-center gap-2"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
              >
                <button
                  onClick={() => {
                    setEditingSkin(null)
                    setDiyOpen(true)
                  }}
                  className="btn-press flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  <Sparkles size={14} /> DIY 制作皮肤
                </button>
                <button
                  onClick={async () => {
                    try {
                      const imported = await window.deskPet.skins.importSkinZipOrDir()
                      if (imported) {
                        await patchSettings({ pet_skin_id: imported.id })
                        await load()
                      }
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : '导入皮肤包失败')
                    }
                  }}
                  className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <PackagePlus size={14} /> 导入皮肤包
                </button>
              </div>
            </section>

            <section
              className="rounded-2xl border p-5 space-y-4"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <label className="space-y-1.5">
                  <span className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>
                    桌宠名字
                  </span>
                  <input
                    value={settings.pet_name}
                    onChange={(e) => setSettings({ ...settings, pet_name: e.target.value })}
                    onBlur={() => void patchSettings({ pet_name: settings.pet_name })}
                    className="w-full px-3 py-1.5 rounded-xl border bg-transparent text-xs outline-none focus:border-[var(--accent)]"
                    style={{ borderColor: 'var(--border-strong)' }}
                  />
                </label>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                      桌宠缩放比例
                    </span>
                    <span className="tabular-nums font-medium" style={{ color: 'var(--text-primary)' }}>
                      {Math.round(settings.pet_scale * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={1.6}
                    step={0.1}
                    value={settings.pet_scale}
                    onChange={(e) => void patchSettings({ pet_scale: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="pt-1 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                <button
                  type="button"
                  onClick={() => setShowHappyLines((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-medium py-1"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span className="flex items-center gap-1.5">
                    {showHappyLines ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    自定义摸头互动台词
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                    {settings.pet_happy_lines.length > 0 ? `${settings.pet_happy_lines.length} 句` : '默认'}
                  </span>
                </button>
                {showHappyLines && (
                  <div className="mt-2 space-y-2">
                    <textarea
                      rows={4}
                      value={happyLinesDraft}
                      onChange={(e) => setHappyLinesDraft(e.target.value)}
                      placeholder="每行一句，留空使用内置台词"
                      className="w-full p-2.5 rounded-xl border bg-transparent text-xs leading-relaxed outline-none focus:border-[var(--accent)]"
                      style={{ borderColor: 'var(--border-strong)' }}
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          const lines = happyLinesDraft
                            .split('\n')
                            .map((s) => s.trim())
                            .filter(Boolean)
                          void patchSettings({ pet_happy_lines: lines })
                        }}
                        className="btn-press px-3 py-1 rounded-lg text-xs font-medium text-white"
                        style={{ background: 'var(--accent)' }}
                      >
                        保存台词
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        {tab === 'model' && (
          <section
            className="rounded-2xl border p-5 space-y-4"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold">AI 模型配置</h2>
              {modelHealth && (
                <div
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium"
                  style={{
                    background:
                      modelHealth.status === 'ok'
                        ? 'rgba(40,167,69,0.12)'
                        : modelHealth.status === 'error'
                          ? 'rgba(255,59,48,0.12)'
                          : modelHealth.status === 'checking'
                            ? 'var(--accent-soft)'
                            : 'var(--bg-subtle)',
                    color:
                      modelHealth.status === 'ok'
                        ? 'var(--success)'
                        : modelHealth.status === 'error'
                          ? 'var(--danger)'
                          : modelHealth.status === 'checking'
                            ? 'var(--accent)'
                            : 'var(--text-secondary)'
                  }}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${modelHealth.status === 'checking' ? 'animate-pulse' : ''}`}
                    style={{
                      background:
                        modelHealth.status === 'ok'
                          ? 'var(--success)'
                          : modelHealth.status === 'error'
                            ? 'var(--danger)'
                            : modelHealth.status === 'checking'
                              ? 'var(--accent)'
                              : 'var(--text-tertiary)'
                    }}
                  />
                  {modelHealth.status === 'ok'
                    ? `当前可用${modelHealth.modelName ? ` · ${modelHealth.modelName}` : ''}`
                    : modelHealth.status === 'checking'
                      ? '正在检测连接...'
                      : modelHealth.status === 'error'
                        ? '连接异常'
                        : '未配置 API Key'}
                </div>
              )}
            </div>

            <div className="space-y-3.5 text-xs">
              {/* Model Profiles Bar */}
              <div className="flex flex-wrap items-center gap-1.5">
                {settings.model_profiles.map((prof) => {
                  const isEditingThis = editingProfileId === prof.id
                  const isActive = settings.active_model_profile_id === prof.id
                  return (
                    <button
                      key={prof.id}
                      type="button"
                      onClick={async () => {
                        modelDirtyRef.current = false
                        setEditingProfileId(prof.id)
                        setProfileNameInput(prof.name)
                        setProfileProtocol(prof.protocol)
                        setProfileBaseUrl(prof.base_url)
                        setProfileModelName(prof.model_name)
                        setApiKeyInput('')
                        setAvailableModels([])
                        setTestResult(null)
                        if (!isActive) {
                          const next = await window.deskPet.settings.activateModelProfile(prof.id)
                          setSettings(next)
                          void onRecheckModel?.()
                          showToast(`已切换至「${prof.name}」`)
                        }
                      }}
                      className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors"
                      style={{
                        background: isEditingThis ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                        borderColor: isEditingThis ? 'var(--accent)' : 'var(--border-hairline)',
                        color: isEditingThis ? 'var(--accent)' : 'var(--text-primary)'
                      }}
                    >
                      {isActive && (
                        <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--accent)' }} />
                      )}
                      <span>{prof.name}</span>
                    </button>
                  )
                })}
                <button
                  type="button"
                  onClick={() => {
                    modelDirtyRef.current = true
                    setEditingProfileId(null)
                    setProfileNameInput('')
                    setProfileProtocol('openai')
                    setProfileBaseUrl('https://api.openai.com/v1')
                    setProfileModelName('')
                    setApiKeyInput('')
                    setAvailableModels([])
                    setModelsError(null)
                    setTestResult(null)
                  }}
                  className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-dashed text-xs hover:bg-[var(--bg-subtle)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
                >
                  <Plus size={12} /> 新建配置
                </button>
              </div>

              {/* Quick Presets Bar */}
              <div className="space-y-1.5">
                <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  快速预设（点击自动填入协议与地址，本地服务将自动探测模型）
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {MODEL_PRESETS.map((preset: ModelPreset) => {
                    const isMatched =
                      profileProtocol === preset.protocol &&
                      profileBaseUrl.trim().replace(/\/+$/, '') ===
                        preset.baseUrl.replace(/\/+$/, '')
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={async () => {
                          modelDirtyRef.current = true
                          if (!profileNameInput.trim() || profileNameInput.trim() === '默认配置') {
                            setProfileNameInput(preset.profileName)
                          }
                          setProfileProtocol(preset.protocol)
                          setProfileBaseUrl(preset.baseUrl)
                          setProfileModelName(preset.defaultModel)
                          setAvailableModels([])
                          setModelsError(null)
                          setTestResult(null)
                          if (preset.isLocal) {
                            setLoadingModels(true)
                            try {
                              const res = await window.deskPet.settings.listModels({
                                protocol: preset.protocol,
                                baseUrl: preset.baseUrl,
                                apiKey: ''
                              })
                              if (res.ok && res.models.length > 0) {
                                setAvailableModels(res.models)
                                setProfileModelName(res.models[0])
                                showToast(
                                  `已探测到 ${res.models.length} 个 ${preset.label} 模型，已默认选中 ${res.models[0]}`
                                )
                              } else if (res.ok) {
                                showToast(`${preset.label} 已连通，但尚未拉取到模型`)
                              } else {
                                setModelsError(
                                  `未探测到运行中的 ${preset.label}（${res.message || '请确认本地服务已启动'}）`
                                )
                              }
                            } catch (err) {
                              setModelsError(
                                err instanceof Error ? err.message : `未探测到 ${preset.label}`
                              )
                            } finally {
                              setLoadingModels(false)
                            }
                          } else {
                            showToast(`已填入 ${preset.label} 预设，填写 API Key 后保存即可`)
                          }
                        }}
                        className="btn-press px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors hover:bg-[var(--bg-subtle)]"
                        style={{
                          background: isMatched ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                          borderColor: isMatched ? 'var(--accent)' : 'var(--border-hairline)',
                          color: isMatched ? 'var(--accent)' : 'var(--text-secondary)'
                        }}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="font-medium">配置名称</span>
                <input
                  value={profileNameInput}
                  onChange={(e) => {
                    modelDirtyRef.current = true
                    setProfileNameInput(e.target.value)
                  }}
                  placeholder="配置分组名称"
                  className="w-full px-3 py-1.5 rounded-xl border bg-transparent text-[13px] outline-none focus:border-[var(--accent)]"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
              </div>

              {/* Protocol + Base URL on the same row */}
              <div className="space-y-1.5">
                <span className="font-medium">接口协议与地址</span>
                <div className="flex items-center gap-2">
                  <AppleSelect
                    value={profileProtocol}
                    onChange={(val) => {
                      modelDirtyRef.current = true
                      setProfileProtocol(val)
                    }}
                    options={[
                      { value: 'openai', label: 'OpenAI' },
                      { value: 'anthropic', label: 'Anthropic' },
                      { value: 'gemini', label: 'Gemini' }
                    ]}
                    className="w-28 shrink-0"
                  />
                  <input
                    value={profileBaseUrl}
                    onChange={(e) => {
                      modelDirtyRef.current = true
                      setProfileBaseUrl(e.target.value)
                    }}
                    placeholder="https://api.openai.com/v1"
                    className="flex-1 px-3 py-1.5 rounded-xl border bg-transparent text-[13px] outline-none focus:border-[var(--accent)]"
                    style={{ borderColor: 'var(--border-strong)' }}
                  />
                </div>
              </div>

              {(() => {
                const editingProf = settings.model_profiles.find((p) => p.id === editingProfileId)
                const hasKey = Boolean(editingProf?.has_api_key)
                const isLocal = isLocalModelUrl(profileBaseUrl)
                return (
                  <label className="block space-y-1.5">
                    <span className="font-medium">
                      API Key {hasKey ? '· 已配置' : isLocal ? '· 本地免填（可选）' : '· 未配置'}
                    </span>
                    <input
                      type="password"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        hasKey
                          ? '留空保持不变，输入新 Key 将覆盖'
                          : isLocal
                            ? '本地模型（如 Ollama / LM Studio）通常无需填写'
                            : 'sk-...'
                      }
                      className="w-full px-3 py-2 rounded-xl border bg-transparent text-sm outline-none focus:border-[var(--accent)]"
                      style={{ borderColor: 'var(--border-strong)' }}
                    />
                  </label>
                )
              })()}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium">模型名称</span>
                  <button
                    disabled={loadingModels}
                    onClick={async () => {
                      setLoadingModels(true)
                      setModelsError(null)
                      try {
                        const res = await window.deskPet.settings.listModels({
                          protocol: profileProtocol,
                          baseUrl: profileBaseUrl,
                          profileId: editingProfileId ?? undefined,
                          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {})
                        })
                        if (res.ok) {
                          setAvailableModels(res.models)
                          showToast(`已拉取 ${res.models.length} 个可用模型`)
                        } else {
                          setModelsError(res.message || '获取模型列表失败')
                        }
                      } catch (err) {
                        setModelsError(err instanceof Error ? err.message : '获取模型列表失败')
                      } finally {
                        setLoadingModels(false)
                      }
                    }}
                    className="btn-press px-2.5 py-1 rounded-lg border text-[11px] font-medium hover:bg-[var(--bg-subtle)]"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--accent)' }}
                  >
                    {loadingModels ? '拉取中...' : '获取可用模型'}
                  </button>
                </div>
                <input
                  value={profileModelName}
                  onChange={(e) => {
                    modelDirtyRef.current = true
                    setProfileModelName(e.target.value)
                  }}
                  placeholder="输入或从拉取的列表中选择"
                  className="w-full px-3 py-2 rounded-xl border bg-transparent text-sm outline-none focus:border-[var(--accent)]"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
                {modelsError && (
                  <p className="text-[11px]" style={{ color: 'var(--danger)' }}>
                    拉取失败：{modelsError}
                  </p>
                )}
                {availableModels.length > 0 && (
                  <div
                    className="max-h-40 overflow-y-auto rounded-xl border p-2 space-y-1.5"
                    style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                  >
                    <div className="flex items-center justify-between px-1 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                      <span>点击选择模型（共 {availableModels.length} 个）</span>
                      <button
                        type="button"
                        onClick={() => setAvailableModels([])}
                        className="hover:underline"
                      >
                        收起
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {availableModels.map((m) => (
                        <button
                          key={m}
                          onClick={() => {
                            modelDirtyRef.current = true
                            setProfileModelName(m)
                            setAvailableModels([])
                          }}
                          className="btn-press px-2 py-1 rounded-lg text-[11px] border"
                          style={{
                            background: profileModelName === m ? 'var(--accent)' : 'var(--bg-surface)',
                            color: profileModelName === m ? '#FFF' : 'var(--text-primary)',
                            borderColor: profileModelName === m ? 'var(--accent)' : 'var(--border-hairline)'
                          }}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    try {
                      const saved = await window.deskPet.settings.saveModelProfile({
                        id: editingProfileId ?? undefined,
                        name: profileNameInput.trim() || profileModelName.trim() || '自定义配置',
                        protocol: profileProtocol,
                        base_url: profileBaseUrl,
                        model_name: profileModelName,
                        ...(apiKeyInput.trim() ? { api_key: apiKeyInput.trim() } : {}),
                        activate: true
                      })
                      modelDirtyRef.current = false
                      setSettings(saved)
                      setEditingProfileId(saved.active_model_profile_id)
                      const activeProf = saved.model_profiles.find(
                        (p) => p.id === saved.active_model_profile_id
                      )
                      if (activeProf) {
                        setProfileNameInput(activeProf.name)
                        setProfileProtocol(activeProf.protocol)
                        setProfileBaseUrl(activeProf.base_url)
                        setProfileModelName(activeProf.model_name)
                      }
                      setApiKeyInput('')
                      setAvailableModels([])
                      setTestResult(null)
                      if (!saved.has_api_key && !isLocalModelUrl(saved.model_base_url)) {
                        onModelHealthChange?.({
                          status: 'unconfigured',
                          message: '尚未配置 API Key',
                          modelName: saved.model_name || ''
                        })
                      } else {
                        void onRecheckModel?.()
                      }
                      showToast('模型配置已保存并启用')
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : '保存失败')
                    }
                  }}
                  className="btn-press px-4 py-2 rounded-xl text-xs font-medium text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  保存并启用
                </button>
                <button
                  disabled={testing}
                  onClick={async () => {
                    setTesting(true)
                    try {
                      const res = await window.deskPet.settings.testModelConnection({
                        protocol: profileProtocol,
                        baseUrl: profileBaseUrl,
                        model: profileModelName,
                        profileId: editingProfileId ?? undefined,
                        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {})
                      })
                      setTestResult(res)
                      if (!modelDirtyRef.current && !apiKeyInput.trim()) {
                        onModelHealthChange?.({
                          status: res.ok ? 'ok' : 'error',
                          message: res.message,
                          modelName: profileModelName || '',
                          checkedAt: Date.now()
                        })
                      }
                    } catch (err) {
                      setTestResult({
                        ok: false,
                        message: err instanceof Error ? err.message : '连接测试失败'
                      })
                    } finally {
                      setTesting(false)
                    }
                  }}
                  className="btn-press px-4 py-2 rounded-xl text-xs font-medium border disabled:opacity-60 hover:bg-[var(--bg-subtle)]"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  {testing ? '测试中...' : '测试连接'}
                </button>
              </div>
              {editingProfileId && settings.model_profiles.length > 1 && (
                <button
                  onClick={async () => {
                    try {
                      const next = await window.deskPet.settings.deleteModelProfile(editingProfileId)
                      modelDirtyRef.current = false
                      setSettings(next)
                      const activeProf =
                        next.model_profiles.find((p) => p.id === next.active_model_profile_id) ??
                        next.model_profiles[0]
                      if (activeProf) {
                        setEditingProfileId(activeProf.id)
                        setProfileNameInput(activeProf.name)
                        setProfileProtocol(activeProf.protocol)
                        setProfileBaseUrl(activeProf.base_url)
                        setProfileModelName(activeProf.model_name)
                      }
                      void onRecheckModel?.()
                      showToast('已删除该配置')
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : '删除失败')
                    }
                  }}
                  className="btn-press px-3 py-1.5 rounded-xl text-xs hover:bg-[var(--bg-subtle)]"
                  style={{ color: 'var(--danger)' }}
                >
                  删除此配置
                </button>
              )}
            </div>

            {testResult && (
              <div
                className="p-3 rounded-xl text-xs"
                style={{
                  background: testResult.ok ? 'rgba(40,167,69,0.1)' : 'rgba(255,59,48,0.1)',
                  color: testResult.ok ? 'var(--success)' : 'var(--danger)'
                }}
              >
                {testResult.message}
              </div>
            )}
          </section>
        )}

        {tab === 'prompts' && (
          <div className="space-y-5">
            {/* Section 1: Pet Personas (Single Active Selection) */}
            <section className="space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="text-base font-semibold">桌宠人设</h3>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                    决定桌宠和你聊天时的性格与语气，支持变量：{'{{date}} {{weekday}} {{time}} {{user_name}} {{pet_name}}'}
                  </p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <label className="inline-flex items-center gap-1.5 text-xs">
                    <span style={{ color: 'var(--text-secondary)' }}>称呼我为</span>
                    <input
                      value={settings.user_name}
                      onChange={(e) => setSettings({ ...settings, user_name: e.target.value })}
                      onBlur={() => void patchSettings({ user_name: settings.user_name })}
                      placeholder="输入昵称"
                      className="w-24 px-2.5 py-1 rounded-xl border text-xs font-medium outline-none focus:border-[var(--accent)] transition-colors"
                      style={{
                        background: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </label>
                  <button
                    onClick={async () => {
                      const created = await window.deskPet.prompts.save({
                        kind: 'persona',
                        name: '自定义人设',
                        content: '你是用户的桌面伙伴 {{pet_name}}，称呼用户为「{{user_name}}」。'
                      })
                      await load()
                      setEditingPromptId(created.id)
                      setPromptDraftName(created.name)
                      setPromptDraftContent(created.content)
                    }}
                    className="btn-press flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium text-white shrink-0"
                    style={{ background: 'var(--accent)' }}
                  >
                    <Plus size={12} /> 新建人设
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {prompts
                  .filter((p) => p.kind === 'persona')
                  .map((p) => {
                    const isActivePersona = settings.active_persona_id === p.id
                    const isEditing = editingPromptId === p.id
                    return (
                      <div
                        key={p.id}
                        className="rounded-2xl border p-3.5 space-y-2 transition-colors"
                        style={{
                          background: 'var(--bg-surface)',
                          borderColor: isActivePersona ? 'var(--accent)' : 'var(--border-hairline)'
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold">{p.name}</span>
                            {isActivePersona && (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-medium text-white"
                                style={{ background: 'var(--accent)' }}
                              >
                                <Check size={10} strokeWidth={3} /> 当前使用中
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 text-xs">
                            {!isActivePersona && (
                              <button
                                onClick={() => void patchSettings({ active_persona_id: p.id })}
                                className="btn-press px-2.5 py-1 rounded-lg font-medium"
                                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                              >
                                设为当前
                              </button>
                            )}
                            <button
                              onClick={() => {
                                if (isEditing) {
                                  setEditingPromptId(null)
                                } else {
                                  setEditingPromptId(p.id)
                                  setPromptDraftName(p.name)
                                  setPromptDraftContent(p.content)
                                }
                              }}
                              className="px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                            >
                              {isEditing ? '取消' : '编辑'}
                            </button>
                            <button
                              onClick={() =>
                                setPendingDelete({ kind: 'prompt', id: p.id, name: p.name })
                              }
                              className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                              style={{ color: 'var(--danger)' }}
                              title="删除人设"
                            >
                              <Trash2 size={12} /> 删除
                            </button>
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="space-y-2 pt-1">
                            <input
                              value={promptDraftName}
                              onChange={(e) => setPromptDraftName(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg border bg-transparent text-xs"
                              style={{ borderColor: 'var(--border-strong)' }}
                            />
                            <textarea
                              rows={4}
                              value={promptDraftContent}
                              onChange={(e) => setPromptDraftContent(e.target.value)}
                              className="w-full p-2.5 rounded-lg border bg-transparent text-xs leading-relaxed"
                              style={{ borderColor: 'var(--border-strong)' }}
                            />
                            <div className="flex items-center gap-2">
                              <button
                                onClick={async () => {
                                  await window.deskPet.prompts.save({
                                    id: p.id,
                                    kind: p.kind,
                                    scene: p.scene,
                                    name: promptDraftName,
                                    content: promptDraftContent
                                  })
                                  setEditingPromptId(null)
                                  await load()
                                  showToast('人设已更新')
                                }}
                                className="btn-press px-3 py-1.5 rounded-lg text-xs text-white"
                                style={{ background: 'var(--accent)' }}
                              >
                                保存修改
                              </button>
                              {p.is_builtin && (
                                <button
                                  onClick={async () => {
                                    await window.deskPet.prompts.resetBuiltin(p.id)
                                    setEditingPromptId(null)
                                    await load()
                                    showToast('已恢复默认人设')
                                  }}
                                  className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs hover:bg-[var(--bg-subtle)]"
                                  style={{
                                    borderColor: 'var(--border-strong)',
                                    color: 'var(--text-secondary)'
                                  }}
                                >
                                  <RotateCcw size={11} /> 恢复默认文案
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <p
                            className="text-xs leading-relaxed line-clamp-2"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {p.content}
                          </p>
                        )}
                      </div>
                    )
                  })}
              </div>
            </section>

            {/* Section 2: Built-in AI Function Prompts (Collapsible Advanced) */}
            <section className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShowScenePrompts((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border text-left hover:bg-[var(--bg-subtle)] transition-colors"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
              >
                <div>
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    {showScenePrompts ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    内置功能指令
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded-full font-normal"
                      style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                    >
                      {prompts.filter((p) => p.kind === 'scene').length} 项
                    </span>
                  </div>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                    高级选项：内置 AI 功能（起草日记、月度总结、拆解待办、晨间简报等）的默认提示词，不修改也能正常使用
                  </p>
                </div>
              </button>

              {showScenePrompts && (
                <div className="space-y-2">
                  {prompts
                    .filter((p) => p.kind === 'scene')
                    .map((p) => {
                      const isEditing = editingPromptId === p.id
                      return (
                        <div
                          key={p.id}
                          className="rounded-2xl border p-3.5 space-y-2"
                          style={{
                            background: 'var(--bg-surface)',
                            borderColor: 'var(--border-hairline)'
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold">{p.name}</span>
                            <div className="flex items-center gap-1 text-xs">
                              <button
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingPromptId(null)
                                  } else {
                                    setEditingPromptId(p.id)
                                    setPromptDraftName(p.name)
                                    setPromptDraftContent(p.content)
                                  }
                                }}
                                className="px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                              >
                                {isEditing ? '取消' : '编辑'}
                              </button>
                            </div>
                          </div>

                          {isEditing ? (
                            <div className="space-y-2 pt-1">
                              <textarea
                                rows={3}
                                value={promptDraftContent}
                                onChange={(e) => setPromptDraftContent(e.target.value)}
                                className="w-full p-2.5 rounded-lg border bg-transparent text-xs leading-relaxed"
                                style={{ borderColor: 'var(--border-strong)' }}
                              />
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={async () => {
                                    await window.deskPet.prompts.save({
                                      id: p.id,
                                      kind: p.kind,
                                      scene: p.scene,
                                      name: p.name,
                                      content: promptDraftContent
                                    })
                                    setEditingPromptId(null)
                                    await load()
                                    showToast('指令已更新')
                                  }}
                                  className="btn-press px-3 py-1.5 rounded-lg text-xs text-white"
                                  style={{ background: 'var(--accent)' }}
                                >
                                  保存修改
                                </button>
                                {p.is_builtin && (
                                  <button
                                    onClick={async () => {
                                      await window.deskPet.prompts.resetBuiltin(p.id)
                                      setEditingPromptId(null)
                                      await load()
                                      showToast('已恢复默认指令')
                                    }}
                                    className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs hover:bg-[var(--bg-subtle)]"
                                    style={{
                                      borderColor: 'var(--border-strong)',
                                      color: 'var(--text-secondary)'
                                    }}
                                  >
                                    <RotateCcw size={11} /> 恢复默认文案
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs whitespace-pre-wrap" style={{ color: 'var(--text-secondary)' }}>
                              {p.content}
                            </p>
                          )}
                        </div>
                      )
                    })}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'memories' && (
          <section
            className="rounded-2xl border p-5 space-y-4"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-base font-semibold">个人核心档案</h2>
                {memoryUpdatedAt > 0 && memoryProfile && (
                  <div className="text-[11px] mt-0.5 tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                    更新于 {new Date(memoryUpdatedAt).toLocaleString('zh-CN', { hour12: false })}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={settings.auto_memory_enabled}
                    onChange={(e) => void patchSettings({ auto_memory_enabled: e.target.checked })}
                    className="accent-[var(--accent)]"
                  />
                  <span>对话自动更新</span>
                </label>
                <button
                  disabled={refreshingMemories}
                  onClick={async () => {
                    setRefreshingMemories(true)
                    try {
                      const res = await window.deskPet.memories.refreshFromHistory()
                      setEditingMemoryProfile(false)
                      await load()
                      showToast(res.content ? '个人档案已整理更新' : '暂未发现需要记入档案的信息')
                    } catch (err) {
                      showToast(
                        err instanceof Error
                          ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
                          : '整理失败'
                      )
                    } finally {
                      setRefreshingMemories(false)
                    }
                  }}
                  className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium disabled:opacity-50 hover:bg-[var(--bg-subtle)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--accent)' }}
                >
                  <Sparkles size={13} /> {refreshingMemories ? '整理中...' : 'AI 整理更新'}
                </button>
                {!editingMemoryProfile && (
                  <button
                    onClick={() => {
                      setMemoryDraft(
                        memoryProfile || '## 背景与方向\n- \n\n## 当前重点\n- \n\n## 偏好与习惯\n- '
                      )
                      setEditingMemoryProfile(true)
                    }}
                    className="btn-press flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs hover:bg-[var(--bg-subtle)]"
                    style={{ borderColor: 'var(--border-strong)' }}
                  >
                    <Pencil size={12} /> 编辑
                  </button>
                )}
                {memoryProfile && !editingMemoryProfile && (
                  <button
                    onClick={() =>
                      setPendingDelete({ kind: 'memory', id: 'core-profile', name: '个人核心档案' })
                    }
                    className="btn-press p-1.5 rounded-xl hover:bg-[var(--bg-subtle)]"
                    style={{ color: 'var(--danger)' }}
                    title="清空档案"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>

            {editingMemoryProfile ? (
              <div className="space-y-2.5">
                <textarea
                  rows={9}
                  value={memoryDraft}
                  onChange={(e) => setMemoryDraft(e.target.value)}
                  placeholder="## 背景与方向&#10;- &#10;&#10;## 当前重点&#10;- &#10;&#10;## 偏好与习惯&#10;- "
                  className="w-full p-3.5 rounded-xl border bg-transparent text-xs leading-relaxed font-mono outline-none focus:border-[var(--accent)]"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    onClick={() => setEditingMemoryProfile(false)}
                    className="btn-press px-3 py-1.5 rounded-xl border text-xs"
                    style={{ borderColor: 'var(--border-strong)' }}
                  >
                    取消
                  </button>
                  <button
                    onClick={async () => {
                      await window.deskPet.memories.saveProfile(memoryDraft)
                      setEditingMemoryProfile(false)
                      await load()
                      showToast('个人档案已保存')
                    }}
                    className="btn-press px-3.5 py-1.5 rounded-xl text-xs font-medium text-white"
                    style={{ background: 'var(--accent)' }}
                  >
                    保存档案
                  </button>
                </div>
              </div>
            ) : memoryProfile ? (
              <div
                onDoubleClick={() => {
                  setMemoryDraft(memoryProfile)
                  setEditingMemoryProfile(true)
                }}
                className="rounded-xl border p-4 text-xs leading-relaxed cursor-text"
                style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
                title="双击可编辑"
              >
                <MarkdownView content={memoryProfile} />
              </div>
            ) : (
              <p className="text-xs py-8 text-center" style={{ color: 'var(--text-tertiary)' }}>
                暂无档案。AI 会在日常对话中自动沉淀你的背景与偏好，也可点击右上角「AI 整理更新」从近期记录生成。
              </p>
            )}
          </section>
        )}

        {tab === 'browser' && (
          <div className="space-y-5">
            <section
              className="rounded-2xl border p-5 space-y-4"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Globe size={18} style={{ color: 'var(--accent)' }} />
                  <h2 className="text-base font-semibold">Chrome / Edge 浏览器控制</h2>
                </div>
                <div
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium"
                  style={{
                    background:
                      (browserStatus?.clients.length ?? 0) > 0
                        ? 'rgba(40,167,69,0.12)'
                        : 'var(--bg-subtle)',
                    color:
                      (browserStatus?.clients.length ?? 0) > 0
                        ? 'var(--success)'
                        : 'var(--text-secondary)'
                  }}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{
                      background:
                        (browserStatus?.clients.length ?? 0) > 0
                          ? 'var(--success)'
                          : 'var(--text-tertiary)'
                    }}
                  />
                  {(browserStatus?.clients.length ?? 0) > 0
                    ? `已连接 ${browserStatus!.clients.map((c) => c.browser).join('、')}`
                    : browserStatus?.running
                      ? '等待浏览器插件连接'
                      : '桥接已关闭'}
                </div>
              </div>

              {browserStatus?.lastError && (
                <div
                  className="rounded-xl px-3.5 py-2.5 text-xs"
                  style={{ background: 'rgba(255,59,48,0.1)', color: 'var(--danger)' }}
                >
                  {browserStatus.lastError}
                </div>
              )}

              <div className="space-y-3">
                <label className="flex items-center justify-between gap-4 cursor-pointer">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">启用本地浏览器桥接</span>
                    <span className="text-xs tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                      127.0.0.1:{browserStatus?.port ?? settings.browser_bridge_port}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.browser_bridge_enabled}
                    onChange={async (e) => {
                      await patchSettings({ browser_bridge_enabled: e.target.checked })
                      await load()
                    }}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                </label>

                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm font-medium">本地监听端口</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={bridgePortInput}
                      onChange={(e) => setBridgePortInput(e.target.value)}
                      className="w-24 px-2.5 py-1.5 rounded-xl border bg-transparent text-xs text-center tabular-nums"
                      style={{ borderColor: 'var(--border-strong)' }}
                    />
                    <button
                      onClick={async () => {
                        const parsed = Number(bridgePortInput)
                        if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
                          showToast('端口需为 1024 ~ 65535 之间的整数')
                          return
                        }
                        await patchSettings({ browser_bridge_port: parsed })
                        await load()
                      }}
                      className="btn-press px-3 py-1.5 rounded-xl text-xs font-medium border"
                      style={{ borderColor: 'var(--border-strong)' }}
                    >
                      应用
                    </button>
                  </div>
                </div>

                <label
                  className={`flex items-center justify-between gap-4 ${
                    !settings.browser_bridge_enabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                >
                  <span className="text-sm font-medium">允许 AI 主动操作浏览器</span>
                  <input
                    type="checkbox"
                    disabled={!settings.browser_bridge_enabled}
                    checked={settings.browser_allow_actions}
                    onChange={async (e) => {
                      await patchSettings({ browser_allow_actions: e.target.checked })
                    }}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                </label>

                <label
                  className={`flex items-center justify-between gap-4 ${
                    !settings.browser_bridge_enabled || !settings.browser_allow_actions
                      ? 'opacity-50 cursor-not-allowed'
                      : 'cursor-pointer'
                  }`}
                >
                  <span className="text-sm font-medium">操作浏览器前二次确认</span>
                  <input
                    type="checkbox"
                    disabled={!settings.browser_bridge_enabled || !settings.browser_allow_actions}
                    checked={settings.browser_confirm_actions}
                    onChange={async (e) => {
                      await patchSettings({ browser_confirm_actions: e.target.checked })
                    }}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                </label>
              </div>

              {browserStatus && browserStatus.clients.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    当前已连接的浏览器
                  </div>
                  {browserStatus.clients.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3"
                      style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold flex items-center gap-2">
                          <span>{c.browser}</span>
                          <span className="text-[11px] font-normal" style={{ color: 'var(--text-tertiary)' }}>
                            v{c.version}
                          </span>
                        </div>
                        <div className="truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                          {c.activeTab?.title
                            ? `当前页：${c.activeTab.title}`
                            : '已连接，随时可在对话中操作'}
                        </div>
                      </div>
                      {c.activeTab?.url && /^https?:\/\//i.test(c.activeTab.url) && (
                        <button
                          onClick={() => {
                            onOpenScheduledWatches?.({
                              name: (c.activeTab?.title || '网页监控').slice(0, 20),
                              url: c.activeTab?.url ?? ''
                            })
                          }}
                          className="btn-press shrink-0 px-2.5 py-1 rounded-lg text-[11px] border"
                          style={{ borderColor: 'var(--border-strong)', color: 'var(--accent)' }}
                        >
                          去定时任务监控此页
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div
                className="rounded-xl p-3.5 text-xs space-y-2"
                style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => void window.deskPet.browser.openExtensionDir()}
                    className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-white"
                    style={{ background: 'var(--accent)' }}
                  >
                    <FolderOpen size={13} /> 打开扩展目录
                  </button>
                  <button
                    onClick={() => void load()}
                    className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                  >
                    <RefreshCw size={13} /> 刷新连接状态
                  </button>
                  <button
                    onClick={() => onOpenScheduledWatches?.()}
                    className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--accent)' }}
                  >
                    前往「定时与监控」管理网页监控 ({browserStatus?.watches.length ?? 0})
                  </button>
                </div>
                {browserStatus?.extensionDir && (
                  <div className="text-[11px] break-all pt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                    扩展目录：{browserStatus.extensionDir}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {tab === 'data' && (
          <div className="space-y-5">
            <section
              className="rounded-2xl border p-5 space-y-3.5 text-sm"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
            >
              <h2 className="text-base font-semibold">通用设置</h2>
              <div className="flex items-center justify-between gap-4">
                <span className="font-medium">外观主题</span>
                <AppleSelect
                  size="sm"
                  value={settings.theme}
                  onChange={(val) => void patchSettings({ theme: val })}
                  options={[
                    { value: 'system', label: '跟随系统' },
                    { value: 'light', label: '浅色' },
                    { value: 'dark', label: '深色' }
                  ]}
                  className="w-36"
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="font-medium">主题强调色</span>
                <div className="flex items-center gap-2">
                  {(
                    [
                      { id: 'blue', color: '#0071e3', label: '默认蓝' },
                      { id: 'pink', color: '#e5488b', label: '樱花粉' },
                      { id: 'purple', color: '#7c5cff', label: '薰衣草紫' },
                      { id: 'green', color: '#22a06b', label: '薄荷绿' },
                      { id: 'orange', color: '#f07b1c', label: '暖橘橙' }
                    ] as const
                  ).map((item) => {
                    const active = settings.accent_color === item.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => void patchSettings({ accent_color: item.id })}
                        title={item.label}
                        className="btn-press w-6 h-6 rounded-full flex items-center justify-center transition-transform"
                        style={{
                          background: item.color,
                          boxShadow: active ? `0 0 0 2px var(--bg-surface), 0 0 0 4px ${item.color}` : 'none'
                        }}
                      >
                        {active && <Check size={12} className="text-white" />}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                <label
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors hover:border-[var(--border-strong)]"
                  style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                >
                  <span className="font-medium">显示桌面宠物</span>
                  <input
                    type="checkbox"
                    checked={settings.pet_visible}
                    onChange={(e) => void patchSettings({ pet_visible: e.target.checked })}
                    className="w-4 h-4 accent-[var(--accent)] shrink-0"
                  />
                </label>

                <label
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors hover:border-[var(--border-strong)]"
                  style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                >
                  <span className="font-medium">自主小动作</span>
                  <input
                    type="checkbox"
                    checked={settings.pet_autonomous_actions}
                    onChange={(e) => void patchSettings({ pet_autonomous_actions: e.target.checked })}
                    className="w-4 h-4 accent-[var(--accent)] shrink-0"
                  />
                </label>

                <label
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors hover:border-[var(--border-strong)]"
                  style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                >
                  <span className="font-medium">贴边半隐藏</span>
                  <input
                    type="checkbox"
                    checked={settings.pet_edge_hide}
                    onChange={(e) => void patchSettings({ pet_edge_hide: e.target.checked })}
                    className="w-4 h-4 accent-[var(--accent)] shrink-0"
                  />
                </label>

                <label
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors hover:border-[var(--border-strong)]"
                  style={{
                    borderColor: settings.pet_click_through ? 'var(--accent)' : 'var(--border-hairline)',
                    background: settings.pet_click_through ? 'var(--accent-soft)' : 'var(--bg-canvas)'
                  }}
                >
                  <span className="font-medium">鼠标穿透</span>
                  <input
                    type="checkbox"
                    checked={settings.pet_click_through}
                    onChange={(e) => void patchSettings({ pet_click_through: e.target.checked })}
                    className="w-4 h-4 accent-[var(--accent)] shrink-0"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5 text-xs">
                <label
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors hover:border-[var(--border-strong)]"
                  style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                >
                  <span className="font-medium">开机自动启动</span>
                  <input
                    type="checkbox"
                    checked={settings.autostart}
                    onChange={(e) => void patchSettings({ autostart: e.target.checked })}
                    className="w-4 h-4 accent-[var(--accent)] shrink-0"
                  />
                </label>
                <label
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors hover:border-[var(--border-strong)]"
                  style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                >
                  <span className="font-medium">全局飘雪特效</span>
                  <input
                    type="checkbox"
                    checked={settings.snow_enabled}
                    onChange={(e) => void patchSettings({ snow_enabled: e.target.checked })}
                    className="w-4 h-4 accent-[var(--accent)] shrink-0"
                  />
                </label>
              </div>
            </section>

            <section
              className="rounded-2xl border p-5 space-y-3.5"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">快捷键</h2>
                <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  点击输入框按键录制，退格键清空
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {(
                  [
                    ['pet_shortcut', '呼出桌宠小窗', settings.pet_shortcut],
                    ['pet_click_through_shortcut', '切换鼠标穿透', settings.pet_click_through_shortcut],
                    ['pet_note_shortcut', '快速随手记', settings.pet_note_shortcut],
                    ['pet_toggle_visible_shortcut', '显示 / 隐藏桌宠', settings.pet_toggle_visible_shortcut],
                    ['pet_focus_shortcut', '开始 / 暂停专注', settings.pet_focus_shortcut]
                  ] as const
                ).map(([field, label, val]) => {
                  const isRec = recordingShortcutField === field
                  return (
                    <label key={field} className="space-y-1.5">
                      <span className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {label}
                      </span>
                      <input
                        readOnly
                        value={isRec ? '请按下组合键...' : val}
                        placeholder="未设置"
                        onFocus={() => setRecordingShortcutField(field)}
                        onBlur={() => setRecordingShortcutField((cur) => (cur === field ? null : cur))}
                        onKeyDown={(e) => {
                          if (!isRec) return
                          e.preventDefault()
                          if (e.key === 'Escape') {
                            setRecordingShortcutField(null)
                            return
                          }
                          if (e.key === 'Backspace' || e.key === 'Delete') {
                            setRecordingShortcutField(null)
                            void patchSettings({ [field]: '' } as Partial<AppSettings>)
                            return
                          }
                          if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
                          const parts: string[] = []
                          if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl')
                          if (e.altKey) parts.push('Alt')
                          if (e.shiftKey) parts.push('Shift')
                          const keyName =
                            e.key === ' '
                              ? 'Space'
                              : e.key.length === 1
                                ? e.key.toUpperCase()
                                : e.key
                          parts.push(keyName)
                          const combo = parts.join('+')
                          setRecordingShortcutField(null)
                          void patchSettings({ [field]: combo } as Partial<AppSettings>)
                        }}
                        className="w-full px-3 py-1.5 rounded-xl border bg-transparent text-xs tabular-nums outline-none cursor-pointer focus:border-[var(--accent)]"
                        style={{
                          borderColor: isRec ? 'var(--accent)' : 'var(--border-strong)',
                          color: isRec ? 'var(--accent)' : 'var(--text-primary)'
                        }}
                      />
                    </label>
                  )
                })}

                <div className="space-y-1.5">
                  <span className="block font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>
                    穿透态临时右键修饰键
                  </span>
                  <AppleSelect
                    size="sm"
                    value={settings.pet_click_through_modifier}
                    onChange={(val) => void patchSettings({ pet_click_through_modifier: val })}
                    options={[
                      { value: 'Alt', label: '按住 Alt + 右键桌宠' },
                      { value: 'Ctrl', label: '按住 Ctrl + 右键桌宠' },
                      { value: 'Shift', label: '按住 Shift + 右键桌宠' }
                    ]}
                    className="w-full"
                  />
                </div>
              </div>
            </section>

            <section
              className="rounded-2xl border p-5 space-y-3"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
            >
              <h2 className="text-sm font-semibold">本地数据与迁移备份</h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                所有记录、待办、截图与皮肤均保存在本机。导出包支持一键换机无损合并，不含 API Key。
              </p>
              {dataDir && (
                <div
                  className="px-3 py-2 rounded-xl text-[11px] flex items-center justify-between gap-2"
                  style={{ background: 'var(--bg-canvas)', color: 'var(--text-secondary)' }}
                >
                  <span className="truncate font-mono">{dataDir}</span>
                  <button
                    onClick={() => void window.deskPet.transfer.openDataDir()}
                    className="shrink-0 font-medium hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    打开目录
                  </button>
                </div>
              )}
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={includeSkinsZip}
                  onChange={(e) => setIncludeSkinsZip(e.target.checked)}
                />
                导出时一并打包自定义桌宠皮肤
              </label>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={async () => {
                    const out = await window.deskPet.transfer.exportZip(includeSkinsZip)
                    if (out) showToast('已导出迁移包')
                  }}
                  className="btn-press flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  <Download size={14} /> 导出迁移包
                </button>
                <button
                  onClick={async () => {
                    try {
                      const res = await window.deskPet.transfer.importZip()
                      if (res) {
                        showToast(
                          `导入成功：还原 ${res.restoredAttachments} 张图片、${res.restoredSkins} 个皮肤文件`
                        )
                      }
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : '导入失败')
                    }
                  }}
                  className="btn-press flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium border"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <Upload size={14} /> 导入迁移包
                </button>
                <button
                  onClick={() => void window.deskPet.transfer.openBackupDir()}
                  className="btn-press flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium border"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <FolderOpen size={14} /> 打开自动备份目录
                </button>
              </div>
            </section>
          </div>
        )}
      </div>

      <SkinDiyModal
        open={diyOpen}
        editingSkin={editingSkin}
        personas={personaList}
        onClose={() => {
          setDiyOpen(false)
          setEditingSkin(null)
        }}
        onSaved={async (savedSkin, isEdit) => {
          if (!isEdit || settings.pet_skin_id === savedSkin.id) {
            await applySkinSelection(savedSkin)
          }
          await load()
          showToast(isEdit ? `已保存「${savedSkin.name}」` : `已创建并启用「${savedSkin.name}」`)
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.kind === 'prompt'
            ? '删除人设？'
            : pendingDelete?.kind === 'memory'
              ? '删除长期记忆？'
              : '删除自定义皮肤？'
        }
        description={
          pendingDelete?.kind === 'prompt'
            ? `确定删除「${pendingDelete.name}」吗？`
            : pendingDelete?.kind === 'memory'
              ? `确定删除记忆「${pendingDelete.name}」吗？`
              : `确定永久删除自定义皮肤「${pendingDelete?.name ?? ''}」吗？`
        }
        confirmLabel="确认删除"
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          const target = pendingDelete
          setPendingDelete(null)
          if (!target) return
          try {
            if (target.kind === 'prompt') {
              await window.deskPet.prompts.delete(target.id)
              if (settings.active_persona_id === target.id) {
                const nextPersona = prompts.find(
                  (p) => p.kind === 'persona' && p.id !== target.id
                )
                if (nextPersona) {
                  await patchSettings({ active_persona_id: nextPersona.id })
                }
              }
              if (editingPromptId === target.id) setEditingPromptId(null)
            } else if (target.kind === 'memory') {
              await window.deskPet.memories.clearProfile()
            } else {
              await window.deskPet.skins.deleteSkin(target.id)
            }
            await load()
            showToast('已删除')
          } catch (err) {
            showToast(err instanceof Error ? err.message : '删除失败')
          }
        }}
      />

      {toast && (
        <div
          className="fixed bottom-5 right-5 px-3.5 py-2 rounded-xl text-xs font-medium text-white z-50"
          style={{ background: 'rgba(29,29,31,0.9)' }}
        >
          {toast}
        </div>
      )}
    </div>
  )
}
