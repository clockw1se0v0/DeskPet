import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import type { PetCustomAction, PetSkin, PetSkinStateAsset, PetState } from '@shared/types'

export const BUILTIN_SKINS: PetSkin[] = [
  {
    id: 'builtin-mochi',
    name: '软萌团子 · Mochi',
    description: '温柔圆润的糯米小团子，会眨眼、弹跳、开心冒泡',
    author: 'Built-in',
    is_builtin: true,
    builtin_variant: 'mochi',
    default_scale: 1,
    states: {}
  },
  {
    id: 'builtin-pixelcat',
    name: '像素小橘 · PixelCat',
    description: '复古像素风桌面小猫，摇尾巴、眯眼打盹、专注盯屏',
    author: 'Built-in',
    is_builtin: true,
    builtin_variant: 'pixelcat',
    default_scale: 1,
    states: {}
  },
  {
    id: 'builtin-spark',
    name: '光灵精灵 · Spark',
    description: '极简几何悬浮光灵，适合冷静专注的极客桌面',
    author: 'Built-in',
    is_builtin: true,
    builtin_variant: 'spark',
    default_scale: 1,
    states: {}
  }
]

const ALL_STATES: PetState[] = [
  'idle',
  'listening',
  'thinking',
  'speaking',
  'reminding',
  'happy',
  'sleeping',
  'offline'
]

export class SkinsService {
  public readonly skinsDir: string

  constructor(
    userDataDir: string,
    private readonly onChanged?: (scope: 'skins') => void
  ) {
    this.skinsDir = path.join(userDataDir, 'skins')
    fs.mkdirSync(this.skinsDir, { recursive: true })
  }

  public seedBundledSkins(
    bundledDir: string,
    isSeeded: (skinId: string) => boolean,
    markSeeded: (skinId: string) => void
  ): void {
    if (!bundledDir || !fs.existsSync(bundledDir)) return
    let copiedAny = false
    for (const dirName of fs.readdirSync(bundledDir)) {
      if (!this.isSafeSkinId(dirName)) continue
      const srcDir = path.join(bundledDir, dirName)
      if (!fs.statSync(srcDir).isDirectory()) continue
      if (!fs.existsSync(path.join(srcDir, 'pet.json'))) continue

      const destDir = path.join(this.skinsDir, dirName)
      if (fs.existsSync(destDir)) {
        if (!isSeeded(dirName)) markSeeded(dirName)
        continue
      }
      if (isSeeded(dirName)) continue

      try {
        fs.mkdirSync(destDir, { recursive: true })
        for (const file of fs.readdirSync(srcDir)) {
          const srcFile = path.join(srcDir, file)
          if (fs.statSync(srcFile).isFile()) {
            fs.copyFileSync(srcFile, path.join(destDir, file))
          }
        }
        markSeeded(dirName)
        copiedAny = true
      } catch {
        // Ignore non-fatal seed failure
      }
    }
    if (copiedAny) {
      this.onChanged?.('skins')
    }
  }

