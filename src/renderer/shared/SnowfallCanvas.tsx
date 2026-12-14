import { useEffect, useRef } from 'react'

type Layer = 'far' | 'mid' | 'near'

interface Flake {
  layer: Layer
  x: number
  y: number
  r: number
  vy: number
  vx: number
  swayPhase: number
  swaySpeed: number
  swayAmp: number
  alpha: number
  twinklePhase: number
  twinkleSpeed: number
  rotation: number
  rotSpeed: number
  hueShift: number
}

function isDarkActive(): boolean {
  const theme = document.documentElement.getAttribute('data-theme')
  if (theme === 'dark') return true
  if (theme === 'light') return false
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
}

/**
 * Draws a delicate 6-pointed crystalline snowflake with subtle side branches.
 */
function drawCrystalFlake(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation: number,
  strokeColor: string,
  glowColor: string,
  alpha: number
): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rotation)
  ctx.globalAlpha = alpha

  // Soft crystalline halo
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 1.65)
  halo.addColorStop(0, glowColor)
  halo.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(0, 0, radius * 1.65, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = strokeColor
  ctx.lineWidth = Math.max(0.85, radius * 0.14)
  ctx.lineCap = 'round'

  const branchOffset = radius * 0.56
  const branchLen = radius * 0.34
  const branchAngle = Math.PI / 5

  ctx.beginPath()
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    ctx.moveTo(0, 0)
    ctx.lineTo(cos * radius, sin * radius)

    // Delicate V-shaped crystal barbs
    const bx = cos * branchOffset
    const by = sin * branchOffset
    const leftA = a - branchAngle
    const rightA = a + branchAngle
    ctx.moveTo(bx, by)
    ctx.lineTo(bx + Math.cos(leftA) * branchLen, by + Math.sin(leftA) * branchLen)
    ctx.moveTo(bx, by)
    ctx.lineTo(bx + Math.cos(rightA) * branchLen, by + Math.sin(rightA) * branchLen)
  }
  ctx.stroke()

  // Crisp center glint
  ctx.fillStyle = strokeColor
  ctx.beginPath()
  ctx.arc(0, 0, Math.max(0.8, radius * 0.14), 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}

