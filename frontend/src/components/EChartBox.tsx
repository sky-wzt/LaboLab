import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'

interface Props {
  option: echarts.EChartsOption
  height?: number | string
  className?: string
  onChartReady?: (chart: echarts.ECharts) => void
}

export function EChartBox({ option, height = 300, className = '', onChartReady }: Props) {
  const elRef = useRef<HTMLDivElement>(null)
  const instRef = useRef<echarts.ECharts | null>(null)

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
    instRef.current.setOption(option, { notMerge: true, lazyUpdate: true })
  }, [option])

  return (
    <div
      ref={elRef}
      className={`w-full ${className}`}
      style={{ height: typeof height === 'number' ? `${height}px` : height }}
    />
  )
}