  public list(): PetSkin[] {
    const custom: PetSkin[] = []
    if (fs.existsSync(this.skinsDir)) {
      for (const dirName of fs.readdirSync(this.skinsDir)) {
        const dirPath = path.join(this.skinsDir, dirName)
        if (!fs.statSync(dirPath).isDirectory()) continue
        const manifestPath = path.join(dirPath, 'pet.json')
        if (!fs.existsSync(manifestPath)) continue
        try {
          const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<PetSkin>
          const resolvedStates: Partial<Record<PetState, PetSkinStateAsset>> = {}
          if (raw.states) {
            for (const st of ALL_STATES) {
              const asset = raw.states[st]
              if (asset && asset.src) {
                resolvedStates[st] = {
                  ...asset,
                  src: asset.src.startsWith('pet-skin://')
                    ? asset.src
                    : `pet-skin://${dirName}/${asset.src.replace(/^\/+/, '')}`
                }
              }
            }
          }
          const resolvedCustomActions: PetCustomAction[] = Array.isArray(raw.custom_actions)
            ? raw.custom_actions
                .filter((a): a is PetCustomAction => Boolean(a && a.id && a.name && a.src))
                .map((a) => ({
                  ...a,
                  src: a.src.startsWith('pet-skin://')
                    ? a.src
                    : `pet-skin://${dirName}/${a.src.replace(/^\/+/, '')}`
                }))
            : []
          custom.push({
            id: dirName,
            name: raw.name || dirName,
            description: raw.description || '自定义桌宠皮肤',
            author: raw.author || 'Custom',
            is_builtin: false,
            motion_preset: raw.motion_preset ?? 'bouncy',
            persona_id: raw.persona_id || undefined,
            default_scale: raw.default_scale ?? 1,
            states: resolvedStates,
            custom_actions: resolvedCustomActions
          })
        } catch {
          // Ignore malformed skin directory
        }
      }
    }
    return [...BUILTIN_SKINS, ...custom]
  }

  public createFromSingleImage(name: string, sourceFilePath: string): PetSkin {
    const skinId = `custom-${crypto.randomUUID().slice(0, 8)}`
    const targetDir = path.join(this.skinsDir, skinId)
    fs.mkdirSync(targetDir, { recursive: true })

    const ext = path.extname(sourceFilePath).toLowerCase() || '.webp'
    const assetName = `idle${ext}`
    fs.copyFileSync(sourceFilePath, path.join(targetDir, assetName))

    const states: Partial<Record<PetState, PetSkinStateAsset>> = {}
    for (const st of ALL_STATES) {
      states[st] = { type: 'image', src: assetName }
    }

    const manifest = {
      id: skinId,
      name: name.trim() || path.basename(sourceFilePath, ext),
      description: '由单张动图快速创建的桌宠皮肤',
      author: 'User',
      default_scale: 1,
      states
    }
    fs.writeFileSync(path.join(targetDir, 'pet.json'), JSON.stringify(manifest, null, 2), 'utf8')
    this.onChanged?.('skins')
    return this.list().find((s) => s.id === skinId)!
  }

