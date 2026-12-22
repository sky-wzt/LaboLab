import { useEffect, useRef } from 'react'

interface BootSplashOverlayProps {
  visible: boolean
  onFinish: () => void
}

function laboSVG(eyeMode: 'idle' | 'sprint' | 'none' = 'idle', hideLegs = false): string {
  const bodyFill = '#18181B'
  const cutColor = '#F7F7FA'
  let eyesMarkup = ''
  if (eyeMode === 'sprint') {
    eyesMarkup = `
      <rect x="33" y="28" width="54" height="24" rx="11" transform="skewX(-10)" fill="${cutColor}"/>
      <polyline points="43,35 51,40 43,45" fill="none" stroke="${bodyFill}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
      <polyline points="72,35 64,40 72,45" fill="none" stroke="${bodyFill}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
    `
  } else if (eyeMode === 'idle') {
    eyesMarkup = `
      <g class="labo-eyes">
        <rect x="44" y="32" width="9.5" height="17" rx="4.75" transform="skewX(-10)" fill="${cutColor}"/>
        <rect x="67" y="32" width="9.5" height="17" rx="4.75" transform="skewX(-10)" fill="${cutColor}"/>
      </g>
    `
  }
  return `
    <svg viewBox="0 0 120 140" width="104" height="122" style="overflow:visible;">
      <g style="opacity:${hideLegs ? 0 : 1}; transition: opacity 0.14s;">
        <line class="leg-l" x1="46" y1="102" x2="40" y2="129" stroke="${bodyFill}" stroke-width="11.5" stroke-linecap="round"/>
        <line class="leg-r" x1="74" y1="102" x2="80" y2="129" stroke="${bodyFill}" stroke-width="11.5" stroke-linecap="round"/>
      </g>
      <defs>
        <clipPath id="wldyn-live">
          <path d="M 32 14 L 96 14 Q 106 14 104 24 L 90 98 Q 88 108 78 108 L 14 108 Q 4 108 6 98 L 20 24 Q 22 14 32 14 Z"/>
        </clipPath>
      </defs>
      <path d="M 32 14 L 96 14 Q 106 14 104 24 L 90 98 Q 88 108 78 108 L 14 108 Q 4 108 6 98 L 20 24 Q 22 14 32 14 Z" fill="${bodyFill}"/>
      <g clip-path="url(#wldyn-live)">
        <polyline points="2,88 38,88 43,72 68,72 73,56 108,56"
          fill="none" stroke="${cutColor}" stroke-width="8.5" stroke-linejoin="miter" stroke-linecap="square"/>
      </g>
      ${eyesMarkup}
    </svg>
  `
}

function customLetterSVG(ch: string): string {
  const ink = '#18181B'
  const bg = '#F7F7FA'
  // Playful bold hand-cut geometric display glyphs with subtle cycling DNA (wheel/spokes in 'O')
  switch (ch) {
    case 'L':
      return `
        <svg viewBox="0 0 74 116" height="106" width="68" style="display:block;overflow:visible;">
          <path d="M 16 14 L 40 10 L 32 82 L 66 78 L 62 102 L 8 106 Z" fill="${ink}" stroke="${ink}" stroke-width="5" stroke-linejoin="round"/>
        </svg>
      `
    case 'A':
      return `
        <svg viewBox="0 0 86 116" height="106" width="78" style="display:block;overflow:visible;">
          <path d="M 38 14 L 58 11 L 80 104 L 56 106 L 51 85 L 29 87 L 23 106 L 2 104 Z M 43 40 L 34 68 L 49 66 Z" fill-rule="evenodd" fill="${ink}" stroke="${ink}" stroke-width="4" stroke-linejoin="round"/>
        </svg>
      `
    case 'B':
      return `
        <svg viewBox="0 0 82 116" height="106" width="75" style="display:block;overflow:visible;">
          <path d="M 14 14 L 52 12 C 70 12 76 24 73 39 C 71 49 64 55 56 57 C 68 59 77 69 75 84 C 73 99 61 106 42 106 L 8 106 Z M 34 32 L 32 49 L 46 48 C 52 48 55 44 55 39 C 55 34 52 32 46 32 Z M 30 67 L 28 87 L 45 87 C 52 87 56 83 56 77 C 56 71 52 67 45 67 Z" fill-rule="evenodd" fill="${ink}" stroke="${ink}" stroke-width="3.5" stroke-linejoin="round"/>
        </svg>
      `
    case 'O':
      return `
        <svg viewBox="0 0 92 116" height="106" width="84" style="display:block;overflow:visible;">
          <!-- Outer tire & deep-section carbon rim -->
          <path d="M 48 14 C 73 13 88 32 85 60 C 82 89 65 107 41 107 C 17 107 4 88 7 60 C 10 31 25 15 48 14 Z M 46 32 C 33 32 24 44 23 60 C 22 77 29 89 43 89 C 56 89 66 77 67 60 C 68 44 60 32 46 32 Z" fill-rule="evenodd" fill="${ink}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>
          <!-- 6-spoke wheel & hub inside O -->
          <g stroke="${ink}" stroke-width="4" stroke-linecap="round">
            <line x1="45" y1="30" x2="45" y2="90"/>
            <line x1="21" y1="46" x2="69" y2="74"/>
            <line x1="69" y1="46" x2="21" y2="74"/>
          </g>
          <circle cx="45" cy="60" r="8.5" fill="${ink}"/>
          <circle cx="45" cy="60" r="3.5" fill="${bg}"/>
        </svg>
      `
    default:
      return ch
  }
}

