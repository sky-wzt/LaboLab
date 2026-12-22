import { useState } from 'react'
import type { GarageComponent } from '@/lib/api'

export interface SlotVisualMeta {
  slot: string
  label: string
  shortLabel: string
  /** Anchor point on assembled bike (viewBox 0..1000 x 0..600) */
  anchor: [number, number]
  /** Exploded displacement vector at explode=1 */
  explodeVec: [number, number]
  /** Floating pill offset relative to translated anchor */
  tagOffset: [number, number]
}

export const ROAD_BIKE_SLOTS: SlotVisualMeta[] = [
  {
    slot: 'frameset',
    label: '碳纤车架 & 前叉',
    shortLabel: '车架/前叉',
    anchor: [500, 278],
    explodeVec: [0, 0],
    tagOffset: [0, -102],
  },
  {
    slot: 'cockpit',
    label: '一体把 & 把带',
    shortLabel: '把组/把带',
    anchor: [662, 182],
    explodeVec: [74, -62],
    tagOffset: [34, -46],
  },
  {
    slot: 'saddle',
    label: '坐垫 & 座管',
    shortLabel: '坐垫/座管',
    anchor: [388, 178],
    explodeVec: [-46, -68],
    tagOffset: [-40, -40],
  },
  {
    slot: 'front_wheel',
    label: '前轮组 & 外胎',
    shortLabel: '前轮/外胎',
    anchor: [718, 380],
    explodeVec: [112, 16],
    tagOffset: [36, -112],
  },
  {
    slot: 'rear_wheel',
    label: '后轮组 & 外胎',
    shortLabel: '后轮/外胎',
    anchor: [282, 380],
    explodeVec: [-112, 16],
    tagOffset: [-42, -112],
  },
  {
    slot: 'cassette',
    label: '12 速飞轮',
    shortLabel: '飞轮',
    anchor: [282, 380],
    explodeVec: [-64, -44],
    tagOffset: [-52, -26],
  },
  {
    slot: 'chain',
    label: '传动链条',
    shortLabel: '链条',
    anchor: [382, 396],
    explodeVec: [-26, 78],
    tagOffset: [-34, 42],
  },
  {
    slot: 'crankset',
    label: '牙盘 & 功率计',
    shortLabel: '牙盘/功率计',
    anchor: [476, 384],
    explodeVec: [30, 82],
    tagOffset: [42, 48],
  },
  {
    slot: 'bottom_bracket',
    label: '中轴 & 导轮轴承',
    shortLabel: '中轴/轴承',
    anchor: [476, 384],
    explodeVec: [-6, 38],
    tagOffset: [-4, 18],
  },
  {
    slot: 'brakes',
    label: '碟刹来令片 & 碟片',
    shortLabel: '碟刹系统',
    anchor: [698, 378],
    explodeVec: [48, 72],
    tagOffset: [38, 42],
  },
]

export const SLOT_LABEL_MAP: Record<string, SlotVisualMeta> = Object.fromEntries(
  ROAD_BIKE_SLOTS.map((s) => [s.slot, s])
)

export function healthColor(health?: string): string {
  if (health === 'critical') return '#EF4444'
  if (health === 'warn') return '#F59E0B'
  return '#10B981'
}

interface ExplodedRoadBikeProps {
  components: GarageComponent[]
  selectedSlot: string | null
  onSelectSlot: (slot: string) => void
  explode: number // 0..1
  tiltEnabled?: boolean
}

