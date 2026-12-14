import { useEffect, useRef, useState } from 'react'
import type { PetSkin, PetSkinStateAsset, PetState } from '@shared/types'

interface PetAvatarProps {
  skin: PetSkin | null
  state: PetState
  size?: number
  flipX?: boolean
  overrideAsset?: PetSkinStateAsset | null
}

function VideoPetPlayer({
  src,
  size,
  chromaKey,
  chromaTolerance = 55,
  chromaColor,
  offline
}: {
  src: string
  size: number
  chromaKey?: boolean
  chromaTolerance?: number
  chromaColor?: [number, number, number]
  offline?: boolean
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const tolRef = useRef(chromaTolerance)
  tolRef.current = chromaTolerance
  const colorRef = useRef(chromaColor)
  colorRef.current = chromaColor
  const chromaKeyRef = useRef(Boolean(chromaKey))
  chromaKeyRef.current = Boolean(chromaKey)

  useEffect(() => {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) return
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    const scratch = document.createElement('canvas')
    const sctx = scratch.getContext('2d', { willReadFrequently: true })
    if (!sctx) return

    let rafId = 0
    let stopped = false
    const renderSize = Math.min(288, Math.max(128, Math.round(size * 2)))
    canvas.width = renderSize
    canvas.height = renderSize

    let cropRect: { sx: number; sy: number; sw: number; sh: number } | null = null
    let sampledFrames = 0

    const processAlphaAndFindBounds = (
      data: Uint8ClampedArray,
      w: number,
      h: number,
      computeBounds: boolean
    ) => {
      const useChroma = chromaKeyRef.current
      const tol = Math.max(15, Math.min(140, tolRef.current))
      const targetColor = colorRef.current
      const feather = 26

      let minX = w
      let minY = h
      let maxX = 0
      let maxY = 0

      for (let p = 0; p < w * h; p++) {
        const i = p * 4
        let a = data[i + 3]

        if (useChroma && a > 0) {
          const r = data[i]
          const g = data[i + 1]
          const b = data[i + 2]
          if (targetColor) {
            const dr = r - targetColor[0]
            const dg = g - targetColor[1]
            const db = b - targetColor[2]
            const dist = Math.sqrt(dr * dr + dg * dg + db * db)
            if (dist < tol) {
              a = 0
            } else if (dist < tol + feather) {
              a = Math.round(a * ((dist - tol) / feather))
            }
          } else {
            const maxRB = r > b ? r : b
            const greenExcess = g - maxRB
            if (g > 60 && greenExcess > tol * 0.45) {
              if (greenExcess > tol * 0.45 + feather) {
                a = 0
              } else {
                const ratio = 1 - (greenExcess - tol * 0.45) / feather
                a = Math.round(a * Math.max(0, Math.min(1, ratio)))
                data[i + 1] = Math.min(g, maxRB + 6)
              }
            }
          }
        }

        // Eliminate faint VP9-alpha / chroma residue (prevents giant translucent shadow box!)
        if (a < 22) {
          a = 0
        }
        data[i + 3] = a

        if (computeBounds && a > 32) {
          const x = p % w
          const y = (p - x) / w
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }

      if (computeBounds && maxX > minX && maxY > minY) {
        return { minX, minY, maxX, maxY }
      }
      return null
    }

    const draw = () => {
      if (stopped) return
      if (!document.hidden && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        try {
          const vw = video.videoWidth
          const vh = video.videoHeight
          const probeScale = Math.min(1, 320 / Math.max(vw, vh))
          const swAll = Math.max(1, Math.round(vw * probeScale))
          const shAll = Math.max(1, Math.round(vh * probeScale))
          if (scratch.width !== swAll || scratch.height !== shAll) {
            scratch.width = swAll
            scratch.height = shAll
          }

          sctx.clearRect(0, 0, swAll, shAll)
          sctx.drawImage(video, 0, 0, swAll, shAll)
          const img = sctx.getImageData(0, 0, swAll, shAll)
          const needBounds = sampledFrames < 6
          const bounds = processAlphaAndFindBounds(img.data, swAll, shAll, needBounds)
          sctx.putImageData(img, 0, 0)

          if (bounds) {
            sampledFrames += 1
            const bw = bounds.maxX - bounds.minX + 1
            const bh = bounds.maxY - bounds.minY + 1
            // Add 16% generous motion padding around character so hands/hair never clip
            const padX = Math.round(bw * 0.16)
            const padY = Math.round(bh * 0.16)
            const nx = Math.max(0, bounds.minX - padX)
            const ny = Math.max(0, bounds.minY - padY)
            const nx2 = Math.min(swAll, bounds.maxX + padX)
            const ny2 = Math.min(shAll, bounds.maxY + padY)
            if (!cropRect) {
              cropRect = { sx: nx, sy: ny, sw: Math.max(1, nx2 - nx), sh: Math.max(1, ny2 - ny) }
            } else {
              // Expand union bounding box across initial frames for smooth movement
              const ux = Math.min(cropRect.sx, nx)
              const uy = Math.min(cropRect.sy, ny)
              const ux2 = Math.max(cropRect.sx + cropRect.sw, nx2)
              const uy2 = Math.max(cropRect.sy + cropRect.sh, ny2)
              cropRect = { sx: ux, sy: uy, sw: Math.max(1, ux2 - ux), sh: Math.max(1, uy2 - uy) }
            }
          }

          const srcRect = cropRect ?? { sx: 0, sy: 0, sw: swAll, sh: shAll }
          const fitScale = Math.min((renderSize * 0.94) / srcRect.sw, (renderSize * 0.94) / srcRect.sh)
          const dw = Math.round(srcRect.sw * fitScale)
          const dh = Math.round(srcRect.sh * fitScale)
          const dx = Math.floor((renderSize - dw) / 2)
          const dy = Math.floor((renderSize - dh) / 2)

          ctx.clearRect(0, 0, renderSize, renderSize)
          ctx.drawImage(scratch, srcRect.sx, srcRect.sy, srcRect.sw, srcRect.sh, dx, dy, dw, dh)
        } catch {
          // Ignore transient decode frames
        }
      }
      rafId = window.requestAnimationFrame(draw)
    }

    rafId = window.requestAnimationFrame(draw)
    return () => {
      stopped = true
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [src, size])

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <video
        ref={videoRef}
        src={src}
        autoPlay
        loop
        muted
        playsInline
        crossOrigin="anonymous"
        style={{
          position: 'absolute',
          width: 2,
          height: 2,
          opacity: 0.001,
          pointerEvents: 'none'
        }}
      />
      <canvas
        ref={canvasRef}
        style={{
          width: size,
          height: size,
          objectFit: 'contain',
          pointerEvents: 'none',
          filter: offline ? 'grayscale(0.75) opacity(0.8)' : undefined
        }}
      />
    </div>
  )
}

function SpritePlayer({
  src,
  columns,
  rows,
  frameCount,
  fps,
  size
}: {
  src: string
  columns: number
  rows: number
  frameCount: number
  fps: number
  size: number
}) {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    const total = Math.max(1, frameCount)
    const interval = Math.max(30, Math.round(1000 / Math.max(1, fps)))
    const timer = setInterval(() => {
      setFrame((prev) => (prev + 1) % total)
    }, interval)
    return () => clearInterval(timer)
  }, [frameCount, fps])

  const col = frame % columns
  const row = Math.floor(frame / columns)
  const bgPosX = columns > 1 ? `${(col / (columns - 1)) * 100}%` : '0%'
  const bgPosY = rows > 1 ? `${(row / (rows - 1)) * 100}%` : '0%'

  return (
    <div
      style={{
        width: size,
        height: size,
        backgroundImage: `url("${src}")`,
        backgroundSize: `${columns * 100}% ${rows * 100}%`,
        backgroundPosition: `${bgPosX} ${bgPosY}`,
        backgroundRepeat: 'no-repeat'
      }}
    />
  )
}

