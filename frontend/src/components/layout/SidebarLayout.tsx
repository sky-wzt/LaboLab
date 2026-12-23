import { useCallback, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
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
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react'
import { api } from '@/lib/api'
import { BootSplashOverlay, LabolabWordmark } from './BootSplashOverlay'
import { useTrainerSession } from '@/features/trainer/TrainerContext'

const SYNC_RANGE_KEY = 'labolab_sync_range_days'
const SIDEBAR_COLLAPSED_KEY = 'labolab_sidebar_collapsed_v1'
const SYNC_RANGE_OPTIONS = [
  { days: 7, label: '7天' },
  { days: 30, label: '30天' },
  { days: 90, label: '90天' },
  { days: 9999, label: '全部' },
] as const

const PRIMARY_NAV_ITEMS = [
  { to: '/', label: 'Overview', cn: '总览', icon: LayoutDashboard, ready: true },
  { to: '/calendar', label: 'Calendar', cn: '日历', icon: CalendarDays, ready: true },
  { to: '/data', label: 'Data', cn: '数据', icon: Database, ready: true },
  { to: '/fitness', label: 'Fitness', cn: '体能', icon: Activity, ready: true },
  { to: '/geo', label: 'Map', cn: '地图', icon: Map, ready: true },
  { to: '/trainer', label: 'Trainer', cn: '骑行台', icon: Bluetooth, ready: true },
  { to: '/garage', label: 'Garage', cn: '车库', icon: Bike, ready: true },
  { to: '/toolbox', label: 'Toolbox', cn: '工具箱', icon: Wrench, ready: true },
]

const BOTTOM_NAV_ITEMS = [{ to: '/settings', label: 'Settings', cn: '设置', icon: Settings, ready: true }]

export function SidebarLayout() {
  const isDesktop = Boolean((window as any).labolabDesktop?.isDesktopApp)
  const location = useLocation()
  const isFullBleedPage = location.pathname === '/geo'
  const trainer = useTrainerSession()
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
    } catch {
      return false
    }
  })

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // ignore
      }
      return next
    })
  }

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
        (r.magene_activities?.ingested ?? 0) +
        (r.mywhoosh_activities?.ingested ?? 0) +
        (r.zwift_activities?.ingested ?? 0)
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

  const currentRangeLabel = SYNC_RANGE_OPTIONS.find((o) => o.days === syncRangeDays)?.label ?? '90天'

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-[#090b10] text-slate-100">
      <BootSplashOverlay visible={showBootSplash} onFinish={handleBootFinish} />
      {/* Invisible top drag strip for frameless Win11 desktop window (no visible header bar) */}
      {isDesktop && (
        <div
          className="pointer-events-auto fixed left-0 right-36 top-0 z-30 h-7 select-none"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />
      )}
      <aside
        className={`flex shrink-0 flex-col border-r border-slate-800/80 bg-[#0d1118] transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          collapsed ? 'w-16' : 'w-56'
        }`}
      >
        {/* Brand (full-height sidebar flush to top) */}
        <div
          className={`flex items-center border-b border-slate-800/60 pt-5 pb-4 ${
            collapsed ? 'justify-center px-2' : 'px-4'
          }`}
          style={isDesktop ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              id="labolab-sidebar-logo"
              src="/logo.png?v=3"
              alt="LABOLAB"
              onDoubleClick={() => setShowBootSplash(true)}
              title="双击重播开机动画"
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className={`shrink-0 cursor-pointer transition-all duration-200 ${
                collapsed ? 'h-9 w-9' : 'h-8 w-8'
              }`}
            />
            {!collapsed && (
              <div className="flex min-w-0 items-center">
                <LabolabWordmark height={23} />
              </div>
            )}
          </div>
        </div>

        {/* Top Section: Primary Workspace Navigation */}
        <nav className={`flex-1 overflow-y-auto py-3 ${collapsed ? 'px-2' : 'px-2.5'}`}>
          <div className={collapsed ? 'flex flex-col items-center gap-2' : 'space-y-0.5'}>
            {PRIMARY_NAV_ITEMS.map((item) => {
              const Icon = item.icon
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  title={collapsed ? `${item.cn} · ${item.label}` : undefined}
                  className={({ isActive }) =>
                    collapsed
                      ? `group relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                          isActive
                            ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                            : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                        }`
                      : `group flex items-center justify-between rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors ${
                          isActive
                            ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                            : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                        }`
                  }
                >
                  {collapsed ? (
                    <span className="relative flex items-center justify-center">
                      <Icon className="h-[19px] w-[19px]" />
                      {item.to === '/trainer' && trainer.anySensorActive && (
                        <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white" />
                      )}
                    </span>
                  ) : (
                    <>
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.cn}</span>
                        <span className="truncate text-[10px] font-normal tracking-wide text-slate-500">
                          {item.label}
                        </span>
                      </span>
                      {item.to === '/trainer' && trainer.anySensorActive ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-600">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          {trainer.shownPower != null ? `${trainer.shownPower}W` : trainer.liveHr != null ? `${trainer.liveHr}` : '已连'}
                        </span>
                      ) : !item.ready ? (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-mono text-slate-500">
                          v0.2
                        </span>
                      ) : null}
                    </>
                  )}
                </NavLink>
              )
            })}
          </div>
        </nav>

        {/* Bottom Section: Settings, Cloud Sync & Expand/Status */}
        <div
          className={`border-t border-slate-800/80 pt-2.5 pb-2 ${
            collapsed ? 'flex flex-col items-center gap-2 px-2' : 'space-y-2.5 px-2.5'
          }`}
        >
          <div className={collapsed ? 'flex flex-col items-center gap-2' : 'space-y-0.5'}>
            {BOTTOM_NAV_ITEMS.map((item) => {
              const Icon = item.icon
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  title={collapsed ? `${item.cn} · ${item.label}` : undefined}
                  className={({ isActive }) =>
                    collapsed
                      ? `group flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                          isActive
                            ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                            : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                        }`
                      : `group flex items-center justify-between rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors ${
                          isActive
                            ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                            : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                        }`
                  }
                >
                  {collapsed ? (
                    <Icon className="h-[19px] w-[19px]" />
                  ) : (
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.cn}</span>
                      <span className="text-[10px] font-normal tracking-wide text-slate-500">{item.label}</span>
                    </span>
                  )}
                </NavLink>
              )
            })}
          </div>

          {collapsed ? (
            <button
              type="button"
              disabled={syncMut.isPending}
              onClick={() => syncMut.mutate(syncRangeDays)}
              title={
                syncNotice
                  ? syncNotice.text
                  : `一键同步（当前范围：${currentRangeLabel}）`
              }
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30 transition hover:bg-cyan-500/25 disabled:opacity-60"
            >
              <RefreshCw className={`h-[18px] w-[18px] ${syncMut.isPending ? 'animate-spin' : ''}`} />
            </button>
          ) : (
            <div className="space-y-2 px-0.5">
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
          )}
        </div>

        <div
          className={`flex h-11 items-center border-t border-slate-800/60 text-[11px] text-slate-500 ${
            collapsed ? 'justify-center px-2' : 'justify-between px-3'
          }`}
        >
          {!collapsed && (
            <div className="flex min-w-0 items-center gap-1.5 pl-1" title="数据全部本地存储">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
              <span className="truncate font-mono text-[10px] text-slate-500">LOCAL</span>
            </div>
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? '展开侧边栏' : '收起侧边栏'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800/60 hover:text-slate-100"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>
      </aside>

      <main
        className={`min-w-0 flex-1 overflow-y-auto bg-[#090b10] ${
          isDesktop && !isFullBleedPage ? 'pt-6' : ''
        }`}
      >
        <Outlet />
      </main>
    </div>
  )
}