export function SnowfallCanvas({
  enabled = true,
  className = 'pointer-events-none absolute inset-0 w-full h-full z-20'
}: {
  enabled?: boolean
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!enabled) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 0
    let height = 0
    let rafId = 0
    let flakes: Flake[] = []
    let startTime = performance.now()

    const pickLayer = (): Layer => {
      const r = Math.random()
      if (r < 0.45) return 'far'
      if (r < 0.8) return 'mid'
      return 'near'
    }

    const createFlake = (randomY: boolean, forcedLayer?: Layer): Flake => {
      const layer = forcedLayer ?? pickLayer()
      if (layer === 'far') {
        return {
          layer,
          x: Math.random() * Math.max(width, 320),
          y: randomY ? Math.random() * Math.max(height, 260) : -8 - Math.random() * 20,
          r: 1.0 + Math.random() * 1.0,
          vy: 0.12 + Math.random() * 0.14,
          vx: (Math.random() - 0.5) * 0.05,
          swayPhase: Math.random() * Math.PI * 2,
          swaySpeed: 0.004 + Math.random() * 0.006,
          swayAmp: 0.08 + Math.random() * 0.12,
          alpha: 0.2 + Math.random() * 0.22,
          twinklePhase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.012 + Math.random() * 0.015,
          rotation: 0,
          rotSpeed: 0,
          hueShift: Math.random()
        }
      }
      if (layer === 'mid') {
        return {
          layer,
          x: Math.random() * Math.max(width, 320),
          y: randomY ? Math.random() * Math.max(height, 260) : -12 - Math.random() * 24,
          r: 1.9 + Math.random() * 1.3,
          vy: 0.22 + Math.random() * 0.2,
          vx: (Math.random() - 0.5) * 0.1,
          swayPhase: Math.random() * Math.PI * 2,
          swaySpeed: 0.006 + Math.random() * 0.008,
          swayAmp: 0.16 + Math.random() * 0.2,
          alpha: 0.32 + Math.random() * 0.26,
          twinklePhase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.015 + Math.random() * 0.018,
          rotation: 0,
          rotSpeed: 0,
          hueShift: Math.random()
        }
      }
      // Foreground crystalline snowflakes
      return {
        layer: 'near',
        x: Math.random() * Math.max(width, 320),
        y: randomY ? Math.random() * Math.max(height, 260) : -18 - Math.random() * 30,
        r: 4.2 + Math.random() * 2.8,
        vy: 0.3 + Math.random() * 0.24,
        vx: (Math.random() - 0.5) * 0.12,
        swayPhase: Math.random() * Math.PI * 2,
        swaySpeed: 0.007 + Math.random() * 0.008,
        swayAmp: 0.22 + Math.random() * 0.26,
        alpha: 0.38 + Math.random() * 0.3,
        twinklePhase: Math.random() * Math.PI * 2,
        twinkleSpeed: 0.014 + Math.random() * 0.016,
        rotation: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.008,
        hueShift: Math.random()
      }
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = Math.max(1, rect.width)
      height = Math.max(1, rect.height)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const targetCount = Math.min(34, Math.max(5, Math.round((width * height) / 26000)))
      if (flakes.length === 0) {
        flakes = Array.from({ length: targetCount }, () => createFlake(true))
      } else if (flakes.length < targetCount) {
        while (flakes.length < targetCount) flakes.push(createFlake(true))
      } else if (flakes.length > targetCount) {
        flakes.length = targetCount
      }
    }

    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)

    let cachedDark = isDarkActive()
    const refreshDark = () => {
      cachedDark = isDarkActive()
    }
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    mq?.addEventListener?.('change', refreshDark)
    const attrObserver = new MutationObserver(refreshDark)
    attrObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    })

    let paused = document.hidden

    const tick = (now: number) => {
      if (paused) {
        rafId = 0
        return
      }
      const elapsed = now - startTime
      ctx.clearRect(0, 0, width, height)
      const dark = cachedDark

      // Ultra-subtle winter sky atmospheric top veil
      const skyGrad = ctx.createLinearGradient(0, 0, 0, Math.min(height * 0.45, 220))
      if (dark) {
        skyGrad.addColorStop(0, 'rgba(130, 190, 255, 0.065)')
        skyGrad.addColorStop(1, 'rgba(130, 190, 255, 0)')
      } else {
        skyGrad.addColorStop(0, 'rgba(120, 180, 250, 0.085)')
        skyGrad.addColorStop(1, 'rgba(120, 180, 250, 0)')
      }
      ctx.fillStyle = skyGrad
      ctx.fillRect(0, 0, width, Math.min(height * 0.45, 220))

      // Gentle organic winter breeze gust + height-proportional speed so small windows feel just as calm
      const speedScale = Math.min(1, Math.max(0.55, height / 650))
      const breeze =
        (Math.sin(elapsed * 0.00028) * 0.18 + Math.sin(elapsed * 0.00072) * 0.08) * speedScale

      for (const f of flakes) {
        const windFactor = f.layer === 'far' ? 0.35 : f.layer === 'mid' ? 0.72 : 1.15
        f.swayPhase += f.swaySpeed * speedScale
        f.twinklePhase += f.twinkleSpeed
        f.rotation += f.rotSpeed * speedScale
        f.x += (f.vx + Math.sin(f.swayPhase) * f.swayAmp) * speedScale + breeze * windFactor
        f.y += f.vy * speedScale

        if (f.y > height + 18) {
          Object.assign(f, createFlake(false, f.layer))
        } else if (f.x < -20) {
          f.x = width + 16
        } else if (f.x > width + 20) {
          f.x = -16
        }

        // Smooth fade-in at top and fade-out at bottom
        let edgeFade = 1
        if (f.y < 28) edgeFade = Math.max(0, (f.y + 10) / 38)
        else if (f.y > height - 36) edgeFade = Math.max(0, (height - f.y) / 36)

        const twinkle = 0.78 + 0.22 * Math.sin(f.twinklePhase)
        const effAlpha = Math.max(0, Math.min(1, f.alpha * twinkle * edgeFade))
        if (effAlpha <= 0.01) continue

        if (f.layer === 'near') {
          const strokeColor = dark
            ? f.hueShift > 0.45
              ? 'rgba(245, 251, 255, 0.95)'
              : 'rgba(196, 228, 255, 0.92)'
            : f.hueShift > 0.45
              ? 'rgba(92, 162, 242, 0.88)'
              : 'rgba(130, 174, 238, 0.85)'
          const glowColor = dark
            ? 'rgba(210, 236, 255, 0.28)'
            : 'rgba(140, 195, 252, 0.24)'
          drawCrystalFlake(ctx, f.x, f.y, f.r, f.rotation, strokeColor, glowColor, effAlpha)
        } else {
          const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 1.55)
          if (dark) {
            grad.addColorStop(0, `rgba(255, 255, 255, ${effAlpha})`)
            grad.addColorStop(0.5, `rgba(210, 235, 255, ${effAlpha * 0.55})`)
            grad.addColorStop(1, 'rgba(210, 235, 255, 0)')
          } else {
            grad.addColorStop(0, `rgba(88, 160, 242, ${effAlpha * 0.9})`)
            grad.addColorStop(0.5, `rgba(155, 204, 252, ${effAlpha * 0.48})`)
            grad.addColorStop(1, 'rgba(155, 204, 252, 0)')
          }
          ctx.fillStyle = grad
          ctx.beginPath()
          ctx.arc(f.x, f.y, f.r * 1.55, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      rafId = window.requestAnimationFrame(tick)
    }

    const onVisibilityChange = () => {
      paused = document.hidden
      if (!paused && !rafId) {
        rafId = window.requestAnimationFrame(tick)
      } else if (paused && rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    if (!paused) {
      rafId = window.requestAnimationFrame(tick)
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      mq?.removeEventListener?.('change', refreshDark)
      attrObserver.disconnect()
      observer.disconnect()
    }
  }, [enabled])

  if (!enabled) return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={className}
    />
  )
}