function MochiSvg({ state, size }: { state: PetState; size: number }) {
  const isSleeping = state === 'sleeping'
  const isHappy = state === 'happy'
  const isThinking = state === 'thinking'
  const isOffline = state === 'offline'
  const isReminding = state === 'reminding'

  return (
    <svg width={size} height={size} viewBox="0 0 120 120" fill="none">
      <ellipse cx="60" cy="108" rx="30" ry="6" fill="rgba(0,0,0,0.12)" />
      {/* Body */}
      <path
        d="M24 72 C24 38 38 22 60 22 C82 22 96 38 96 72 C96 94 82 102 60 102 C38 102 24 94 24 72 Z"
        fill={isOffline ? '#E5E5EA' : '#FFFFFF'}
        stroke={isReminding ? '#FF9500' : '#0071E3'}
        strokeWidth="3.5"
      />
      {/* Top sprout / ear accent */}
      <path
        d="M60 22 C60 12 70 8 74 14 C77 19 67 23 60 22 Z"
        fill={isOffline ? '#AEAEB2' : '#34C759'}
      />
      {/* Blush */}
      <ellipse cx="38" cy="70" rx="6" ry="3.5" fill="#FF9EBB" opacity={isOffline ? 0.25 : 0.75} />
      <ellipse cx="82" cy="70" rx="6" ry="3.5" fill="#FF9EBB" opacity={isOffline ? 0.25 : 0.75} />

      {/* Eyes */}
      {isSleeping ? (
        <>
          <path d="M40 62 Q46 66 52 62" stroke="#1D1D1F" strokeWidth="3" strokeLinecap="round" />
          <path d="M68 62 Q74 66 80 62" stroke="#1D1D1F" strokeWidth="3" strokeLinecap="round" />
          <text x="88" y="34" fill="#8E8E93" fontSize="14" fontWeight="700">z</text>
          <text x="97" y="24" fill="#8E8E93" fontSize="11" fontWeight="700">z</text>
        </>
      ) : isHappy ? (
        <>
          <path d="M40 62 Q46 54 52 62" stroke="#1D1D1F" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M68 62 Q74 54 80 62" stroke="#1D1D1F" strokeWidth="3.2" strokeLinecap="round" />
        </>
      ) : (
        <g style={{ transformOrigin: '60px 60px', animation: 'pet-blink 4.5s infinite' }}>
          <circle cx="46" cy="60" r="4.5" fill="#1D1D1F" />
          <circle cx="44.5" cy="58.5" r="1.5" fill="#FFFFFF" />
          <circle cx="74" cy="60" r="4.5" fill="#1D1D1F" />
          <circle cx="72.5" cy="58.5" r="1.5" fill="#FFFFFF" />
        </g>
      )}

      {/* Mouth */}
      {isHappy ? (
        <path d="M52 72 Q60 81 68 72" stroke="#1D1D1F" strokeWidth="3" strokeLinecap="round" fill="none" />
      ) : isThinking ? (
        <circle cx="60" cy="74" r="3" fill="#1D1D1F" />
      ) : (
        <path d="M54 73 Q60 77 66 73" stroke="#1D1D1F" strokeWidth="2.8" strokeLinecap="round" fill="none" />
      )}

      {/* State badge */}
      {isThinking && (
        <g>
          <circle cx="94" cy="30" r="3.5" fill="#0071E3" />
          <circle cx="102" cy="22" r="5" fill="#0071E3" opacity="0.7" />
        </g>
      )}
      {isReminding && (
        <g>
          <circle cx="94" cy="26" r="10" fill="#FF9500" />
          <text x="94" y="31" textAnchor="middle" fill="#FFF" fontSize="13" fontWeight="700">!</text>
        </g>
      )}
    </svg>
  )
}