  public createDiySkin(input: {
    name: string
    motion_preset?: 'bouncy' | 'gentle' | 'floating' | 'calm'
    persona_id?: string
    states: Partial<
      Record<
        PetState,
        {
          ext: string
          data: Uint8Array
          type: 'image' | 'video'
          chromaKey?: boolean
          chromaTolerance?: number
          chromaColor?: [number, number, number]
        }
      >
    >
    custom_actions?: Array<{
      id?: string
      name: string
      ext: string
      data: Uint8Array
      type: 'image' | 'video'
      chromaKey?: boolean
      chromaTolerance?: number
      chromaColor?: [number, number, number]
    }>
  }): PetSkin {
    if (!input.states.idle) {
      throw new Error('请先上传桌宠形象素材')
    }
    const skinId = `diy-${crypto.randomUUID().slice(0, 8)}`
    const targetDir = path.join(this.skinsDir, skinId)
    fs.mkdirSync(targetDir, { recursive: true })

    try {
      const savedAssets: Partial<Record<PetState, PetSkinStateAsset>> = {}
      const allowedExts = new Set(['.webp', '.gif', '.apng', '.png', '.jpg', '.jpeg', '.webm', '.mp4', '.mov'])

      for (const st of ALL_STATES) {
        const slot = input.states[st]
        if (!slot) continue
        const cleanExt = slot.ext.toLowerCase().startsWith('.') ? slot.ext.toLowerCase() : `.${slot.ext.toLowerCase()}`
        const safeExt = allowedExts.has(cleanExt) ? cleanExt : slot.type === 'video' ? '.mp4' : '.png'
        const fileName = `${st}${safeExt}`
        fs.writeFileSync(path.join(targetDir, fileName), Buffer.from(slot.data))
        savedAssets[st] = {
          type: slot.type,
          src: fileName,
          ...(slot.type === 'video'
            ? {
                chromaKey: Boolean(slot.chromaKey),
                chromaTolerance:
                  typeof slot.chromaTolerance === 'number'
                    ? Math.max(15, Math.min(140, Math.round(slot.chromaTolerance)))
                    : 55,
                chromaColor: slot.chromaColor
              }
            : {})
        }
      }

      // Fill unspecified slots with idle fallback
      const idleAsset = savedAssets.idle!
      for (const st of ALL_STATES) {
        if (!savedAssets[st]) {
          savedAssets[st] = { ...idleAsset }
        }
      }

      const savedActions: PetCustomAction[] = []
      for (const act of input.custom_actions ?? []) {
        const actId = act.id || `act-${crypto.randomUUID().slice(0, 8)}`
        const cleanExt = act.ext.toLowerCase().startsWith('.') ? act.ext.toLowerCase() : `.${act.ext.toLowerCase()}`
        const safeExt = allowedExts.has(cleanExt) ? cleanExt : act.type === 'video' ? '.mp4' : '.png'
        const fileName = `action-${actId}${safeExt}`
        fs.writeFileSync(path.join(targetDir, fileName), Buffer.from(act.data))
        savedActions.push({
          id: actId,
          name: act.name.trim() || '小动作',
          type: act.type,
          src: fileName,
          ...(act.type === 'video'
            ? {
                chromaKey: Boolean(act.chromaKey),
                chromaTolerance:
                  typeof act.chromaTolerance === 'number'
                    ? Math.max(15, Math.min(140, Math.round(act.chromaTolerance)))
                    : 55,
                chromaColor: act.chromaColor
              }
            : {})
        })
      }

      const manifest = {
        id: skinId,
        name: input.name.trim() || '我的 DIY 桌宠',
        description: '自定义桌宠',
        author: 'DIY',
        motion_preset: input.motion_preset ?? 'bouncy',
        persona_id: input.persona_id || undefined,
        default_scale: 1,
        states: savedAssets,
        custom_actions: savedActions
      }
      fs.writeFileSync(path.join(targetDir, 'pet.json'), JSON.stringify(manifest, null, 2), 'utf8')
      this.onChanged?.('skins')
      return this.list().find((s) => s.id === skinId)!
    } catch (err) {
      fs.rmSync(targetDir, { recursive: true, force: true })
      throw err
    }
  }

