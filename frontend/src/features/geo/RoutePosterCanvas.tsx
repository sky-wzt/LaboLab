import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'

export interface PosterRouteItem {
  id: number
  title: string
  date: string
  distance_km: number
  elevation_m: number
  polyline: [number, number][]
}

const PALETTES = [
  { id: 'cyan', label: '极客冰蓝', bg: '#090b10', line: '#22d3ee', glow: 'rgba(34,211,238,0.55)', text: '#e2e8f0' },
  { id: 'strava', label: '炽焰橙金', bg: '#0b0a09', line: '#fb923c', glow: 'rgba(251,146,60,0.6)', text: '#fef3c7' },
  { id: 'forest', label: '松林翡翠', bg: '#0a1210', line: '#34d399', glow: 'rgba(52,211,153,0.55)', text: '#d1fae5' },
  { id: 'gold', label: '暗金雅黑', bg: '#0c0c0e', line: '#facc15', glow: 'rgba(250,204,21,0.5)', text: '#fef9c3' },
  { id: 'paper', label: '暖石浅底', bg: '#f5f2eb', line: '#1f2937', glow: 'rgba(31,41,55,0.2)', text: '#111827' },
]

interface Props {
  year: number
  routes: PosterRouteItem[]
  totalDistanceKm: number
  totalElevationM: number
}

