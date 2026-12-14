import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Film,
  Image as ImageIcon,
  Pipette,
  Plus,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X
} from 'lucide-react'
import type { PetMotionPreset, PetSkin, PetState, PromptItem } from '@shared/types'
import { PetAvatar } from '@renderer/shared/PetAvatar'
import { AppleSelect } from '@renderer/shared/AppleSelect'

interface PickedSeed {
  rx: number // 0..1 relative x
  ry: number // 0..1 relative y
  color: [number, number, number]
}

interface SlotDraft {
  file?: File // undefined when loaded from an existing saved skin
  fileName: string
  rawUrl: string // objectURL for newly picked file, or pet-skin:// for existing
  isObjectUrl: boolean
  cutoutObjectUrl: string | null
  cutoutBytes: Uint8Array | null
  ext: string
  type: 'image' | 'video'
  isAnimatedGif: boolean
  removeBg: boolean
  tolerance: number
  bgColor?: [number, number, number]
  extraSeeds: PickedSeed[]
  modified: boolean
}

interface CustomActionDraft {
  id: string
  name: string
  file?: File
  fileName: string
  rawUrl: string
  isObjectUrl: boolean
  cutoutObjectUrl: string | null
  cutoutBytes: Uint8Array | null
  ext: string
  type: 'image' | 'video'
  isAnimatedGif: boolean
  chromaKey: boolean
  chromaTolerance: number
  extraSeeds: PickedSeed[]
  isExisting: boolean
}

const PREVIEW_STATES: Array<{ state: PetState; label: string }> = [
  { state: 'idle', label: '待机' },
  { state: 'happy', label: '开心' },
  { state: 'thinking', label: '思考' },
  { state: 'speaking', label: '说话' },
  { state: 'sleeping', label: '睡觉' }
]

const EXTRA_SLOTS: Array<{ state: PetState; label: string }> = [
  { state: 'happy', label: '开心 / 摸头' },
  { state: 'thinking', label: '思考中' },
  { state: 'speaking', label: '说话中' },
  { state: 'reminding', label: '提醒中' },
  { state: 'sleeping', label: '睡觉 / 免打扰' }
]

const MOTION_PRESETS: Array<{ id: PetMotionPreset; label: string; desc: string }> = [
  { id: 'bouncy', label: '元气弹跳', desc: '活泼轻跳' },
  { id: 'gentle', label: '温柔呼吸', desc: '轻柔摇摆' },
  { id: 'floating', label: '悬浮光灵', desc: '轻盈漂浮' },
  { id: 'calm', label: '安静微动', desc: '极简少动' }
]

function inferStateFromFilename(name: string): PetState {
  const lower = name.toLowerCase()
  if (lower.includes('happy') || lower.includes('smile') || lower.includes('开心') || lower.includes('喜')) {
    return 'happy'
  }
  if (lower.includes('think') || lower.includes('思考') || lower.includes('想')) {
    return 'thinking'
  }
  if (lower.includes('speak') || lower.includes('talk') || lower.includes('说')) {
    return 'speaking'
  }
  if (lower.includes('remind') || lower.includes('alert') || lower.includes('提醒')) {
    return 'reminding'
  }
  if (lower.includes('sleep') || lower.includes('nap') || lower.includes('睡')) {
    return 'sleeping'
  }
  return 'idle'
}

/**
 * Edge-connected + user-clicked-seed flood-fill background removal with soft feathering
 * and automatic bounding-box trim. Supports stacking multiple background colors (e.g.
 * white sky + green ground) without re-exposing previously removed areas.
 */