  public updateDiySkin(input: {
    skinId: string
    name: string
    motion_preset?: 'bouncy' | 'gentle' | 'floating' | 'calm'
    persona_id?: string
    states: Partial<
      Record<
        PetState,
        | {
            ext: string
            data: Uint8Array
            type: 'image' | 'video'
            chromaKey?: boolean
            chromaTolerance?: number
            chromaColor?: [number, number, number]
          }
        | {
            keepExisting: true
            chromaKey?: boolean
            chromaTolerance?: number
            chromaColor?: [number, number, number]
          }
        | { clear: true }
      >
    >
    custom_actions?: Array<
      | {
          id?: string
          name: string
          ext: string
          data: Uint8Array
          type: 'image' | 'video'
          chromaKey?: boolean
          chromaTolerance?: number
          chromaColor?: [number, number, number]
        }
      | {
          id: string
          name: string
          keepExisting: true
          chromaKey?: boolean
          chromaTolerance?: number
          chromaColor?: [number, number, number]
        }
    >
  }): PetSkin {
    if (!this.isSafeSkinId(input.skinId) || BUILTIN_SKINS.some((b) => b.id === input.skinId)) {
      throw new Error('该皮肤不可编辑')
    }
    const skinsRoot = path.resolve(this.skinsDir)
    const targetDir = path.resolve(skinsRoot, input.skinId)
    if (!targetDir.startsWith(skinsRoot + path.sep) || !fs.existsSync(targetDir)) {
      throw new Error('未找到对应的自定义皮肤')
    }
    const manifestPath = path.join(targetDir, 'pet.json')
    if (!fs.existsSync(manifestPath)) {
      throw new Error('皮肤配置文件不存在')
    }

    const existingManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<PetSkin>
    const existingStates = existingManifest.states ?? {}
    const existingActions = Array.isArray(existingManifest.custom_actions)
      ? existingManifest.custom_actions
      : []
    const allowedExts = new Set(['.webp', '.gif', '.apng', '.png', '.jpg', '.jpeg', '.webm', '.mp4', '.mov'])
    const nextStates: Partial<Record<PetState, PetSkinStateAsset>> = {}

    const stamp = Date.now().toString(36)

    for (const st of ALL_STATES) {
      const patch = input.states[st]
      if (!patch) {
        if (existingStates[st]) nextStates[st] = existingStates[st]
        continue
      }
      if ('clear' in patch && patch.clear) {
        continue
      }
      if ('keepExisting' in patch && patch.keepExisting) {
        const cur = existingStates[st]
        if (cur) {
          nextStates[st] = {
            ...cur,
            ...(cur.type === 'video' && patch.chromaKey !== undefined
              ? {
                  chromaKey: patch.chromaKey,
                  chromaTolerance:
                    typeof patch.chromaTolerance === 'number'
                      ? Math.max(15, Math.min(140, Math.round(patch.chromaTolerance)))
                      : cur.chromaTolerance,
                  chromaColor: patch.chromaColor ?? cur.chromaColor
                }
              : {})
          }
        }
        continue
      }
      if ('data' in patch) {
        const cleanExt = patch.ext.toLowerCase().startsWith('.') ? patch.ext.toLowerCase() : `.${patch.ext.toLowerCase()}`
        const safeExt = allowedExts.has(cleanExt) ? cleanExt : patch.type === 'video' ? '.mp4' : '.png'
        const fileName = `${st}-${stamp}${safeExt}`
        fs.writeFileSync(path.join(targetDir, fileName), Buffer.from(patch.data))
        nextStates[st] = {
          type: patch.type,
          src: fileName,
          ...(patch.type === 'video'
            ? {
                chromaKey: Boolean(patch.chromaKey),
                chromaTolerance:
                  typeof patch.chromaTolerance === 'number'
                    ? Math.max(15, Math.min(140, Math.round(patch.chromaTolerance)))
                    : 55,
                chromaColor: patch.chromaColor
              }
            : {})
        }
      }
    }

    const idleAsset = nextStates.idle ?? existingStates.idle
    if (!idleAsset) {
      throw new Error('待机动作素材不能为空')
    }
    for (const st of ALL_STATES) {
      if (!nextStates[st]) {
        nextStates[st] = { ...idleAsset }
      }
    }

    let nextActions: PetCustomAction[] = existingActions
    if (input.custom_actions !== undefined) {
      nextActions = []
      for (const act of input.custom_actions) {
        if ('keepExisting' in act && act.keepExisting) {
          const prev = existingActions.find((a) => a.id === act.id)
          if (prev) {
            nextActions.push({
              ...prev,
              name: act.name.trim() || prev.name,
              ...(prev.type === 'video' && act.chromaKey !== undefined
                ? {
                    chromaKey: act.chromaKey,
                    chromaTolerance:
                      typeof act.chromaTolerance === 'number'
                        ? Math.max(15, Math.min(140, Math.round(act.chromaTolerance)))
                        : prev.chromaTolerance,
                    chromaColor: act.chromaColor ?? prev.chromaColor
                  }
                : {})
            })
          }
        } else if ('data' in act) {
          const actId = act.id || `act-${crypto.randomUUID().slice(0, 8)}`
          const cleanExt = act.ext.toLowerCase().startsWith('.') ? act.ext.toLowerCase() : `.${act.ext.toLowerCase()}`
          const safeExt = allowedExts.has(cleanExt) ? cleanExt : act.type === 'video' ? '.mp4' : '.png'
          const fileName = `action-${actId}-${stamp}${safeExt}`
          fs.writeFileSync(path.join(targetDir, fileName), Buffer.from(act.data))
          nextActions.push({
            id: actId,
            name: act.name.trim() || '小动作',
            type: act.type,
            src: fileName,
            ...(act.type === 'video'
              ? {
                  chromaKey: Boolean(act.chromaKey),
                  chromaTolerance:
                    typeof act.chromaTolerance === 'number'
                      ? Math.max(15, Math.min(140, Math.round(act.chromaTolerance)))
                      : 55,
                  chromaColor: act.chromaColor
                }
              : {})
          })
        }
      }
    }

    const updatedManifest = {
      ...existingManifest,
      id: input.skinId,
      name: input.name.trim() || existingManifest.name || '自定义桌宠',
      motion_preset: input.motion_preset ?? existingManifest.motion_preset ?? 'bouncy',
      persona_id: input.persona_id !== undefined ? input.persona_id || undefined : existingManifest.persona_id,
      states: nextStates,
      custom_actions: nextActions
    }
    fs.writeFileSync(manifestPath, JSON.stringify(updatedManifest, null, 2), 'utf8')
    this.onChanged?.('skins')
    return this.list().find((s) => s.id === input.skinId)!
  }

