import { useEffect, useRef } from 'react'

interface BootSplashOverlayProps {
  visible: boolean
  onFinish: () => void
}

function laboSVG(eyeMode: 'idle' | 'sprint' | 'none' = 'idle', hideLegs = false): string {
  const bodyFill = '#F4F6F9'
  const cutColor = '#111317'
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
    <svg viewBox="0 0 120 140" width="44" height="52" style="overflow:visible;">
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

function spawnStreak(container: HTMLElement, x: number, y: number) {
  const el = document.createElement('div')
  el.className = 'labo-streak absolute rounded-full pointer-events-none'
  el.style.cssText = `left:${x - 20}px; top:${y}px; width:${18 + Math.random() * 14}px; height:2.5px; background:rgba(244,246,249,0.58);`
  container.appendChild(el)
  window.setTimeout(() => el.remove(), 460)
}

function spawnBrakeDust(container: HTMLElement, x: number, y: number) {
  const specs = [
    { dx: '16px', dy: '-14px', sz: 5 },
    { dx: '26px', dy: '-5px', sz: 4 },
    { dx: '12px', dy: '-20px', sz: 3.5 },
  ]
  specs.forEach((sp) => {
    const dot = document.createElement('div')
    dot.className = 'labo-dust-dot absolute rounded-full pointer-events-none'
    dot.style.cssText = `left:${x + 26}px; top:${y + 22}px; width:${sp.sz}px; height:${sp.sz}px; background:#F4F6F9; --dx:${sp.dx}; --dy:${sp.dy};`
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
      <div id="laboTrackWrap" class="relative flex items-center" style="height: 88px;">
        <div id="laboWordRow" class="flex items-baseline font-black italic tracking-tight text-[42px] text-[#F4F6F9] pr-14 select-none">
          ${letters.map((ch, i) => `<span id="labo_ch_${i}" class="labo-letter-char">${ch}</span>`).join('')}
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
      const finalX = rowRect.width - 44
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
          const bounceY = -Math.abs(Math.sin(p * Math.PI * 6)) * 7.5
          const tilt = 16 - p * 4
          runner.style.transform = `translate(${curX}px, calc(-50% + ${bounceY}px)) rotate(${tilt}deg) scale(1.06, 0.96)`

          if (now - lastStreakAt > 250 && p > 0.08 && p < 0.92) {
            lastStreakAt = now
            spawnStreak(trackWrap, curX, 30 + Math.random() * 24)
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
            spawnBrakeDust(trackWrap, finalX, 42)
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