function PixelCatSvg({ state, size }: { state: PetState; size: number }) {
  const isSleeping = state === 'sleeping'
  const isHappy = state === 'happy'
  const isOffline = state === 'offline'
  const fur = isOffline ? '#B0B0B8' : '#F59E0B'
  const belly = isOffline ? '#E5E5EA' : '#FEF3C7'

  return (
    <svg width={size} height={size} viewBox="0 0 120 120" shapeRendering="crispEdges">
      <rect x="30" y="102" width="60" height="8" rx="4" fill="rgba(0,0,0,0.14)" />
      {/* Ears */}
      <rect x="28" y="24" width="16" height="16" fill={fur} />
      <rect x="32" y="28" width="8" height="8" fill="#FDA4AF" />
      <rect x="76" y="24" width="16" height="16" fill={fur} />
      <rect x="80" y="28" width="8" height="8" fill="#FDA4AF" />
      {/* Head & Body */}
      <rect x="24" y="36" width="72" height="58" rx="8" fill={fur} />
      <rect x="36" y="64" width="48" height="26" rx="4" fill={belly} />
      {/* Stripes */}
      <rect x="54" y="36" width="12" height="10" fill="#D97706" />
      {/* Tail */}
      <rect x="96" y="68" width="12" height="8" fill={fur} />
      <rect x="102" y="54" width="8" height="18" fill={fur} />
      {/* Eyes */}
      {isSleeping ? (
        <>
          <rect x="38" y="54" width="12" height="4" fill="#1D1D1F" />
          <rect x="70" y="54" width="12" height="4" fill="#1D1D1F" />
        </>
      ) : isHappy ? (
        <>
          <rect x="40" y="50" width="8" height="4" fill="#1D1D1F" />
          <rect x="36" y="54" width="4" height="4" fill="#1D1D1F" />
          <rect x="48" y="54" width="4" height="4" fill="#1D1D1F" />
          <rect x="72" y="50" width="8" height="4" fill="#1D1D1F" />
          <rect x="68" y="54" width="4" height="4" fill="#1D1D1F" />
          <rect x="80" y="54" width="4" height="4" fill="#1D1D1F" />
        </>
      ) : (
        <>
          <rect x="40" y="50" width="8" height="10" fill="#1D1D1F" />
          <rect x="42" y="52" width="3" height="3" fill="#FFF" />
          <rect x="72" y="50" width="8" height="10" fill="#1D1D1F" />
          <rect x="74" y="52" width="3" height="3" fill="#FFF" />
        </>
      )}
      {/* Nose */}
      <rect x="57" y="60" width="6" height="4" fill="#FB7185" />
      {/* Paws */}
      <rect x="32" y="92" width="16" height="10" fill={belly} />
      <rect x="72" y="92" width="16" height="10" fill={belly} />
    </svg>
  )
}