  public exportSkinZipBuffer(
    skinId: string,
    bundledPersona?: { name: string; content: string } | null
  ): Uint8Array {
    if (!this.isSafeSkinId(skinId)) {
      throw new Error('非法的皮肤 ID')
    }
    const skinsRoot = path.resolve(this.skinsDir)
    const dirPath = path.resolve(skinsRoot, skinId)
    if (!dirPath.startsWith(skinsRoot + path.sep) || !fs.existsSync(dirPath)) {
      throw new Error('未找到该自定义皮肤')
    }
    const entries: Record<string, Uint8Array> = {}
    for (const file of fs.readdirSync(dirPath)) {
      const full = path.join(dirPath, file)
      if (!fs.statSync(full).isFile()) continue
      if (file === 'pet.json' && bundledPersona && bundledPersona.name.trim() && bundledPersona.content.trim()) {
        try {
          const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as Record<string, unknown>
          parsed.bundled_persona = {
            name: bundledPersona.name.trim(),
            content: bundledPersona.content.trim()
          }
          entries[file] = new Uint8Array(Buffer.from(JSON.stringify(parsed, null, 2), 'utf8'))
          continue
        } catch {
          // fallback to raw bytes
        }
      }
      entries[file] = new Uint8Array(fs.readFileSync(full))
    }
    return zipSync(entries, { level: 6 })
  }