async function runStaticImageCutout(
  imgUrl: string,
  tolerance: number,
  extraSeeds: PickedSeed[] = [],
  includeAutoEdge = true
): Promise<{
  pngBytes: Uint8Array
  previewUrl: string
  detectedColor: [number, number, number]
  alreadyTransparent: boolean
}> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.crossOrigin = 'anonymous'
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('图片加载失败'))
    el.src = imgUrl
  })

  const maxDim = 512
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
  const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale))
  const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, w, h)
  const imageData = ctx.getImageData(0, 0, w, h)
  const d = imageData.data

  const corners = [
    0,
    (w - 1) * 4,
    (h - 1) * w * 4,
    ((h - 1) * w + (w - 1)) * 4
  ]
  const transparentCorners = corners.filter((idx) => d[idx + 3] < 40).length
  const alreadyTransparent = transparentCorners >= 3

  let bgR = 255
  let bgG = 255
  let bgB = 255
  let cnt = 0
  let sumR = 0
  let sumG = 0
  let sumB = 0
  for (const idx of corners) {
    if (d[idx + 3] >= 40) {
      sumR += d[idx]
      sumG += d[idx + 1]
      sumB += d[idx + 2]
      cnt += 1
    }
  }
  if (cnt > 0) {
    bgR = Math.round(sumR / cnt)
    bgG = Math.round(sumG / cnt)
    bgB = Math.round(sumB / cnt)
  }

  const removed = new Uint8Array(w * h)
  const tolSq = tolerance * tolerance * 3 * 0.42
  const softTolSq = (tolerance + 26) * (tolerance + 26) * 3 * 0.42

  const floodFillColor = (
    targetColor: [number, number, number],
    seedPoints: Array<[number, number]>
  ) => {
    const [tr, tg, tb] = targetColor
    const visited = new Uint8Array(w * h)
    const queue = new Int32Array(w * h)
    let head = 0
    let tail = 0

    const matches = (p: number) => {
      const i = p * 4
      if (d[i + 3] < 20 || removed[p]) return true
      const dr = d[i] - tr
      const dg = d[i + 1] - tg
      const db = d[i + 2] - tb
      return dr * dr + dg * dg + db * db <= tolSq
    }

    const push = (x: number, y: number) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return
      const p = y * w + x
      if (visited[p]) return
      visited[p] = 1
      if (matches(p)) {
        removed[p] = 1
        queue[tail++] = p
      }
    }

    for (const [sx, sy] of seedPoints) {
      push(sx, sy)
    }

    while (head < tail) {
      const p = queue[head++]
      const x = p % w
      const y = (p - x) / w
      if (x > 0) push(x - 1, y)
      if (x < w - 1) push(x + 1, y)
      if (y > 0) push(x, y - 1)
      if (y < h - 1) push(x, y + 1)
    }
  }

  // 1. Auto edge flood-fill when image isn't already transparent
  if (includeAutoEdge && !alreadyTransparent) {
    const edgeSeeds: Array<[number, number]> = []
    for (let x = 0; x < w; x++) {
      edgeSeeds.push([x, 0], [x, h - 1])
    }
    for (let y = 0; y < h; y++) {
      edgeSeeds.push([0, y], [w - 1, y])
    }
    floodFillColor([bgR, bgG, bgB], edgeSeeds)
  }

  // 2. Stack each user-clicked eyedropper seed (e.g. green grass under feet, inner holes)
  for (const seed of extraSeeds) {
    const sx = Math.max(0, Math.min(w - 1, Math.round(seed.rx * w)))
    const sy = Math.max(0, Math.min(h - 1, Math.round(seed.ry * h)))
    floodFillColor(seed.color, [[sx, sy]])
  }

  if ((includeAutoEdge && !alreadyTransparent) || extraSeeds.length > 0) {
    const allColors: Array<[number, number, number]> = []
    if (includeAutoEdge && !alreadyTransparent) allColors.push([bgR, bgG, bgB])
    for (const s of extraSeeds) allColors.push(s.color)

    for (let p = 0; p < w * h; p++) {
      if (removed[p]) {
        d[p * 4 + 3] = 0
        continue
      }
      const x = p % w
      const y = (p - x) / w
      const nearRemoved =
        (x > 0 && removed[p - 1]) ||
        (x < w - 1 && removed[p + 1]) ||
        (y > 0 && removed[p - w]) ||
        (y < h - 1 && removed[p + w])
      if (nearRemoved) {
        const i = p * 4
        let minDistSq = Infinity
        for (const [tr, tg, tb] of allColors) {
          const dr = d[i] - tr
          const dg = d[i + 1] - tg
          const db = d[i + 2] - tb
          const distSq = dr * dr + dg * dg + db * db
          if (distSq < minDistSq) minDistSq = distSq
        }
        if (minDistSq < softTolSq) {
          const factor = Math.max(
            0.15,
            Math.min(1, (minDistSq - tolSq) / Math.max(1, softTolSq - tolSq))
          )
          d[i + 3] = Math.round(d[i + 3] * factor)
        }
      }
    }
    ctx.putImageData(imageData, 0, 0)
  }

  // Auto-trim excess transparent margin
  let minX = w
  let minY = h
  let maxX = 0
  let maxY = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 20) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }

  let outCanvas = canvas
  if (maxX > minX && maxY > minY) {
    const pad = 6
    const cw = Math.min(w, maxX - minX + 1 + pad * 2)
    const ch = Math.min(h, maxY - minY + 1 + pad * 2)
    const sx = Math.max(0, minX - pad)
    const sy = Math.max(0, minY - pad)
    const trim = document.createElement('canvas')
    trim.width = cw
    trim.height = ch
    trim.getContext('2d')!.drawImage(canvas, sx, sy, cw, ch, 0, 0, cw, ch)
    outCanvas = trim
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('导出 PNG 失败'))), 'image/png')
  })
  const pngBytes = new Uint8Array(await blob.arrayBuffer())
  const previewUrl = URL.createObjectURL(blob)
  return { pngBytes, previewUrl, detectedColor: [bgR, bgG, bgB], alreadyTransparent }
}

