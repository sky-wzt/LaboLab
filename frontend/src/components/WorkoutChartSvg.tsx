import { zoneColorForPct } from '@/lib/format'
import type { WorkoutBlockPreview } from '@/lib/api'

interface Props {
  blocks?: WorkoutBlockPreview[]
  stepsDoc?: { steps?: any[] } | null
  height?: number
  className?: string
}

function flattenSimple(stepsDoc: { steps?: any[] }): WorkoutBlockPreview[] {
  const out: WorkoutBlockPreview[] = []
  let cur = 0
  const emit = (s: any) => {
    const dur = Math.max(1, Number(s.duration_sec || 60))
    const kind = s.kind || 'steady'
    let p1 = 65
    let p2 = 65
    if (kind === 'freeride') {
      p1 = p2 = 55
    } else if (kind === 'ramp') {
      p1 = Number(s.power_start ?? 50)
      p2 = Number(s.power_end ?? 70)
    } else {
      const lo = Number(s.power_low ?? 65)
      const hi = Number(s.power_high ?? lo)
      p1 = p2 = (lo + hi) / 2
    }
    out.push({
      start_sec: cur,
      end_sec: cur + dur,
      duration_sec: dur,
      kind,
      watts_start: p1,
      watts_end: p2,
      pct_start: p1,
      pct_end: p2,
    })
    cur += dur
  }
  for (const item of stepsDoc.steps || []) {
    if (item.kind === 'repeat') {
      const n = Math.max(1, Number(item.repeat_count || 1))
      for (let i = 0; i < n; i++) {
        for (const sub of item.steps || []) emit(sub)
      }
    } else {
      emit(item)
    }
  }
  return out
}

export function WorkoutChartSvg({ blocks, stepsDoc, height = 44, className = '' }: Props) {
  const list = blocks && blocks.length > 0 ? blocks : stepsDoc ? flattenSimple(stepsDoc) : []
  if (list.length === 0) return null

  const totalSec = list[list.length - 1].end_sec || 1
  const maxPct = Math.max(125, ...list.map((b) => Math.max(b.pct_start, b.pct_end)))
  const W = 300
  const H = height

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={`w-full overflow-hidden rounded ${className}`}
      style={{ height }}
    >
      {/* 100% FTP reference line */}
      <line
        x1={0}
        x2={W}
        y1={H - (100 / maxPct) * H}
        y2={H - (100 / maxPct) * H}
        stroke="#334155"
        strokeDasharray="3 3"
        strokeWidth={0.8}
      />
      {list.map((b, i) => {
        const x1 = (b.start_sec / totalSec) * W
        const x2 = (b.end_sec / totalSec) * W
        const y1 = H - (Math.min(b.pct_start, maxPct) / maxPct) * (H - 3)
        const y2 = H - (Math.min(b.pct_end, maxPct) / maxPct) * (H - 3)
        const avgPct = (b.pct_start + b.pct_end) / 2
        const color = b.kind === 'freeride' ? '#8b5cf6' : zoneColorForPct(avgPct)
        const pts = `${x1},${H} ${x1},${y1} ${x2},${y2} ${x2},${H}`
        return <polygon key={i} points={pts} fill={color} fillOpacity={0.82} />
      })}
    </svg>
  )
}