  public importFromZip(
    zipFilePath: string,
    resolveBundledPersona?: (persona: { name: string; content: string }) => string | null
  ): PetSkin {
    const bytes = fs.readFileSync(zipFilePath)
    const files = unzipSync(new Uint8Array(bytes))
    const skinId = `pack-${crypto.randomUUID().slice(0, 8)}`
    const targetDir = path.join(this.skinsDir, skinId)
    fs.mkdirSync(targetDir, { recursive: true })

    // Detect optional single top-level directory inside zip
    const entries = Object.keys(files).filter((k) => !k.endsWith('/'))
    let stripPrefix = ''
    if (entries.length > 0) {
      const firstSeg = entries[0].split('/')[0]
      if (firstSeg && entries.every((e) => e.startsWith(`${firstSeg}/`))) {
        stripPrefix = `${firstSeg}/`
      }
    }

    const resolvedTargetDir = path.resolve(targetDir)
    let firstImageName: string | null = null
    try {
      for (const [rawKey, data] of Object.entries(files)) {
        if (rawKey.endsWith('/')) continue
        const rel = stripPrefix ? rawKey.slice(stripPrefix.length) : rawKey
        const normalized = path.normalize(rel).replace(/^(\.\.[/\\])+/, '')
        if (!normalized || normalized === '.' || normalized === '..' || path.isAbsolute(normalized)) continue
        const outPath = path.resolve(resolvedTargetDir, normalized)
        if (!outPath.startsWith(resolvedTargetDir + path.sep)) continue
        fs.mkdirSync(path.dirname(outPath), { recursive: true })
        fs.writeFileSync(outPath, data)
        if (!firstImageName && /\.(webp|gif|apng|png)$/i.test(normalized)) {
          firstImageName = normalized.replace(/\\/g, '/')
        }
      }

      const manifestPath = path.join(targetDir, 'pet.json')
      if (!fs.existsSync(manifestPath)) {
        if (!firstImageName) {
          throw new Error('皮肤包中未找到 pet.json 或动图文件')
        }
        const states: Partial<Record<PetState, PetSkinStateAsset>> = {}
        for (const st of ALL_STATES) {
          states[st] = { type: 'image', src: firstImageName }
        }
        fs.writeFileSync(
          manifestPath,
          JSON.stringify(
            {
              id: skinId,
              name: path.basename(zipFilePath, path.extname(zipFilePath)),
              description: '导入的皮肤包',
              author: 'Imported',
              default_scale: 1,
              states
            },
            null,
            2
          ),
          'utf8'
        )
      } else {
        // Validate manifest JSON and restore bundled custom persona if present
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
        const bp = parsed.bundled_persona as { name?: unknown; content?: unknown } | undefined
        if (
          bp &&
          typeof bp.name === 'string' &&
          bp.name.trim() &&
          typeof bp.content === 'string' &&
          bp.content.trim() &&
          resolveBundledPersona
        ) {
          const restoredId = resolveBundledPersona({ name: bp.name.trim(), content: bp.content.trim() })
          if (restoredId) {
            parsed.persona_id = restoredId
          }
          delete parsed.bundled_persona
          fs.writeFileSync(manifestPath, JSON.stringify(parsed, null, 2), 'utf8')
        }
      }

      const imported = this.list().find((s) => s.id === skinId)
      if (!imported) {
        throw new Error('皮肤包配置 pet.json 格式无效')
      }
      this.onChanged?.('skins')
      return imported
    } catch (err) {
      fs.rmSync(targetDir, { recursive: true, force: true })
      throw err
    }
  }

  private isSafeSkinId(skinId: string): boolean {
    if (!skinId || skinId === '.' || skinId === '..') return false
    if (skinId.includes('/') || skinId.includes('\\') || skinId.includes('..')) return false
    return /^[a-zA-Z0-9._-]+$/.test(skinId)
  }

  public deleteSkin(skinId: string): void {
    if (BUILTIN_SKINS.some((b) => b.id === skinId)) {
      throw new Error('内置皮肤不可删除')
    }
    if (!this.isSafeSkinId(skinId)) {
      throw new Error('非法的皮肤 ID')
    }
    const skinsRoot = path.resolve(this.skinsDir)
    const dirPath = path.resolve(skinsRoot, skinId)
    if (!dirPath.startsWith(skinsRoot + path.sep)) {
      throw new Error('非法的皮肤目录路径')
    }
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true })
      this.onChanged?.('skins')
    }
  }

  public resolveSkinAsset(skinId: string, relPath: string): string | null {
    if (!this.isSafeSkinId(skinId)) return null
    const skinsRoot = path.resolve(this.skinsDir)
    const baseDir = path.resolve(skinsRoot, skinId)
    if (!baseDir.startsWith(skinsRoot + path.sep)) return null
    const target = path.resolve(baseDir, relPath)
    if (!target.startsWith(baseDir + path.sep)) return null
    if (!fs.existsSync(target)) return null
    try {
      return fs.statSync(target).isFile() ? target : null
    } catch {
      return null
    }
  }
}