export function SkinDiyModal({
  open,
  editingSkin,
  personas = [],
  onClose,
  onSaved
}: {
  open: boolean
  editingSkin?: PetSkin | null
  personas?: PromptItem[]
  onClose: () => void
  onSaved: (skin: PetSkin, isEdit: boolean) => void
}) {
  const [name, setName] = useState('')
  const [motionPreset, setMotionPreset] = useState<PetMotionPreset>('bouncy')
  const [personaId, setPersonaId] = useState<string>('')
  const [slots, setSlots] = useState<Partial<Record<PetState, SlotDraft>>>({})
  const [customActions, setCustomActions] = useState<CustomActionDraft[]>([])
  const [newActionName, setNewActionName] = useState('')
  const [previewCustomActionId, setPreviewCustomActionId] = useState<string | null>(null)
  const [clearedStates, setClearedStates] = useState<Set<PetState>>(new Set())
  const [activeState, setActiveState] = useState<PetState>('idle')
  const [showAdvancedSlots, setShowAdvancedSlots] = useState(true)
  const [showManualCutout, setShowManualCutout] = useState(false)
  const [eyedropperActive, setEyedropperActive] = useState(false)
  const [processingCutout, setProcessingCutout] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const customActionFileRef = useRef<HTMLInputElement | null>(null)
  const replacingCustomActionIdRef = useRef<string | null>(null)
  const pickingStateRef = useRef<PetState>('idle')
  const slotsRef = useRef(slots)
  slotsRef.current = slots
  const customActionsRef = useRef(customActions)
  customActionsRef.current = customActions

  const revokeAll = (
    map: Partial<Record<PetState, SlotDraft>>,
    actions: CustomActionDraft[] = []
  ) => {
    for (const s of Object.values(map)) {
      if (s?.isObjectUrl && s.rawUrl) URL.revokeObjectURL(s.rawUrl)
      if (s?.cutoutObjectUrl) URL.revokeObjectURL(s.cutoutObjectUrl)
    }
    for (const a of actions) {
      if (a.isObjectUrl && a.rawUrl) URL.revokeObjectURL(a.rawUrl)
      if (a.cutoutObjectUrl) URL.revokeObjectURL(a.cutoutObjectUrl)
    }
  }

  // Hydrate form whenever modal opens for create vs edit
  useEffect(() => {
    if (!open) return
    revokeAll(slotsRef.current, customActionsRef.current)
    setError(null)
    setEyedropperActive(false)
    setShowManualCutout(false)
    setClearedStates(new Set())
    setActiveState('idle')
    setPreviewCustomActionId(null)
    setNewActionName('')

    if (editingSkin) {
      setName(editingSkin.name)
      setMotionPreset(editingSkin.motion_preset ?? 'bouncy')
      setPersonaId(editingSkin.persona_id ?? '')
      const nextSlots: Partial<Record<PetState, SlotDraft>> = {}
      const idleSrc = editingSkin.states.idle?.src

      const loadStates: PetState[] = ['idle', 'happy', 'thinking', 'speaking', 'reminding', 'sleeping']
      for (const st of loadStates) {
        const asset = editingSkin.states[st]
        if (!asset?.src) continue
        if (st !== 'idle' && asset.src === idleSrc) continue
        const cleanFileName = decodeURIComponent(asset.src.split('/').pop() || `${st}.png`)
        const extMatch = cleanFileName.match(/(\.[a-z0-9]+)$/i)
        const ext = extMatch ? extMatch[1].toLowerCase() : '.png'
        const isVideo = asset.type === 'video'
        nextSlots[st] = {
          fileName: cleanFileName,
          rawUrl: asset.src,
          isObjectUrl: false,
          cutoutObjectUrl: null,
          cutoutBytes: null,
          ext,
          type: isVideo ? 'video' : 'image',
          isAnimatedGif: ext === '.gif',
          removeBg: isVideo ? Boolean(asset.chromaKey) : false,
          tolerance: asset.chromaTolerance ?? 48,
          bgColor: asset.chromaColor,
          extraSeeds: [],
          modified: false
        }
      }
      setSlots(nextSlots)
      setCustomActions(
        (editingSkin.custom_actions ?? []).map((a) => {
          const cleanFileName = decodeURIComponent(a.src.split('/').pop() || `${a.id}.webm`)
          const extMatch = cleanFileName.match(/(\.[a-z0-9]+)$/i)
          const ext = extMatch ? extMatch[1].toLowerCase() : a.type === 'video' ? '.webm' : '.png'
          return {
            id: a.id,
            name: a.name,
            fileName: cleanFileName,
            rawUrl: a.src,
            isObjectUrl: false,
            cutoutObjectUrl: null,
            cutoutBytes: null,
            ext,
            type: a.type,
            isAnimatedGif: ext === '.gif',
            chromaKey: Boolean(a.chromaKey),
            chromaTolerance: a.chromaTolerance ?? 55,
            extraSeeds: [],
            isExisting: true
          }
        })
      )
      setShowAdvancedSlots(true)
    } else {
      setName('')
      setMotionPreset('bouncy')
      setPersonaId('')
      setSlots({})
      setCustomActions([])
      setShowAdvancedSlots(true)
    }
  }, [open, editingSkin])

  useEffect(() => {
    return () => revokeAll(slotsRef.current, customActionsRef.current)
  }, [])

  const applyCutoutForSlot = async (
    targetState: PetState,
    rawUrl: string,
    tolerance: number,
    extraSeeds: PickedSeed[],
    includeAutoEdge: boolean
  ) => {
    setProcessingCutout(true)
    try {
      const res = await runStaticImageCutout(rawUrl, tolerance, extraSeeds, includeAutoEdge)
      setSlots((prev) => {
        const cur = prev[targetState]
        if (!cur || cur.rawUrl !== rawUrl) {
          URL.revokeObjectURL(res.previewUrl)
          return prev
        }
        if (cur.cutoutObjectUrl) URL.revokeObjectURL(cur.cutoutObjectUrl)
        const shouldEnable = extraSeeds.length > 0 || (includeAutoEdge && !res.alreadyTransparent)
        return {
          ...prev,
          [targetState]: {
            ...cur,
            cutoutObjectUrl: res.previewUrl,
            cutoutBytes: res.pngBytes,
            bgColor: res.detectedColor,
            extraSeeds,
            removeBg: shouldEnable,
            modified: true
          }
        }
      })
    } catch {
      // Keep original if cutout fails
    } finally {
      setProcessingCutout(false)
    }
  }

  const applyCutoutForCustomAction = async (
    actionId: string,
    rawUrl: string,
    tolerance: number,
    extraSeeds: PickedSeed[],
    includeAutoEdge: boolean
  ) => {
    setProcessingCutout(true)
    try {
      const res = await runStaticImageCutout(rawUrl, tolerance, extraSeeds, includeAutoEdge)
      setCustomActions((prev) =>
        prev.map((a) => {
          if (a.id !== actionId || a.rawUrl !== rawUrl) {
            if (a.id === actionId) URL.revokeObjectURL(res.previewUrl)
            return a
          }
          if (a.cutoutObjectUrl) URL.revokeObjectURL(a.cutoutObjectUrl)
          const shouldEnable = extraSeeds.length > 0 || (includeAutoEdge && !res.alreadyTransparent)
          return {
            ...a,
            cutoutObjectUrl: res.previewUrl,
            cutoutBytes: res.pngBytes,
            extraSeeds,
            chromaKey: shouldEnable
          }
        })
      )
    } catch {
      // Keep original if cutout fails
    } finally {
      setProcessingCutout(false)
    }
  }

  const previewSkin = useMemo<PetSkin | null>(() => {
    if (!slots.idle) return null
    const states: PetSkin['states'] = {}
    for (const [st, draft] of Object.entries(slots) as Array<[PetState, SlotDraft]>) {
      if (!draft) continue
      const useCutoutImg = draft.type === 'image' && draft.removeBg && draft.cutoutObjectUrl
      states[st] = {
        type: draft.type,
        src: useCutoutImg ? draft.cutoutObjectUrl! : draft.rawUrl,
        chromaKey: draft.type === 'video' ? draft.removeBg : undefined,
        chromaTolerance: draft.type === 'video' ? draft.tolerance : undefined,
        chromaColor: draft.type === 'video' ? draft.bgColor : undefined
      }
    }
    return {
      id: 'diy-preview',
      name: name || '预览角色',
      description: '',
      author: 'DIY',
      is_builtin: false,
      motion_preset: motionPreset,
      default_scale: 1,
      states
    }
  }, [slots, name, motionPreset])

  if (!open) return null

  const activeSlotKey: PetState = slots[activeState] ? activeState : 'idle'
  const activeDraft = slots[activeSlotKey]
  const activeCustomAction = previewCustomActionId
    ? customActions.find((a) => a.id === previewCustomActionId) ?? null
    : null

  const loadFileIntoSlot = (file: File, targetState: PetState) => {
    const extMatch = file.name.match(/(\.[a-z0-9]+)$/i)
    const ext = extMatch ? extMatch[1].toLowerCase() : '.png'
    const isVideo = file.type.startsWith('video/') || ['.mp4', '.webm', '.mov'].includes(ext)
    const isAnimatedGif = ext === '.gif'
    const rawUrl = URL.createObjectURL(file)
    const defaultTol = 48

    setClearedStates((prev) => {
      const next = new Set(prev)
      next.delete(targetState)
      return next
    })
    setSlots((prev) => {
      const old = prev[targetState]
      if (old?.isObjectUrl && old.rawUrl) URL.revokeObjectURL(old.rawUrl)
      if (old?.cutoutObjectUrl) URL.revokeObjectURL(old.cutoutObjectUrl)
      return {
        ...prev,
        [targetState]: {
          file,
          fileName: file.name,
          rawUrl,
          isObjectUrl: true,
          cutoutObjectUrl: null,
          cutoutBytes: null,
          ext,
          type: isVideo ? 'video' : 'image',
          isAnimatedGif,
          removeBg: isVideo ? ext !== '.webm' : !isAnimatedGif,
          tolerance: defaultTol,
          extraSeeds: [],
          modified: true
        }
      }
    })
    setActiveState(targetState)
    setError(null)
    if (!name.trim()) {
      setName(file.name.replace(/\.[^.]+$/, '').slice(0, 16))
    }

    if (!isVideo && !isAnimatedGif) {
      void applyCutoutForSlot(targetState, rawUrl, defaultTol, [], true)
    }
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return
    if (files.length === 1) {
      loadFileIntoSlot(files[0], pickingStateRef.current)
    } else {
      for (const f of files) {
        loadFileIntoSlot(f, inferStateFromFilename(f.name))
      }
      setShowAdvancedSlots(true)
    }
  }

  const handleDropFiles = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files ?? []).filter((f) =>
      /\.(webp|gif|apng|png|jpe?g|webm|mp4|mov)$/i.test(f.name)
    )
    if (files.length === 0) return
    if (files.length === 1) {
      loadFileIntoSlot(files[0], activeState)
    } else {
      for (const f of files) {
        loadFileIntoSlot(f, inferStateFromFilename(f.name))
      }
      setShowAdvancedSlots(true)
    }
  }

  const handlePreviewClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (!eyedropperActive) return
    const isCustom = Boolean(activeCustomAction)
    const targetType = isCustom ? activeCustomAction!.type : activeDraft?.type
    const isGif = isCustom ? activeCustomAction!.isAnimatedGif : activeDraft?.isAnimatedGif
    if (targetType !== 'image' || isGif) return

    const rect = e.currentTarget.getBoundingClientRect()
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    const sourceUrl = isCustom
      ? activeCustomAction!.chromaKey && activeCustomAction!.cutoutObjectUrl
        ? activeCustomAction!.cutoutObjectUrl
        : activeCustomAction!.rawUrl
      : activeDraft!.removeBg && activeDraft!.cutoutObjectUrl
        ? activeDraft!.cutoutObjectUrl
        : activeDraft!.rawUrl
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.crossOrigin = 'anonymous'
        el.onload = () => resolve(el)
        el.onerror = reject
        el.src = sourceUrl
      })
      const c = document.createElement('canvas')
      c.width = img.naturalWidth || 1
      c.height = img.naturalHeight || 1
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const px = Math.max(0, Math.min(c.width - 1, Math.round(relX * c.width)))
      const py = Math.max(0, Math.min(c.height - 1, Math.round(relY * c.height)))
      const pixel = ctx.getImageData(px, py, 1, 1).data
      if (pixel[3] < 20) {
        setEyedropperActive(false)
        return
      }
      const nextSeed: PickedSeed = {
        rx: relX,
        ry: relY,
        color: [pixel[0], pixel[1], pixel[2]]
      }
      setEyedropperActive(false)
      if (isCustom && activeCustomAction) {
        const nextSeeds = [...activeCustomAction.extraSeeds, nextSeed]
        await applyCutoutForCustomAction(
          activeCustomAction.id,
          activeCustomAction.rawUrl,
          activeCustomAction.chromaTolerance,
          nextSeeds,
          true
        )
      } else if (activeDraft) {
        const nextSeeds = [...activeDraft.extraSeeds, nextSeed]
        await applyCutoutForSlot(activeSlotKey, activeDraft.rawUrl, activeDraft.tolerance, nextSeeds, true)
      }
    } catch {
      setEyedropperActive(false)
    }
  }

  const handleSave = async () => {
    if (!slots.idle) {
      setError('请先上传桌宠图片或视频')
      return
    }
    setSaving(true)
    setError(null)
    try {
      if (editingSkin) {
        const patchStates: Parameters<typeof window.deskPet.skins.updateDiySkin>[0]['states'] = {}
        for (const st of clearedStates) {
          if (st !== 'idle') patchStates[st] = { clear: true }
        }
        for (const [st, draft] of Object.entries(slots) as Array<[PetState, SlotDraft]>) {
          if (!draft) continue
          if (draft.type === 'image' && draft.removeBg && draft.cutoutBytes) {
            patchStates[st] = {
              ext: '.png',
              data: draft.cutoutBytes,
              type: 'image'
            }
          } else if (draft.file) {
            const buf = await draft.file.arrayBuffer()
            patchStates[st] = {
              ext: draft.ext,
              data: new Uint8Array(buf),
              type: draft.type,
              chromaKey: draft.type === 'video' ? draft.removeBg : undefined,
              chromaTolerance: draft.type === 'video' ? draft.tolerance : undefined,
              chromaColor: draft.type === 'video' ? draft.bgColor : undefined
            }
          } else {
            patchStates[st] = {
              keepExisting: true,
              chromaKey: draft.type === 'video' ? draft.removeBg : undefined,
              chromaTolerance: draft.type === 'video' ? draft.tolerance : undefined,
              chromaColor: draft.type === 'video' ? draft.bgColor : undefined
            }
          }
        }
        const customPayload: NonNullable<
          Parameters<typeof window.deskPet.skins.updateDiySkin>[0]['custom_actions']
        > = []
        for (const a of customActions) {
          if (a.type === 'image' && a.chromaKey && a.cutoutBytes) {
            customPayload.push({
              id: a.id,
              name: a.name.trim() || '小动作',
              ext: '.png',
              data: a.cutoutBytes,
              type: 'image'
            })
          } else if (a.isExisting && !a.file) {
            customPayload.push({
              id: a.id,
              name: a.name.trim() || '小动作',
              keepExisting: true,
              chromaKey: a.type === 'video' ? a.chromaKey : undefined,
              chromaTolerance: a.type === 'video' ? a.chromaTolerance : undefined
            })
          } else if (a.file) {
            const buf = await a.file.arrayBuffer()
            customPayload.push({
              id: a.id,
              name: a.name.trim() || '小动作',
              ext: a.ext,
              data: new Uint8Array(buf),
              type: a.type,
              chromaKey: a.type === 'video' ? a.chromaKey : undefined,
              chromaTolerance: a.type === 'video' ? a.chromaTolerance : undefined
            })
          }
        }
        const updated = await window.deskPet.skins.updateDiySkin({
          skinId: editingSkin.id,
          name: name.trim() || editingSkin.name,
          motion_preset: motionPreset,
          persona_id: personaId,
          states: patchStates,
          custom_actions: customPayload
        })
        onSaved(updated, true)
        onClose()
      } else {
        const payloadStates: Parameters<typeof window.deskPet.skins.createDiySkin>[0]['states'] = {}
        for (const [st, draft] of Object.entries(slots) as Array<[PetState, SlotDraft]>) {
          if (!draft) continue
          if (draft.type === 'image' && draft.removeBg && draft.cutoutBytes) {
            payloadStates[st] = {
              ext: '.png',
              data: draft.cutoutBytes,
              type: 'image'
            }
          } else if (draft.file) {
            const buf = await draft.file.arrayBuffer()
            payloadStates[st] = {
              ext: draft.ext,
              data: new Uint8Array(buf),
              type: draft.type,
              chromaKey: draft.type === 'video' ? draft.removeBg : undefined,
              chromaTolerance: draft.type === 'video' ? draft.tolerance : undefined,
              chromaColor: draft.type === 'video' ? draft.bgColor : undefined
            }
          }
        }
        const customPayload: NonNullable<
          Parameters<typeof window.deskPet.skins.createDiySkin>[0]['custom_actions']
        > = []
        for (const a of customActions) {
          if (a.type === 'image' && a.chromaKey && a.cutoutBytes) {
            customPayload.push({
              id: a.id,
              name: a.name.trim() || '小动作',
              ext: '.png',
              data: a.cutoutBytes,
              type: 'image'
            })
          } else if (a.file) {
            const buf = await a.file.arrayBuffer()
            customPayload.push({
              id: a.id,
              name: a.name.trim() || '小动作',
              ext: a.ext,
              data: new Uint8Array(buf),
              type: a.type,
              chromaKey: a.type === 'video' ? a.chromaKey : undefined,
              chromaTolerance: a.type === 'video' ? a.chromaTolerance : undefined
            })
          }
        }
        const created = await window.deskPet.skins.createDiySkin({
          name: name.trim() || '我的 DIY 桌宠',
          motion_preset: motionPreset,
          persona_id: personaId,
          states: payloadStates,
          custom_actions: customPayload
        })
        onSaved(created, false)
        onClose()
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
          : '保存失败'
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5 z-50"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] rounded-2xl border overflow-hidden flex flex-col"
        style={{
          background: 'var(--bg-surface)',
          borderColor: 'var(--border-hairline)',
          boxShadow: 'var(--shadow-lg)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/webp,image/gif,image/png,image/jpeg,video/webm,video/mp4,video/quicktime"
          onChange={handleFileChange}
          className="hidden"
        />
        <input
          ref={customActionFileRef}
          type="file"
          accept="image/webp,image/gif,image/png,image/jpeg,video/webm,video/mp4,video/quicktime"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            const replaceId = replacingCustomActionIdRef.current
            replacingCustomActionIdRef.current = null
            if (!file) return
            const extMatch = file.name.match(/(\.[a-z0-9]+)$/i)
            const ext = extMatch ? extMatch[1].toLowerCase() : '.webp'
            const isVideo = file.type.startsWith('video/') || ['.mp4', '.webm', '.mov'].includes(ext)
            const isAnimatedGif = ext === '.gif'
            const rawUrl = URL.createObjectURL(file)
            const defaultTol = 48

            if (replaceId) {
              setCustomActions((prev) =>
                prev.map((a) => {
                  if (a.id !== replaceId) return a
                  if (a.isObjectUrl && a.rawUrl) URL.revokeObjectURL(a.rawUrl)
                  if (a.cutoutObjectUrl) URL.revokeObjectURL(a.cutoutObjectUrl)
                  return {
                    ...a,
                    file,
                    fileName: file.name,
                    rawUrl,
                    isObjectUrl: true,
                    cutoutObjectUrl: null,
                    cutoutBytes: null,
                    ext,
                    type: isVideo ? 'video' : 'image',
                    isAnimatedGif,
                    chromaKey: isVideo ? ext !== '.webm' : !isAnimatedGif,
                    chromaTolerance: defaultTol,
                    extraSeeds: []
                  }
                })
              )
              setPreviewCustomActionId(replaceId)
              if (!isVideo && !isAnimatedGif) {
                void applyCutoutForCustomAction(replaceId, rawUrl, defaultTol, [], true)
              }
            } else {
              const id = `act-${Date.now().toString(36)}`
              const label = newActionName.trim() || file.name.replace(/\.[^.]+$/, '').slice(0, 12)
              setCustomActions((prev) => [
                ...prev,
                {
                  id,
                  name: label,
                  file,
                  fileName: file.name,
                  rawUrl,
                  isObjectUrl: true,
                  cutoutObjectUrl: null,
                  cutoutBytes: null,
                  ext,
                  type: isVideo ? 'video' : 'image',
                  isAnimatedGif,
                  chromaKey: isVideo ? ext !== '.webm' : !isAnimatedGif,
                  chromaTolerance: defaultTol,
                  extraSeeds: [],
                  isExisting: false
                }
              ])
              setNewActionName('')
              setPreviewCustomActionId(id)
              if (!isVideo && !isAnimatedGif) {
                void applyCutoutForCustomAction(id, rawUrl, defaultTol, [], true)
              }
            }
          }}
          className="hidden"
        />

        {/* Header */}
        <div
          className="px-5 py-4 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="flex items-center gap-2">
            <Sparkles size={17} style={{ color: 'var(--accent)' }} />
            <h3 className="text-[15px] font-semibold tracking-tight">
              {editingSkin ? `编辑皮肤 · ${editingSkin.name}` : 'DIY 桌宠工坊'}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 grid grid-cols-12 gap-5 overflow-y-auto scroll-stable">
          {/* Left: Live Cutout & Motion Preview */}
          <div className="col-span-5 flex flex-col gap-3">
            <div
              onClick={(e) => void handlePreviewClick(e)}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDropFiles}
              className={`rounded-2xl border aspect-square flex items-center justify-center relative overflow-hidden ${
                eyedropperActive
                  ? 'cursor-crosshair ring-2 ring-[var(--accent)]'
                  : dragOver
                    ? 'ring-2 ring-[var(--accent)]'
                    : ''
              }`}
              style={{
                borderColor: 'var(--border-hairline)',
                backgroundImage:
                  'linear-gradient(45deg, rgba(128,128,128,0.12) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.12) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.12) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.12) 75%)',
                backgroundSize: '18px 18px',
                backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0'
              }}
            >
              {previewSkin ? (
                <PetAvatar
                  skin={previewSkin}
                  state={activeState}
                  size={156}
                  overrideAsset={
                    activeCustomAction
                      ? {
                          type: activeCustomAction.type,
                          src:
                            activeCustomAction.type === 'image' &&
                            activeCustomAction.chromaKey &&
                            activeCustomAction.cutoutObjectUrl
                              ? activeCustomAction.cutoutObjectUrl
                              : activeCustomAction.rawUrl,
                          chromaKey: activeCustomAction.type === 'video' ? activeCustomAction.chromaKey : undefined,
                          chromaTolerance:
                            activeCustomAction.type === 'video' ? activeCustomAction.chromaTolerance : undefined
                        }
                      : null
                  }
                />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    pickingStateRef.current = 'idle'
                    fileInputRef.current?.click()
                  }}
                  className="flex flex-col items-center gap-2 text-xs px-4 py-6 rounded-xl hover:bg-black/5 text-center"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Upload size={22} style={{ color: 'var(--accent)' }} />
                  <span>点击或拖入图片 / 动图 / 视频</span>
                </button>
              )}
              {processingCutout && (
                <div className="absolute bottom-2 px-2.5 py-1 rounded-full text-[11px] bg-black/65 text-white">
                  抠图处理中...
                </div>
              )}
              {eyedropperActive && (
                <div className="absolute top-2 px-2.5 py-1 rounded-full text-[11px] bg-[var(--accent)] text-white">
                  点击图中多余背景区域即可抠除
                </div>
              )}
            </div>

            {/* Live state test pills */}
            {previewSkin && (
              <div className="flex flex-wrap gap-1 justify-center">
                {PREVIEW_STATES.map((s) => (
                  <button
                    key={s.state}
                    type="button"
                    onClick={() => {
                      setPreviewCustomActionId(null)
                      setActiveState(s.state)
                    }}
                    className="btn-press px-2.5 py-1 rounded-lg text-[11px] font-medium"
                    style={{
                      background:
                        !previewCustomActionId && activeState === s.state
                          ? 'var(--accent)'
                          : 'var(--bg-subtle)',
                      color:
                        !previewCustomActionId && activeState === s.state
                          ? '#FFF'
                          : 'var(--text-secondary)'
                    }}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}

            {/* Background Cutout Controls (auto-hidden for already-transparent WebM/PNG unless toggled) */}
            {(() => {
              const target = activeCustomAction
                ? {
                    isCustom: true as const,
                    type: activeCustomAction.type,
                    ext: activeCustomAction.ext,
                    isAnimatedGif: activeCustomAction.isAnimatedGif,
                    removeBg: activeCustomAction.chromaKey,
                    tolerance: activeCustomAction.chromaTolerance,
                    extraSeeds: activeCustomAction.extraSeeds,
                    cutoutObjectUrl: activeCustomAction.cutoutObjectUrl,
                    rawUrl: activeCustomAction.rawUrl
                  }
                : activeDraft
                  ? {
                      isCustom: false as const,
                      type: activeDraft.type,
                      ext: activeDraft.ext,
                      isAnimatedGif: activeDraft.isAnimatedGif,
                      removeBg: activeDraft.removeBg,
                      tolerance: activeDraft.tolerance,
                      extraSeeds: activeDraft.extraSeeds,
                      cutoutObjectUrl: activeDraft.cutoutObjectUrl,
                      rawUrl: activeDraft.rawUrl
                    }
                  : null

              if (!target || target.isAnimatedGif) return null
              const needsCutoutPanel =
                showManualCutout ||
                target.removeBg ||
                target.extraSeeds.length > 0 ||
                (target.type === 'video' && target.ext !== '.webm')

              if (!needsCutoutPanel) {
                return (
                  <button
                    type="button"
                    onClick={() => setShowManualCutout(true)}
                    className="btn-press w-full py-1.5 rounded-xl border text-[11px] transition-colors hover:bg-[var(--bg-subtle)]"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-tertiary)'
                    }}
                  >
                    素材有纯色背景？点击展开抠图去背
                  </button>
                )
              }

              return (
                <div
                  className="rounded-xl border p-3 space-y-2.5 text-xs"
                  style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                >
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="font-medium">自动抠图去背</span>
                    <input
                      type="checkbox"
                      checked={target.removeBg}
                      onChange={(e) => {
                        const next = e.target.checked
                        if (target.isCustom && activeCustomAction) {
                          setCustomActions((prev) =>
                            prev.map((a) => (a.id === activeCustomAction.id ? { ...a, chromaKey: next } : a))
                          )
                          if (next && target.type === 'image' && !target.cutoutObjectUrl) {
                            void applyCutoutForCustomAction(
                              activeCustomAction.id,
                              target.rawUrl,
                              target.tolerance,
                              target.extraSeeds,
                              true
                            )
                          }
                        } else {
                          setSlots((prev) => {
                            const cur = prev[activeSlotKey]
                            if (!cur) return prev
                            return { ...prev, [activeSlotKey]: { ...cur, removeBg: next, modified: true } }
                          })
                          if (next && target.type === 'image' && !target.cutoutObjectUrl) {
                            void applyCutoutForSlot(
                              activeSlotKey,
                              target.rawUrl,
                              target.tolerance,
                              target.extraSeeds,
                              true
                            )
                          }
                        }
                      }}
                      className="w-4 h-4 accent-[var(--accent)]"
                    />
                  </label>

                  {target.removeBg && (
                    <>
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          <span>抠图容差</span>
                          <span className="tabular-nums">{target.tolerance}</span>
                        </div>
                        <input
                          type="range"
                          min={15}
                          max={120}
                          value={target.tolerance}
                          onChange={(e) => {
                            const val = Number(e.target.value)
                            if (target.isCustom && activeCustomAction) {
                              setCustomActions((prev) =>
                                prev.map((a) =>
                                  a.id === activeCustomAction.id ? { ...a, chromaTolerance: val } : a
                                )
                              )
                            } else {
                              setSlots((prev) => {
                                const cur = prev[activeSlotKey]
                                if (!cur) return prev
                                return { ...prev, [activeSlotKey]: { ...cur, tolerance: val, modified: true } }
                              })
                            }
                          }}
                          onMouseUp={() => {
                            if (target.type === 'image' && target.removeBg) {
                              if (target.isCustom && activeCustomAction) {
                                void applyCutoutForCustomAction(
                                  activeCustomAction.id,
                                  target.rawUrl,
                                  target.tolerance,
                                  target.extraSeeds,
                                  true
                                )
                              } else {
                                void applyCutoutForSlot(
                                  activeSlotKey,
                                  target.rawUrl,
                                  target.tolerance,
                                  target.extraSeeds,
                                  true
                                )
                              }
                            }
                          }}
                          className="w-full accent-[var(--accent)]"
                        />
                      </div>

                      {target.type === 'image' && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEyedropperActive((v) => !v)}
                            className="btn-press flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px]"
                            style={{
                              borderColor: eyedropperActive ? 'var(--accent)' : 'var(--border-strong)',
                              color: eyedropperActive ? 'var(--accent)' : 'var(--text-secondary)'
                            }}
                          >
                            <Pipette size={12} />
                            {eyedropperActive ? '取消吸色' : '点图继续抠除背景'}
                          </button>
                          {target.extraSeeds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextSeeds = target.extraSeeds.slice(0, -1)
                                if (target.isCustom && activeCustomAction) {
                                  void applyCutoutForCustomAction(
                                    activeCustomAction.id,
                                    target.rawUrl,
                                    target.tolerance,
                                    nextSeeds,
                                    true
                                  )
                                } else {
                                  void applyCutoutForSlot(
                                    activeSlotKey,
                                    target.rawUrl,
                                    target.tolerance,
                                    nextSeeds,
                                    true
                                  )
                                }
                              }}
                              className="btn-press p-1.5 rounded-lg border"
                              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
                              title="撤销上一次吸色"
                            >
                              <Undo2 size={12} />
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )
            })()}
          </div>

          {/* Right: Name + Main Upload + Motion Preset + Optional Per-State Override */}
          <div className="col-span-7 flex flex-col gap-3.5">
            <div
              className="rounded-2xl border p-4 space-y-3"
              style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
            >
              <div className="text-[13.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                1. 角色名称与主形象
              </div>
              <div className="flex gap-2">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="给这套桌宠起个名字"
                  className="flex-1 px-3 py-2 rounded-xl border text-xs outline-none focus:border-[var(--accent)]"
                  style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
                />
                <button
                  type="button"
                  onClick={() => {
                    pickingStateRef.current = 'idle'
                    fileInputRef.current?.click()
                  }}
                  className="btn-press shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  <Upload size={13} /> {slots.idle ? '更换形象' : '上传图片/视频'}
                </button>
              </div>
              {personas.length > 0 && (
                <div className="flex items-center gap-2.5 pt-0.5">
                  <span className="text-xs font-medium shrink-0" style={{ color: 'var(--text-secondary)' }}>
                    关联人设
                  </span>
                  <AppleSelect
                    size="sm"
                    value={personaId}
                    onChange={setPersonaId}
                    options={[
                      { value: '', label: '跟随全局人设' },
                      ...personas.map((p) => ({ value: p.id, label: p.name }))
                    ]}
                    className="flex-1"
                  />
                </div>
              )}
            </div>

            <div
              className="rounded-2xl border p-4 space-y-2.5"
              style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
            >
              <div className="text-[13.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                2. 选择动作气质
              </div>
              <div className="grid grid-cols-2 gap-2">
                {MOTION_PRESETS.map((p) => {
                  const selected = motionPreset === p.id
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setMotionPreset(p.id)}
                      className={`btn-press text-left rounded-xl border px-3 py-2 transition-colors ${
                        selected ? '' : 'hover:border-[var(--border-strong)]'
                      }`}
                      style={{
                        borderColor: selected ? 'var(--accent)' : 'var(--border-hairline)',
                        background: selected ? 'var(--accent-soft)' : 'var(--bg-surface)'
                      }}
                    >
                      <div className="text-xs font-semibold">{p.label}</div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                        {p.desc}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Optional Advanced Per-State Assets */}
            <div
              className="rounded-2xl border p-4 space-y-2.5"
              style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
            >
              <button
                type="button"
                onClick={() => setShowAdvancedSlots((v) => !v)}
                className="w-full flex items-center justify-between text-[13.5px] font-semibold"
                style={{ color: 'var(--text-primary)' }}
              >
                <span>3. 按动作状态替换素材</span>
                {showAdvancedSlots ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>

              {showAdvancedSlots && (
                <div className="space-y-1.5 pt-0.5">
                  {EXTRA_SLOTS.map((slot) => {
                    const draft = slots[slot.state]
                    const isSelected = !previewCustomActionId && activeState === slot.state
                    return (
                      <div
                        key={slot.state}
                        onClick={() => {
                          setPreviewCustomActionId(null)
                          setActiveState(slot.state)
                        }}
                        className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          isSelected ? '' : 'hover:border-[var(--border-strong)]'
                        }`}
                        style={{
                          borderColor: isSelected ? 'var(--accent)' : 'var(--border-hairline)',
                          background: 'var(--bg-surface)'
                        }}
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          {draft?.type === 'video' ? (
                            <Film size={13} style={{ color: 'var(--accent)' }} />
                          ) : (
                            <ImageIcon size={13} style={{ color: draft ? 'var(--accent)' : 'var(--text-tertiary)' }} />
                          )}
                          <div className="min-w-0">
                            <span className="text-xs font-medium">{slot.label}</span>
                            {draft && (
                              <span className="ml-2 text-[11px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                                {draft.fileName}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              pickingStateRef.current = slot.state
                              fileInputRef.current?.click()
                            }}
                            className="btn-press px-2.5 py-0.5 rounded-lg border text-[11px] hover:bg-[var(--bg-subtle)]"
                            style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-canvas)' }}
                          >
                            {draft ? '更换' : '上传'}
                          </button>
                          {draft && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                if (draft.isObjectUrl) URL.revokeObjectURL(draft.rawUrl)
                                if (draft.cutoutObjectUrl) URL.revokeObjectURL(draft.cutoutObjectUrl)
                                setClearedStates((prev) => new Set(prev).add(slot.state))
                                setSlots((prev) => {
                                  const next = { ...prev }
                                  delete next[slot.state]
                                  return next
                                })
                              }}
                              className="btn-press p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                              style={{ color: 'var(--danger)' }}
                              title="恢复复用待机形象"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Custom Random / Chat-Linked Actions Pool */}
            <div
              className="rounded-2xl border p-4 space-y-2.5"
              style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
            >
              <div className="text-[13.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                4. 自定义动作
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={newActionName}
                  onChange={(e) => setNewActionName(e.target.value)}
                  placeholder="输入新动作名称"
                  className="flex-1 px-3 py-1.5 rounded-xl border text-xs outline-none focus:border-[var(--accent)]"
                  style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
                />
                <button
                  type="button"
                  onClick={() => {
                    replacingCustomActionIdRef.current = null
                    customActionFileRef.current?.click()
                  }}
                  className="btn-press shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-medium hover:bg-[var(--bg-subtle)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--accent)', background: 'var(--bg-surface)' }}
                >
                  <Plus size={13} /> 上传动作
                </button>
              </div>
              {customActions.length > 0 && (
                <div className="space-y-1.5 pt-0.5">
                  {customActions.map((act) => {
                    const active = previewCustomActionId === act.id
                    return (
                      <div
                        key={act.id}
                        onClick={() => setPreviewCustomActionId(act.id)}
                        className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          active ? '' : 'hover:border-[var(--border-strong)]'
                        }`}
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--border-hairline)',
                          background: 'var(--bg-surface)'
                        }}
                      >
                        <div className="min-w-0 flex-1 flex items-center gap-2">
                          {act.type === 'video' ? (
                            <Film size={13} className="shrink-0" style={{ color: 'var(--accent)' }} />
                          ) : (
                            <ImageIcon size={13} className="shrink-0" style={{ color: 'var(--accent)' }} />
                          )}
                          <input
                            value={act.name}
                            onClick={(e) => {
                              e.stopPropagation()
                              setPreviewCustomActionId(act.id)
                            }}
                            onChange={(e) => {
                              const val = e.target.value
                              setCustomActions((prev) =>
                                prev.map((x) => (x.id === act.id ? { ...x, name: val } : x))
                              )
                            }}
                            placeholder="动作名称"
                            className="w-24 shrink-0 px-1.5 py-0.5 rounded-md border border-transparent hover:border-[var(--border-hairline)] focus:border-[var(--accent)] bg-transparent text-xs font-medium outline-none"
                          />
                          <span className="text-[11px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                            {act.fileName}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              replacingCustomActionIdRef.current = act.id
                              customActionFileRef.current?.click()
                            }}
                            className="btn-press px-2.5 py-0.5 rounded-lg border text-[11px] hover:bg-[var(--bg-subtle)]"
                            style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-canvas)' }}
                          >
                            更换
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              if (act.isObjectUrl) URL.revokeObjectURL(act.rawUrl)
                              if (act.cutoutObjectUrl) URL.revokeObjectURL(act.cutoutObjectUrl)
                              if (previewCustomActionId === act.id) setPreviewCustomActionId(null)
                              setCustomActions((prev) => prev.filter((x) => x.id !== act.id))
                            }}
                            className="btn-press p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                            style={{ color: 'var(--danger)' }}
                            title="删除此动作"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {error && (
              <div
                className="text-xs px-3 py-2 rounded-xl"
                style={{ background: 'rgba(255,59,48,0.1)', color: 'var(--danger)' }}
              >
                {error}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="px-5 py-3 border-t flex items-center justify-end gap-2 shrink-0"
          style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
        >
          <button
            onClick={onClose}
            className="btn-press px-4 py-1.5 rounded-xl border text-xs font-medium"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            取消
          </button>
          <button
            disabled={saving || processingCutout || !slots.idle}
            onClick={() => void handleSave()}
            className="btn-press px-4 py-1.5 rounded-xl text-xs font-medium text-white disabled:opacity-50"
            style={{ background: 'var(--accent)' }}
          >
            {saving ? '保存中...' : editingSkin ? '保存修改' : '保存并启用'}
          </button>
        </div>
      </div>
    </div>
  )
}