function SparkSvg({ state, size }: { state: PetState; size: number }) {
  const isOffline = state === 'offline'
  const isReminding = state === 'reminding'
  const primary = isOffline ? '#8E8E93' : isReminding ? '#FF9500' : '#0071E3'

  return (
    <svg width={size} height={size} viewBox="0 0 120 120" fill="none">
      <ellipse cx="60" cy="108" rx="24" ry="5" fill="rgba(0,0,0,0.14)" />
      {/* Orbit ring */}
      <ellipse
        cx="60"
        cy="62"
        rx="46"
        ry="15"
        stroke={primary}
        strokeWidth="2.5"
        strokeDasharray="6 6"
        opacity="0.55"
        transform="rotate(-14 60 62)"
      />
      {/* Core sphere */}
      <circle cx="60" cy="60" r="32" fill="#1D1D1F" stroke={primary} strokeWidth="3.5" />
      {/* Visor */}
      <rect x="38" y="48" width="44" height="22" rx="11" fill="#0B0B0D" />
      {state === 'sleeping' ? (
        <>
          <line x1="46" y1="59" x2="54" y2="59" stroke={primary} strokeWidth="3" strokeLinecap="round" />
          <line x1="66" y1="59" x2="74" y2="59" stroke={primary} strokeWidth="3" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="50" cy="59" r={state === 'happy' ? 5 : 4} fill={primary} />
          <circle cx="70" cy="59" r={state === 'happy' ? 5 : 4} fill={primary} />
        </>
      )}
    </svg>
  )
}

export function PetAvatar({
  skin,
  state,
  size = 112,
  flipX = false,
  overrideAsset = null
}: PetAvatarProps) {
  const preset = skin?.motion_preset ?? 'bouncy'
  const animClass = (() => {
    if (state === 'happy') return preset === 'gentle' ? 'animate-pet-sway' : 'animate-pet-happy'
    if (state === 'thinking') return 'animate-pet-thinking'
    if (state === 'speaking') return 'animate-pet-speak'
    if (state === 'reminding') return 'animate-pet-reminding'
    if (state === 'sleeping') return preset === 'calm' ? '' : 'animate-pet-sleep'
    if (preset === 'floating') return 'animate-pet-hover-float'
    if (preset === 'gentle') return 'animate-pet-breathe'
    if (preset === 'calm') return ''
    return 'animate-pet-idle'
  })()

  const customAsset =
    overrideAsset ?? (skin && !skin.is_builtin ? skin.states[state] ?? skin.states.idle : undefined)
  const effectiveAnimClass = customAsset?.type === 'video' ? '' : animClass

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${effectiveAnimClass}`}
      style={{
        width: size,
        height: size,
        transform: flipX ? 'scaleX(-1)' : undefined,
        transition: 'transform 160ms ease'
      }}
    >
      {customAsset && customAsset.src ? (
        customAsset.type === 'video' ? (
          <VideoPetPlayer
            src={customAsset.src}
            size={size}
            chromaKey={customAsset.chromaKey}
            chromaTolerance={customAsset.chromaTolerance}
            chromaColor={customAsset.chromaColor}
            offline={state === 'offline'}
          />
        ) : customAsset.type === 'sprite' ? (
          <SpritePlayer
            src={customAsset.src}
            columns={customAsset.columns ?? 4}
            rows={customAsset.rows ?? 1}
            frameCount={customAsset.frameCount ?? customAsset.columns ?? 4}
            fps={customAsset.fps ?? 8}
            size={size}
          />
        ) : (
          <img
            src={customAsset.src}
            alt={skin?.name ?? 'Pet'}
            draggable={false}
            style={{
              width: size,
              height: size,
              objectFit: 'contain',
              filter: state === 'offline' ? 'grayscale(0.75) opacity(0.8)' : undefined
            }}
          />
        )
      ) : skin?.builtin_variant === 'pixelcat' ? (
        <PixelCatSvg state={state} size={size} />
      ) : skin?.builtin_variant === 'spark' ? (
        <SparkSvg state={state} size={size} />
      ) : (
        <MochiSvg state={state} size={size} />
      )}

      {/* Subtle floating state badge for custom skins */}
      {customAsset && state === 'sleeping' && (
        <span
          className="pointer-events-none absolute -top-0.5 right-0.5 text-[11px] font-bold"
          style={{ color: 'var(--text-tertiary)' }}
        >
          zZ
        </span>
      )}
      {customAsset && state === 'thinking' && (
        <span
          className="pointer-events-none absolute -top-0.5 right-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-bold text-white"
          style={{ background: 'var(--accent)' }}
        >
          ···
        </span>
      )}
    </div>
  )
}