export function RoutePosterCanvas({ year, routes, totalDistanceKm, totalElevationM }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [mode, setMode] = useState<'matrix' | 'collage'>(() => (localStorage.getItem('labolab_poster_mode') as any) || 'matrix')
  const [paletteId, setPaletteId] = useState(() => localStorage.getItem('labolab_poster_palette') || 'cyan')
  const [transparentBg, setTransparentBg] = useState(() => localStorage.getItem('labolab_poster_transparent') === '1')
  const [watermarkText, setWatermarkText] = useState(`${year} Cycling · ${Math.round(totalDistanceKm)} km · ${Math.round(totalElevationM)} m`)
  const [watermarkSize, setWatermarkSize] = useState(() => {
    const saved = Number(localStorage.getItem('labolab_poster_wm_size'))
    return Number.isFinite(saved) && saved >= 16 && saved <= 72 ? saved : 34
  })
  const [watermarkPos, setWatermarkPos] = useState<'bottom' | 'top'>(() =>
    localStorage.getItem('labolab_poster_wm_pos') === 'top' ? 'top' : 'bottom'
  )

  useEffect(() => {
    setWatermarkText(`${year} Cycling · ${Math.round(totalDistanceKm)} km · ${Math.round(totalElevationM)} m`)
  }, [year, totalDistanceKm, totalElevationM])

  useEffect(() => {
    localStorage.setItem('labolab_poster_mode', mode)
    localStorage.setItem('labolab_poster_palette', paletteId)
    localStorage.setItem('labolab_poster_transparent', transparentBg ? '1' : '0')
    localStorage.setItem('labolab_poster_wm_size', String(watermarkSize))
    localStorage.setItem('labolab_poster_wm_pos', watermarkPos)
  }, [mode, paletteId, transparentBg, watermarkSize, watermarkPos])

  const palette = PALETTES.find((p) => p.id === paletteId) || PALETTES[0]

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 1200
    const H = mode === 'matrix' ? Math.max(760, Math.ceil(Math.max(1, routes.length) / 6) * 185 + 160) : 820
    canvas.width = W
    canvas.height = H

    ctx.clearRect(0, 0, W, H)
    if (!transparentBg) {
      ctx.fillStyle = palette.bg
      ctx.fillRect(0, 0, W, H)
    }

    const drawSingleRouteInBox = (pts: [number, number][], bx: number, by: number, bw: number, bh: number, lw: number) => {
      if (pts.length < 2) return
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
      for (const [lng, lat] of pts) {
        if (lng < minX) minX = lng
        if (lng > maxX) maxX = lng
        if (lat < minY) minY = lat
        if (lat > maxY) maxY = lat
      }
      const dx = Math.max(1e-5, maxX - minX)
      const dy = Math.max(1e-5, maxY - minY)
      const scale = Math.min(bw / dx, bh / dy)
      const ox = bx + (bw - dx * scale) / 2
      const oy = by + (bh - dy * scale) / 2

      ctx.beginPath()
      pts.forEach(([lng, lat], idx) => {
        const x = ox + (lng - minX) * scale
        const y = oy + (maxY - lat) * scale
        if (idx === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.strokeStyle = palette.line
      ctx.lineWidth = lw
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.shadowColor = palette.glow
      ctx.shadowBlur = transparentBg ? 0 : 8
      ctx.stroke()
      ctx.shadowBlur = 0
    }

    const topOffset = watermarkPos === 'top' ? 105 : 44

    if (mode === 'matrix') {
      // Chronological Route Matrix Poster
      const cols = 6
      const padX = 48
      const cellW = (W - padX * 2) / cols
      const cellH = 175
      routes.forEach((rt, idx) => {
        const col = idx % cols
        const row = Math.floor(idx / cols)
        const cx = padX + col * cellW
        const cy = topOffset + row * cellH
        drawSingleRouteInBox(rt.polyline, cx + 16, cy + 12, cellW - 32, cellH - 46, 2.4)
        ctx.fillStyle = transparentBg ? palette.line : palette.text
        ctx.globalAlpha = 0.65
        ctx.font = '11px ui-monospace, monospace'
        ctx.textAlign = 'center'
        ctx.fillText(`${rt.date.slice(5)} · ${rt.distance_km}km`, cx + cellW / 2, cy + cellH - 12)
        ctx.globalAlpha = 1
      })
    } else {
      // Multi-City / All-Route Glowing Collage Overlay
      const allPts: [number, number][] = []
      routes.forEach((r) => r.polyline.forEach((p) => allPts.push(p)))
      if (allPts.length >= 2) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
        for (const [lng, lat] of allPts) {
          if (lng < minX) minX = lng
          if (lng > maxX) maxX = lng
          if (lat < minY) minY = lat
          if (lat > maxY) maxY = lat
        }
        const dx = Math.max(1e-5, maxX - minX)
        const dy = Math.max(1e-5, maxY - minY)
        const pad = 70
        const scale = Math.min((W - pad * 2) / dx, (H - 170) / dy)
        const ox = (W - dx * scale) / 2
        const oy = (watermarkPos === 'top' ? 115 : 55) + ((H - 170) - dy * scale) / 2

        ctx.save()
        if (!transparentBg && palette.id !== 'paper') {
          ctx.globalCompositeOperation = 'lighter'
        }
        for (const rt of routes) {
          ctx.beginPath()
          rt.polyline.forEach(([lng, lat], idx) => {
            const x = ox + (lng - minX) * scale
            const y = oy + (maxY - lat) * scale
            if (idx === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          })
          ctx.strokeStyle = palette.line
          ctx.globalAlpha = 0.55
          ctx.lineWidth = 2.2
          ctx.lineCap = 'round'
          ctx.lineJoin = 'round'
          ctx.stroke()
        }
        ctx.restore()
      }
    }

    // Single-line Handwritten Watermark
    if (watermarkText.trim()) {
      ctx.save()
      ctx.fillStyle = transparentBg ? palette.line : palette.text
      ctx.font = `italic ${watermarkSize}px "Segoe Script", "Brush Script MT", "KaiTi", cursive`
      ctx.textAlign = 'center'
      const wy = watermarkPos === 'top' ? 62 : H - 36
      ctx.fillText(watermarkText, W / 2, wy)
      ctx.restore()
    }
  }, [routes, mode, palette, transparentBg, watermarkText, watermarkSize, watermarkPos])

  const handleDownload = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const url = canvas.toDataURL('image/png')
    const a = document.createElement('a')
    a.href = url
    a.download = `Labolab_${year}_${mode}${transparentBg ? '_transparent' : ''}.png`
    a.click()
  }

  return (
    <div className="space-y-3">
      {/* Unified Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#141923] p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-slate-700 bg-[#090b10] p-0.5">
            <button
              onClick={() => setMode('matrix')}
              className={`rounded px-2.5 py-1 ${mode === 'matrix' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'}`}
            >
              轨迹矩阵 (时间正序)
            </button>
            <button
              onClick={() => setMode('collage')}
              className={`rounded px-2.5 py-1 ${mode === 'collage' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'}`}
            >
              全域热力融合
            </button>
          </div>

          <div className="flex items-center gap-1">
            {PALETTES.map((p) => (
              <button
                key={p.id}
                onClick={() => setPaletteId(p.id)}
                className={`rounded-full border px-2 py-0.5 text-[11px] ${
                  paletteId === p.id ? 'border-cyan-400 bg-cyan-500/15 text-white' : 'border-slate-700 text-slate-400'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={transparentBg}
              onChange={(e) => setTransparentBg(e.target.checked)}
              className="accent-cyan-400"
            />
            透明背景 PNG
          </label>
        </div>

        <button
          onClick={handleDownload}
          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
        >
          <Download className="h-3.5 w-3.5" /> 导出高清海报 PNG
        </button>
      </div>

      {/* Handwritten Watermark Controls */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-[#0f131b] px-3 py-2 text-[11px] text-slate-300">
        <span>手写水印:</span>
        <input
          type="text"
          value={watermarkText}
          onChange={(e) => setWatermarkText(e.target.value)}
          className="min-w-[240px] flex-1 rounded border border-slate-700 bg-[#090b10] px-2 py-1 text-xs text-white"
        />
        <label className="flex items-center gap-1">
          字号
          <input
            type="range"
            min={20}
            max={56}
            value={watermarkSize}
            onChange={(e) => setWatermarkSize(Number(e.target.value))}
            className="w-20 accent-cyan-400"
          />
          <span className="font-mono w-6">{watermarkSize}</span>
        </label>
        <div className="flex rounded border border-slate-700 bg-[#090b10] p-0.5">
          <button
            onClick={() => setWatermarkPos('top')}
            className={`rounded px-2 py-0.5 ${watermarkPos === 'top' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
          >
            顶部
          </button>
          <button
            onClick={() => setWatermarkPos('bottom')}
            className={`rounded px-2 py-0.5 ${watermarkPos === 'bottom' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
          >
            底部
          </button>
        </div>
      </div>

      {/* Preview Canvas */}
      <div
        className="overflow-hidden rounded-xl border border-slate-800"
        style={{
          backgroundImage: transparentBg
            ? 'repeating-conic-gradient(#1e293b 0% 25%, #0f172a 0% 50%)'
            : undefined,
          backgroundSize: '16px 16px',
        }}
      >
        <canvas ref={canvasRef} className="w-full h-auto block" />
      </div>
    </div>
  )
}
