import { useCallback, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { NavLink, Outlet } from 'react-router-dom'
import {
  LayoutDashboard,
  CalendarDays,
  Database,
  Activity,
  Map,
  Bluetooth,
  Bike,
  Wrench,
  Settings,
  RefreshCw,
} from 'lucide-react'
import { api } from '@/lib/api'
import { BootSplashOverlay } from './BootSplashOverlay'

const SYNC_RANGE_KEY = 'labolab_sync_range_days'
const SYNC_RANGE_OPTIONS = [
  { days: 7, label: '7天' },
  { days: 30, label: '30天' },
  { days: 90, label: '90天' },
  { days: 9999, label: '全部' },
] as const

const NAV_GROUPS = [
  {
    label: '核心分析与规划',
    items: [
      { to: '/', label: 'Overview', cn: '总览', icon: LayoutDashboard, ready: true },
      { to: '/calendar', label: 'Calendar', cn: '日历', icon: CalendarDays, ready: true },
      { to: '/data', label: 'Data', cn: '数据', icon: Database, ready: true },
      { to: '/fitness', label: 'Fitness', cn: '体能', icon: Activity, ready: true },
      { to: '/geo', label: 'Map', cn: '地图', icon: Map, ready: true },
    ],
  },
  {
    label: '硬件实操与工具',
    items: [
      { to: '/trainer', label: 'Trainer', cn: '骑行台', icon: Bluetooth, ready: false },
      { to: '/garage', label: 'Garage', cn: '车库', icon: Bike, ready: false },
      { to: '/toolbox', label: 'Toolbox', cn: '工具箱', icon: Wrench, ready: false },
    ],
  },
  {
    label: '系统底座',
    items: [{ to: '/settings', label: 'Settings', cn: '设置', icon: Settings, ready: true }],
  },
]

export function SidebarLayout() {
  const isDesktop = Boolean((window as any).labolabDesktop?.isDesktopApp)
  const [showBootSplash, setShowBootSplash] = useState(() => {
    try {
      return sessionStorage.getItem('labolab_boot_played') !== '1'
    } catch {
      return true
    }
  })

  const qc = useQueryClient()
  const [syncRangeDays, setSyncRangeDays] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SYNC_RANGE_KEY))
      return [7, 30, 90, 9999].includes(saved) ? saved : 90
    } catch {
      return 90
    }
  })
  const [syncNotice, setSyncNotice] = useState<{ text: string; ok: boolean } | null>(null)

  const selectSyncRange = (d: number) => {
    setSyncRangeDays(d)
    try {
      localStorage.setItem(SYNC_RANGE_KEY, String(d))
    } catch {
      // ignore
    }
  }

  const syncMut = useMutation({
    mutationFn: (days: number) => api.syncAll(days, days >= 365 ? 365 : Math.max(days, 90)),
    onSuccess: (r) => {
      const added =
        (r.icu_activities?.ingested ?? 0) +
        (r.igpsport_activities?.ingested ?? 0) +
        (r.magene_activities?.ingested ?? 0)
      setSyncNotice({
        ok: true,
        text: `已同步：新增 ${added} 场 · 恢复 ${r.wellness_days_synced ?? 0} 天`,
      })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
      qc.invalidateQueries({ queryKey: ['fitness-summary'] })
      qc.invalidateQueries({ queryKey: ['fitness-wellness'] })
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
      setTimeout(() => setSyncNotice(null), 5000)
    },
    onError: (e: any) => {
      setSyncNotice({ ok: false, text: `同步失败：${e.message}` })
      setTimeout(() => setSyncNotice(null), 6000)
    },
  })

  const handleBootFinish = useCallback(() => {
    try {
      sessionStorage.setItem('labolab_boot_played', '1')
    } catch {
      // ignore
    }
    setShowBootSplash(false)
  }, [])

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-[#090b10] text-slate-100">
      <BootSplashOverlay visible={showBootSplash} onFinish={handleBootFinish} />
      {/* Invisible top drag strip for frameless Win11 desktop window (no visible header bar) */}
      {isDesktop && (
        <div
          className="pointer-events-auto fixed left-0 right-36 top-0 z-30 h-5 select-none"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />
      )}
      <aside className="flex w-56 shrink-0 flex-col border-r border-slate-800/80 bg-[#0d1118]">
        {/* Brand (full-height sidebar flush to top) */}
        <div
          className="flex items-center gap-2.5 border-b border-slate-800/60 px-4 pt-5 pb-4"
          style={isDesktop ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
        >
          <img
            id="labolab-sidebar-logo"
            src="/logo.png"
            alt="Labolab"
            onDoubleClick={() => setShowBootSplash(true)}
            title="双击重播开机动画"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            className="h-8 w-8 cursor-pointer rounded-lg ring-1 ring-cyan-400/30 transition-opacity duration-200"
          />
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">Labolab</div>
            <div className="text-[10px] font-mono text-slate-400">v0.1.6 · Local Lab</div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      className={({ isActive }) =>
                        `group flex items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
                          isActive
                            ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                            : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                        }`
                      }
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.cn}</span>
                        <span className="text-[10px] text-slate-500">{item.label}</span>
                      </span>
                      {!item.ready && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-mono text-slate-500">
                          v0.2
                        </span>
                      )}
                    </NavLink>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Global Cloud Sync Box */}
        <div className="border-t border-slate-800/80 px-3 py-2.5 space-y-2">
          <div className="grid grid-cols-4 gap-0.5 rounded-lg border border-slate-800 bg-[#090b10] p-0.5 text-[10px]">
            {SYNC_RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.days}
                type="button"
                disabled={syncMut.isPending}
                onClick={() => selectSyncRange(opt.days)}
                className={`rounded py-1 text-center transition ${
                  syncRangeDays === opt.days
                    ? 'bg-slate-800 font-medium text-cyan-300'
                    : 'text-slate-500 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={syncMut.isPending}
            onClick={() => syncMut.mutate(syncRangeDays)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-500/15 py-1.5 text-xs font-medium text-cyan-300 ring-1 ring-cyan-500/30 transition hover:bg-cyan-500/25 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncMut.isPending ? 'animate-spin' : ''}`} />
            {syncMut.isPending ? '同步中...' : '一键同步'}
          </button>
          {syncNotice && (
            <div
              className={`truncate text-[10px] ${syncNotice.ok ? 'text-emerald-300' : 'text-rose-300'}`}
              title={syncNotice.text}
            >
              {syncNotice.text}
            </div>
          )}
        </div>

        <div className="border-t border-slate-800/80 px-4 py-2.5 text-[11px] text-slate-500">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span>Local-First · 数据本地归档</span>
          </div>
        </div>
      </aside>

      <main className={`flex-1 overflow-y-auto bg-[#090b10] ${isDesktop ? 'pt-3' : ''}`}>
        <Outlet />
      </main>
    </div>
  )
}