export function ExplodedRoadBike({
  components,
  selectedSlot,
  onSelectSlot,
  explode,
  tiltEnabled = true,
}: ExplodedRoadBikeProps) {
  const [hoveredSlot, setHoveredSlot] = useState<string | null>(null)
  const [tilt, setTilt] = useState({ rx: 8, ry: -10 })

  const compBySlot = Object.fromEntries(components.map((c) => [c.slot_name, c]))

  const getOffset = (slot: string): [number, number] => {
    const meta = SLOT_LABEL_MAP[slot]
    if (!meta) return [0, 0]
    const activeBoost = selectedSlot === slot ? 1.12 : hoveredSlot === slot ? 1.06 : 1
    return [meta.explodeVec[0] * explode * activeBoost, meta.explodeVec[1] * explode * activeBoost]
  }

  const partOpacity = (slot: string) => {
    const focus = hoveredSlot || selectedSlot
    if (!focus) return 1
    return focus === slot ? 1 : 0.42
  }

  const partStroke = (slot: string, fallback = '#27272A') => {
    const comp = compBySlot[slot]
    const isFocus = hoveredSlot === slot || selectedSlot === slot
    if (isFocus) return healthColor(comp?.health)
    if (comp?.health === 'critical') return '#EF4444'
    if (comp?.health === 'warn') return '#F59E0B'
    return fallback
  }

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!tiltEnabled) return
    const rect = e.currentTarget.getBoundingClientRect()
    const nx = (e.clientX - rect.left) / rect.width - 0.5
    const ny = (e.clientY - rect.top) / rect.height - 0.5
    setTilt({
      rx: Math.max(-14, Math.min(18, 7 - ny * 18)),
      ry: Math.max(-22, Math.min(22, -8 + nx * 24)),
    })
  }

  const handleMouseLeave = () => {
    setHoveredSlot(null)
    setTilt({ rx: 8, ry: -10 })
  }

  const renderSpokes = (cx: number, cy: number, rOuter: number, rInner: number) => {
    const lines = []
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI * 2) / 16
      lines.push(
        <line
          key={i}
          x1={cx + Math.cos(a) * rInner}
          y1={cy + Math.sin(a) * rInner}
          x2={cx + Math.cos(a) * rOuter}
          y2={cy + Math.sin(a) * rOuter}
          stroke="#71717A"
          strokeWidth={1.1}
          strokeOpacity={0.65}
        />
      )
    }
    return lines
  }

  const [fwDx, fwDy] = getOffset('front_wheel')
  const [rwDx, rwDy] = getOffset('rear_wheel')
  const [frDx, frDy] = getOffset('frameset')
  const [ckDx, ckDy] = getOffset('cockpit')
  const [sdDx, sdDy] = getOffset('saddle')
  const [csDx, csDy] = getOffset('cassette')
  const [chDx, chDy] = getOffset('chain')
  const [crDx, crDy] = getOffset('crankset')
  const [bbDx, bbDy] = getOffset('bottom_bracket')
  const [bkDx, bkDy] = getOffset('brakes')

  return (
    <div
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="relative flex h-[470px] w-full select-none items-center justify-center overflow-hidden rounded-2xl border border-slate-200/90 bg-gradient-to-br from-[#F8F9FC] via-[#FFFFFF] to-[#F1F3F8]"
      style={{ perspective: '1250px' }}
    >
      {/* Subtle Blueprint Grid Floor */}
      <div
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(148,163,184,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.16) 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }}
      />

      {/* 3D Tilted CAD Stage */}
      <div
        className="relative h-full w-full transition-transform duration-200 ease-out"
        style={{
          transform: tiltEnabled
            ? `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`
            : 'none',
          transformStyle: 'preserve-3d',
        }}
      >
        <svg viewBox="0 0 1000 600" className="h-full w-full drop-shadow-[0_22px_28px_rgba(15,23,42,0.14)]">
          <defs>
            <linearGradient id="carbonTube" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#3F3F46" />
              <stop offset="48%" stopColor="#18181B" />
              <stop offset="100%" stopColor="#09090B" />
            </linearGradient>
            <linearGradient id="rimGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#27272A" />
              <stop offset="50%" stopColor="#111113" />
              <stop offset="100%" stopColor="#3F3F46" />
            </linearGradient>
            <linearGradient id="metalGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#E4E4E7" />
              <stop offset="50%" stopColor="#A1A1AA" />
              <stop offset="100%" stopColor="#52525B" />
            </linearGradient>
            <radialGradient id="floorShadow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(15,23,42,0.22)" />
              <stop offset="100%" stopColor="rgba(15,23,42,0)" />
            </radialGradient>
          </defs>

          {/* Isometric Floor Ground Shadow */}
          <ellipse cx="500" cy="512" rx={320 + explode * 70} ry="22" fill="url(#floorShadow)" />

          {/* CAD Dashed Assembly Leader Lines (Visible when exploding) */}
          {explode > 0.04 && (
            <g stroke="#94A3B8" strokeWidth="1.35" strokeDasharray="4 4" strokeOpacity={Math.min(0.85, explode * 1.1)}>
              {ROAD_BIKE_SLOTS.filter((s) => s.slot !== 'frameset').map((s) => {
                const [dx, dy] = getOffset(s.slot)
                return (
                  <line
                    key={s.slot}
                    x1={s.anchor[0]}
                    y1={s.anchor[1]}
                    x2={s.anchor[0] + dx}
                    y2={s.anchor[1] + dy}
                  />
                )
              })}
            </g>
          )}

          {/* 1. REAR WHEEL & TIRE */}
          <g
            transform={`translate(${rwDx}, ${rwDy})`}
            opacity={partOpacity('rear_wheel')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('rear_wheel')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('rear_wheel')}
          >
            {/* 3D Side-depth rim shadow */}
            <circle cx="277" cy="383" r="106" fill="none" stroke="#18181B" strokeWidth="14" strokeOpacity="0.22" />
            {/* Tire */}
            <circle cx="282" cy="380" r="110" fill="none" stroke="#18181B" strokeWidth="9" />
            {/* Deep-section 50mm Aero Carbon Rim */}
            <circle
              cx="282"
              cy="380"
              r="98"
              fill="none"
              stroke="url(#rimGrad)"
              strokeWidth="15"
            />
            <circle
              cx="282"
              cy="380"
              r="105"
              fill="none"
              stroke={partStroke('rear_wheel', '#52525B')}
              strokeWidth={selectedSlot === 'rear_wheel' || hoveredSlot === 'rear_wheel' ? '3' : '1.4'}
            />
            {renderSpokes(282, 380, 91, 16)}
            <circle cx="282" cy="380" r="14" fill="url(#metalGrad)" stroke="#27272A" strokeWidth="2" />
            <circle cx="282" cy="380" r="5" fill="#18181B" />
          </g>

          {/* 2. FRONT WHEEL & TIRE */}
          <g
            transform={`translate(${fwDx}, ${fwDy})`}
            opacity={partOpacity('front_wheel')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('front_wheel')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('front_wheel')}
          >
            <circle cx="713" cy="383" r="106" fill="none" stroke="#18181B" strokeWidth="14" strokeOpacity="0.22" />
            <circle cx="718" cy="380" r="110" fill="none" stroke="#18181B" strokeWidth="9" />
            <circle cx="718" cy="380" r="98" fill="none" stroke="url(#rimGrad)" strokeWidth="15" />
            <circle
              cx="718"
              cy="380"
              r="105"
              fill="none"
              stroke={partStroke('front_wheel', '#52525B')}
              strokeWidth={selectedSlot === 'front_wheel' || hoveredSlot === 'front_wheel' ? '3' : '1.4'}
            />
            {renderSpokes(718, 380, 91, 16)}
            <circle cx="718" cy="380" r="14" fill="url(#metalGrad)" stroke="#27272A" strokeWidth="2" />
            <circle cx="718" cy="380" r="5" fill="#18181B" />
          </g>

          {/* 3. CASSETTE (12-Speed Cog Stack) */}
          <g
            transform={`translate(${csDx}, ${csDy})`}
            opacity={partOpacity('cassette')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('cassette')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('cassette')}
          >
            <circle cx="282" cy="380" r="28" fill="url(#metalGrad)" stroke={partStroke('cassette', '#52525B')} strokeWidth="2.2" strokeDasharray="5 2.5" />
            <circle cx="282" cy="380" r="21" fill="#D4D4D8" stroke="#52525B" strokeWidth="1.5" strokeDasharray="4 2" />
            <circle cx="282" cy="380" r="14" fill="#A1A1AA" stroke="#3F3F46" strokeWidth="1.5" />
            <circle cx="282" cy="380" r="6" fill="#18181B" />
          </g>

          {/* 4. CARBON AERO FRAMESET & FORK */}
          <g
            transform={`translate(${frDx}, ${frDy})`}
            opacity={partOpacity('frameset')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('frameset')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('frameset')}
          >
            {/* 3D Thickness Offset Shadow */}
            <g transform="translate(-5, 4)" opacity="0.22">
              <path d="M 412 224 L 642 204 L 476 384 Z" fill="none" stroke="#09090B" strokeWidth="16" strokeLinejoin="round" />
              <path d="M 426 260 L 282 380 L 476 384" fill="none" stroke="#09090B" strokeWidth="10" strokeLinejoin="round" />
              <path d="M 642 204 L 718 380" fill="none" stroke="#09090B" strokeWidth="14" strokeLinecap="round" />
            </g>
            {/* Rear Triangle (Dropped Aero Seatstays + Chainstay) */}
            <path
              d="M 426 260 L 282 380 L 476 384"
              fill="none"
              stroke="url(#carbonTube)"
              strokeWidth="10"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Main Aero Diamond (Top Tube, Down Tube, Seat Tube) */}
            <path
              d="M 404 220 L 640 202 L 476 384 L 404 220"
              fill="none"
              stroke="url(#carbonTube)"
              strokeWidth="15"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Head Tube & Aero Carbon Fork */}
            <path d="M 636 196 L 654 246 L 718 380" fill="none" stroke="url(#carbonTube)" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
            {/* LABOLAB subtle brand accent stripe on down tube */}
            <line
              x1="518"
              y1="336"
              x2="606"
              y2="240"
              stroke={partStroke('frameset', '#FC4C02')}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            {/* Highlight outline when focused */}
            {(selectedSlot === 'frameset' || hoveredSlot === 'frameset') && (
              <path
                d="M 404 220 L 640 202 L 718 380 M 640 202 L 476 384 L 404 220 M 426 260 L 282 380 L 476 384"
                fill="none"
                stroke={healthColor(compBySlot.frameset?.health)}
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.9"
              />
            )}
          </g>

          {/* 5. SADDLE & AERO SEATPOST */}
          <g
            transform={`translate(${sdDx}, ${sdDy})`}
            opacity={partOpacity('saddle')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('saddle')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('saddle')}
          >
            {/* Seatpost */}
            <line x1="404" y1="220" x2="386" y2="162" stroke="#18181B" strokeWidth="10" strokeLinecap="round" />
            {/* Saddle Rails */}
            <path d="M 358 164 L 414 162" stroke="#71717A" strokeWidth="3" strokeLinecap="round" />
            {/* Sculpted Carbon Racing Saddle */}
            <path
              d="M 332 156 Q 368 148 432 157 Q 438 161 428 165 L 348 164 Q 330 163 332 156 Z"
              fill="#18181B"
              stroke={partStroke('saddle', '#3F3F46')}
              strokeWidth="2.2"
            />
          </g>

          {/* 6. INTEGRATED COCKPIT & DROP HANDLEBARS */}
          <g
            transform={`translate(${ckDx}, ${ckDy})`}
            opacity={partOpacity('cockpit')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('cockpit')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('cockpit')}
          >
            {/* Steerer + Integrated Aero Stem */}
            <path d="M 636 196 L 628 166 L 692 162" fill="none" stroke="#18181B" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
            {/* Drop Bars + Bar Tape */}
            <path
              d="M 688 162 C 722 162 732 184 720 208 C 710 226 686 226 668 224"
              fill="none"
              stroke="#18181B"
              strokeWidth="10"
              strokeLinecap="round"
            />
            {/* Brake Hoods / STI Lever */}
            <path
              d="M 706 164 L 718 144 L 728 150 L 722 174"
              fill="#27272A"
              stroke={partStroke('cockpit', '#52525B')}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path
              d="M 688 162 C 722 162 732 184 720 208 C 710 226 686 226 668 224"
              fill="none"
              stroke={partStroke('cockpit', 'transparent')}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </g>

          {/* 7. DISC BRAKE ROTORS & CALIPERS */}
          <g
            transform={`translate(${bkDx}, ${bkDy})`}
            opacity={partOpacity('brakes')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('brakes')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('brakes')}
          >
            {/* Front 160mm Disc Rotor + Caliper */}
            <circle cx="718" cy="380" r="30" fill="none" stroke="url(#metalGrad)" strokeWidth="4.5" strokeDasharray="7 3" />
            <circle cx="718" cy="380" r="22" fill="none" stroke="#71717A" strokeWidth="2" />
            <rect
              x="680"
              y="354"
              width="20"
              height="14"
              rx="4"
              transform="rotate(-22 690 361)"
              fill="#27272A"
              stroke={partStroke('brakes', '#71717A')}
              strokeWidth="2"
            />
          </g>

          {/* 8. BOTTOM BRACKET & CERAMIC BEARINGS */}
          <g
            transform={`translate(${bbDx}, ${bbDy})`}
            opacity={partOpacity('bottom_bracket')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('bottom_bracket')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('bottom_bracket')}
          >
            <circle cx="476" cy="384" r="18" fill="#27272A" stroke={partStroke('bottom_bracket', '#71717A')} strokeWidth="2.5" />
            <circle cx="476" cy="384" r="11" fill="none" stroke="#E4E4E7" strokeWidth="2.5" strokeDasharray="3 3" />
            <circle cx="476" cy="384" r="5" fill="#18181B" />
          </g>

          {/* 9. DRIVETRAIN CHAIN */}
          <g
            transform={`translate(${chDx}, ${chDy})`}
            opacity={partOpacity('chain')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('chain')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('chain')}
          >
            {/* Upper & Lower Chain Run */}
            <path
              d="M 282 355 L 476 346 M 282 405 L 476 420"
              fill="none"
              stroke={partStroke('chain', '#A1A1AA')}
              strokeWidth="4.5"
              strokeDasharray="6 3"
              strokeLinecap="round"
            />
            {/* Rear Derailleur Cage */}
            <path
              d="M 282 380 L 296 416 L 284 434"
              fill="none"
              stroke="#27272A"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="294" cy="414" r="5.5" fill="#52525B" />
            <circle cx="284" cy="434" r="5.5" fill="#52525B" />
          </g>

          {/* 10. CRANKSET & POWER METER */}
          <g
            transform={`translate(${crDx}, ${crDy})`}
            opacity={partOpacity('crankset')}
            className="cursor-pointer transition-all duration-300"
            onMouseEnter={() => setHoveredSlot('crankset')}
            onMouseLeave={() => setHoveredSlot(null)}
            onClick={() => onSelectSlot('crankset')}
          >
            {/* 52T Outer Chainring */}
            <circle
              cx="476"
              cy="384"
              r="38"
              fill="#18181B"
              fillOpacity="0.92"
              stroke={partStroke('crankset', '#52525B')}
              strokeWidth="3"
              strokeDasharray="6 2"
            />
            {/* 4-Arm Spider */}
            <path d="M 476 384 L 506 364 M 476 384 L 502 412 M 476 384 L 448 406 M 476 384 L 452 358" stroke="#3F3F46" strokeWidth="6" strokeLinecap="round" />
            <circle cx="476" cy="384" r="10" fill="url(#metalGrad)" />
            {/* Crank Arm + Clipless Pedal */}
            <line x1="476" y1="384" x2="520" y2="444" stroke="#18181B" strokeWidth="10" strokeLinecap="round" />
            <rect x="506" y="440" width="28" height="8" rx="3" fill="#3F3F46" stroke={partStroke('crankset', '#71717A')} strokeWidth="1.5" />
          </g>

          {/* Interactive Hotspot Dots & Floating Wear Pills */}
          {ROAD_BIKE_SLOTS.map((s) => {
            const comp = compBySlot[s.slot]
            const [dx, dy] = getOffset(s.slot)
            const px = s.anchor[0] + dx
            const py = s.anchor[1] + dy
            const col = healthColor(comp?.health)
            const isSelected = selectedSlot === s.slot
            const isHovered = hoveredSlot === s.slot
            const showTag = explode >= 0.45 || isSelected || isHovered
            const tx = Math.max(76, Math.min(924, px + s.tagOffset[0]))
            const ty = Math.max(28, Math.min(572, py + s.tagOffset[1]))

            return (
              <g
                key={s.slot}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredSlot(s.slot)}
                onMouseLeave={() => setHoveredSlot(null)}
                onClick={() => onSelectSlot(s.slot)}
              >
                {/* Pulsing ring for critical wear or selected */}
                {(comp?.health === 'critical' || isSelected) && (
                  <circle cx={px} cy={py} r="13" fill={col} fillOpacity="0.18" />
                )}
                <circle
                  cx={px}
                  cy={py}
                  r={isSelected || isHovered ? 6.5 : 5}
                  fill={col}
                  stroke="#FFFFFF"
                  strokeWidth="2.2"
                />

                {showTag && (
                  <g transform={`translate(${tx}, ${ty})`}>
                    <rect
                      x="-68"
                      y="-19"
                      width="136"
                      height="38"
                      rx="10"
                      fill={isSelected ? '#18181B' : 'rgba(255,255,255,0.95)'}
                      stroke={isSelected ? col : '#E4E4E7'}
                      strokeWidth={isSelected ? '2' : '1.2'}
                    />
                    <circle cx="-55" cy="-5" r="3.5" fill={col} />
                    <text
                      x="-46"
                      y="-1"
                      fontSize="11"
                      fontWeight="600"
                      fill={isSelected ? '#FFFFFF' : '#18181B'}
                    >
                      {s.shortLabel}
                    </text>
                    <text
                      x="-55"
                      y="13"
                      fontSize="10"
                      fontFamily="monospace"
                      fill={isSelected ? '#D4D4D8' : '#52525B'}
                    >
                      {comp ? `${comp.used_km} km · ${Math.round(comp.wear_pct)}%` : '未配置'}
                    </text>
                  </g>
                )}
              </g>
            )
          })}
        </svg>
      </div>

      {/* Bottom-left subtle legend */}
      <div className="pointer-events-none absolute bottom-3 left-4 flex items-center gap-3 rounded-full border border-slate-200/80 bg-white/90 px-3 py-1 text-[11px] text-slate-600 shadow-sm backdrop-blur-sm">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-emerald-500" /> 健康 (&lt;65%)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-amber-500" /> 注意 (65-90%)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-rose-500" /> 建议更换 (≥90%)
        </span>
      </div>
    </div>
  )
}