export function LabolabWordmark({ height = 22 }: { height?: number }) {
  const letters = ['L', 'A', 'B', 'O', 'L', 'A', 'B']
  const scale = height / 106
  return (
    <span className="inline-flex items-end select-none" style={{ gap: `${Math.max(1, Math.round(2 * scale))}px` }}>
      {letters.map((ch, idx) => (
        <span
          key={idx}
          className="inline-block shrink-0"
          style={{ height: `${height}px` }}
          dangerouslySetInnerHTML={{
            __html: customLetterSVG(ch)
              .replace(/height="106"/g, `height="${height}"`)
              .replace(/width="(\d+)"/g, (_, w) => `width="${(Number(w) * scale).toFixed(1)}"`),
          }}
        />
      ))}
    </span>
  )
}

function spawnStreak(container: HTMLElement, x: number, y: number) {
  const el = document.createElement('div')
  el.className = 'labo-streak absolute rounded-full pointer-events-none'
  el.style.cssText = `left:${x - 36}px; top:${y}px; width:${36 + Math.random() * 28}px; height:4.5px; background:rgba(24,24,27,0.32);`
  container.appendChild(el)
  window.setTimeout(() => el.remove(), 460)
}

function spawnBrakeDust(container: HTMLElement, x: number, y: number) {
  const specs = [
    { dx: '32px', dy: '-28px', sz: 10 },
    { dx: '52px', dy: '-10px', sz: 8 },
    { dx: '24px', dy: '-38px', sz: 7 },
  ]
  specs.forEach((sp) => {
    const dot = document.createElement('div')
    dot.className = 'labo-dust-dot absolute rounded-full pointer-events-none'
    dot.style.cssText = `left:${x + 62}px; top:${y + 52}px; width:${sp.sz}px; height:${sp.sz}px; background:#18181B; --dx:${sp.dx}; --dy:${sp.dy};`
    container.appendChild(dot)
    window.setTimeout(() => dot.remove(), 700)
  })
}

