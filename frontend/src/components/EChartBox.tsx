import { useEffect, useMemo, useRef } from 'react'
import * as echarts from 'echarts'

interface Props {
  option: echarts.EChartsOption
  height?: number | string
  className?: string
  onChartReady?: (chart: echarts.ECharts) => void
}

const DARK_TO_LIGHT_COLOR: Record<string, string> = {
  '#0f131b': '#ffffff',
  '#090b10': '#f7f7fa',
  '#1e293b': '#e5e7eb',
  '#334155': '#d4d4d8',
  '#e2e8f0': '#18181b',
  '#cbd5e1': '#3f3f46',
  '#94a3b8': '#64748b',
  '#64748b': '#71717a',
  '#ffffff': '#18181b',
  '#22d3ee': '#fc4c02',
  '#38bdf8': '#007fb6',
  '#10b981': '#059669',
  '#f59e0b': '#d97706',
  '#f43f5e': '#e11d48',
  '#a78bfa': '#7c3aed',
}

function adaptChartValue(val: any, key?: string): any {
  if (val == null) return val
  if (typeof val === 'string') {
    const low = val.trim().toLowerCase()
    if (key === 'backgroundColor' && (low === '#0f131b' || low === '#090b10')) return '#ffffff'
    if (key === 'borderColor' && (low === '#1e293b' || low === '#334155')) return '#e4e4e7'
    if (DARK_TO_LIGHT_COLOR[low]) return DARK_TO_LIGHT_COLOR[low]
    return val
  }
  if (Array.isArray(val)) {
    return val.map((item) => adaptChartValue(item, key))
  }
  if (typeof val === 'object') {
    const out: Record<string, any> = {}
    for (const [k, v] of Object.entries(val)) {
      if (k === 'tooltip' && v && typeof v === 'object' && !Array.isArray(v)) {
        out[k] = {
          ...adaptChartValue(v, k),
          backgroundColor: '#ffffff',
          borderColor: '#e4e4e7',
          extraCssText: 'box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12); border-radius: 10px;',
          textStyle: { color: '#18181b', fontSize: 11 },
        }
      } else {
        out[k] = adaptChartValue(v, k)
      }
    }
    return out
  }
  return val
}

export function EChartBox({ option, height = 300, className = '', onChartReady }: Props) {
  const elRef = useRef<HTMLDivElement>(null)
  const instRef = useRef<echarts.ECharts | null>(null)
  const isLight =
    typeof document !== 'undefined' && document.documentElement.classList.contains('theme-strava-light')

  const themedOption = useMemo(
    () => (isLight ? (adaptChartValue(option) as echarts.EChartsOption) : option),
    [option, isLight]
  )

  useEffect(() => {
    if (!elRef.current) return
    const chart = echarts.init(elRef.current, undefined, { renderer: 'canvas' })
    instRef.current = chart
    onChartReady?.(chart)

    const ro = new ResizeObserver(() => {
      chart.resize()
    })
    ro.observe(elRef.current)

    return () => {
      ro.disconnect()
      chart.dispose()
      instRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!instRef.current) return
    instRef.current.setOption(themedOption, { notMerge: true, lazyUpdate: true })
  }, [themedOption])

  return (
    <div
      ref={elRef}
      className={`w-full ${className}`}
      style={{ height: typeof height === 'number' ? `${height}px` : height }}
    />
  )
}