export function BootSplashOverlay({ visible, onFinish }: BootSplashOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const animAreaRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!visible || !overlayRef.current || !animAreaRef.current || !backdropRef.current) return

    const overlay = overlayRef.current
    const backdrop = backdropRef.current
    const animArea = animAreaRef.current

    let rafId = 0
    const timers: number[] = []
    let flyerEl: HTMLDivElement | null = null

    const targetLogo = document.getElementById('labolab-sidebar-logo')
    if (targetLogo) targetLogo.style.opacity = '0'

    backdrop.style.opacity = '1'
    backdrop.style.transition = ''

    const letters = ['L', 'A', 'B', 'O', 'L', 'A', 'B']
    animArea.innerHTML = `
      <div id="laboTrackWrap" class="relative flex items-center" style="height: 184px;">
        <div id="laboWordRow" class="flex items-end gap-0.5 pr-32 select-none">
          ${letters.map((ch, i) => `<span id="labo_ch_${i}" class="labo-letter-char">${customLetterSVG(ch)}</span>`).join('')}
        </div>
        <div id="laboRunner" class="absolute left-0 top-1/2" style="transform: translate(0px, -50%); transform-origin: center center;">
          ${laboSVG('idle', false)}
        </div>
      </div>
    `

    const trackWrap = animArea.querySelector('#laboTrackWrap') as HTMLElement
    const wordRow = animArea.querySelector('#laboWordRow') as HTMLElement
    const runner = animArea.querySelector('#laboRunner') as HTMLElement
    const charEls = letters.map((_, i) => animArea.querySelector(`#labo_ch_${i}`) as HTMLElement)

    rafId = requestAnimationFrame(() => {
      const rowRect = wordRow.getBoundingClientRect()
      const finalX = rowRect.width - 104
      const charTriggerXs = charEls.map((el) => el.getBoundingClientRect().left - rowRect.left)

      // Exact Win11 Mica prototype timing (0.5x graceful rhythm)
      const t0 = performance.now()
      const dCrouch = 480
      const dSprint = 2040
      const dBrake = 600
      let switchedToSprint = false
      let switchedToBrake = false
      let lastStreakAt = 0

      const tick = (now: number) => {
        const elap = now - t0

        if (elap <= dCrouch) {
          const p = elap / dCrouch
          const bend = Math.sin(p * Math.PI)
          const sx = 1 + 0.14 * bend
          const sy = 1 - 0.16 * bend
          const rot = -9 * bend
          const x = -6 * bend
          runner.style.transform = `translate(${x}px, -50%) rotate(${rot}deg) scale(${sx}, ${sy})`
          rafId = requestAnimationFrame(tick)
        } else if (elap <= dCrouch + dSprint) {
          if (!switchedToSprint) {
            switchedToSprint = true
            runner.innerHTML = laboSVG('sprint', false)
            runner.classList.add('labo-sprinting')
          }
          const p = (elap - dCrouch) / dSprint
          const eased = p < 0.25 ? 3.2 * p * p : 0.2 + 0.8 * (1 - Math.pow(1 - (p - 0.25) / 0.75, 2.3))
          const curX = Math.min(finalX + 10, eased * (finalX + 10))
          const bounceY = -Math.abs(Math.sin(p * Math.PI * 6)) * 15
          const tilt = 16 - p * 4
          runner.style.transform = `translate(${curX}px, calc(-50% + ${bounceY}px)) rotate(${tilt}deg) scale(1.06, 0.96)`

          if (now - lastStreakAt > 250 && p > 0.08 && p < 0.92) {
            lastStreakAt = now
            spawnStreak(trackWrap, curX, 64 + Math.random() * 48)
          }

          charTriggerXs.forEach((tx, idx) => {
            if (curX >= tx - 4 && !charEls[idx].classList.contains('pop')) {
              charEls[idx].classList.add('pop')
            }
          })
          rafId = requestAnimationFrame(tick)
        } else if (elap <= dCrouch + dSprint + dBrake) {
          if (!switchedToBrake) {
            switchedToBrake = true
            runner.classList.remove('labo-sprinting')
            charEls.forEach((el) => {
              if (!el.classList.contains('pop')) el.classList.add('pop')
            })
            spawnBrakeDust(trackWrap, finalX, 88)
          }
          const p = (elap - dCrouch - dSprint) / dBrake
          const spring = Math.exp(-5 * p) * Math.cos(p * Math.PI * 2.2)
          const x = finalX + 10 * (1 - p)
          const rot = -13 * Math.sin(p * Math.PI) * (1 - p * 0.5)
          const sx = 1 - 0.1 * spring
          const sy = 1 + 0.1 * spring
          runner.style.transform = `translate(${x}px, -50%) rotate(${rot}deg) scale(${sx}, ${sy})`
          rafId = requestAnimationFrame(tick)
        } else {
          runner.style.transform = `translate(${finalX}px, -50%)`
          runner.innerHTML = laboSVG('idle', false)
          runner.classList.add('labo-wink')

          timers.push(
            window.setTimeout(() => {
              runner.innerHTML = laboSVG('none', true)
            }, 380)
          )

          timers.push(
            window.setTimeout(() => {
              wordRow.style.animation = 'laboWordFadeOut 0.44s ease-out forwards'

              const startRect = runner.getBoundingClientRect()
              const liveTarget = document.getElementById('labolab-sidebar-logo')
              const targetRect = liveTarget
                ? liveTarget.getBoundingClientRect()
                : { left: 28, top: 52, width: 32, height: 32 }

              const startX = startRect.left + startRect.width / 2
              const startY = startRect.top + startRect.height / 2
              const endX = targetRect.left + targetRect.width / 2
              const endY = targetRect.top + targetRect.height / 2
              const midX = window.innerWidth / 2
              const midY = window.innerHeight / 2
              const endScale = Math.max(0.5, targetRect.width / 44)

              const flyer = document.createElement('div')
              flyer.style.cssText = `position:fixed; left:${startX}px; top:${startY}px; width:44px; height:52px; margin-left:-22px; margin-top:-26px; z-index:9999; pointer-events:none; transform-origin:center center;`
              flyer.innerHTML = laboSVG('none', true)
              overlay.appendChild(flyer)
              flyerEl = flyer
              runner.style.opacity = '0'

              const fStart = performance.now()
              const dZoomIn = 440
              const dGlide = 920
              let revealTriggered = false

              const flyTick = (nowFly: number) => {
                const dt = nowFly - fStart
                if (dt <= dZoomIn) {
                  const p = dt / dZoomIn
                  const e = 1 - Math.pow(1 - p, 2.5)
                  const x = startX + (midX - startX) * e
                  const y = startY + (midY - startY) * e
                  const sc = 1 + 1.65 * e
                  flyer.style.left = `${x}px`
                  flyer.style.top = `${y}px`
                  flyer.style.transform = `scale(${sc})`
                  rafId = requestAnimationFrame(flyTick)
                } else if (dt <= dZoomIn + dGlide) {
                  if (!revealTriggered) {
                    revealTriggered = true
                    backdrop.style.transition = 'opacity 0.76s cubic-bezier(0.16, 1, 0.3, 1)'
                    backdrop.style.opacity = '0'
                  }
                  const p = (dt - dZoomIn) / dGlide
                  const e = 1 - Math.pow(1 - p, 3.2)
                  const arcY = -Math.sin(p * Math.PI) * 26
                  const x = midX + (endX - midX) * e
                  const y = midY + (endY - midY) * e + arcY
                  const sc = 2.65 + (endScale - 2.65) * e
                  flyer.style.left = `${x}px`
                  flyer.style.top = `${y}px`
                  flyer.style.transform = `scale(${sc})`
                  rafId = requestAnimationFrame(flyTick)
                } else {
                  if (liveTarget) liveTarget.style.opacity = '1'
                  flyer.remove()
                  flyerEl = null
                  onFinish()
                }
              }
              rafId = requestAnimationFrame(flyTick)
            }, 580)
          )
        }
      }

      rafId = requestAnimationFrame(tick)
    })

    return () => {
      cancelAnimationFrame(rafId)
      timers.forEach((t) => window.clearTimeout(t))
      if (flyerEl) flyerEl.remove()
      const liveTarget = document.getElementById('labolab-sidebar-logo')
      if (liveTarget) liveTarget.style.opacity = '1'
    }
  }, [visible, onFinish])

  if (!visible) return null

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[9990] pointer-events-auto select-none"
      onClick={() => {
        // Click anywhere to skip if user is in a hurry
        const liveTarget = document.getElementById('labolab-sidebar-logo')
        if (liveTarget) liveTarget.style.opacity = '1'
        onFinish()
      }}
      title="点击任意位置可跳过动画"
    >
      {/* Keep top 34px frameless drag strip interactive for Win11 caption controls */}
      <div
        ref={backdropRef}
        className="labo-mica-dark absolute inset-0 flex items-center justify-center"
      >
        <div ref={animAreaRef} className="relative flex items-center justify-center" />
      </div>
    </div>
  )
}
