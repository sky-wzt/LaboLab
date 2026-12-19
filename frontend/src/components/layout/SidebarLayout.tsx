import { useCallback, useState } from 'react'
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
} from 'lucide-react'
import { BootSplashOverlay } from './BootSplashOverlay'

const NAV_GROUPS = [
  {
    label: '核心分析与规划',
    items: [
      { to: '/', label: 'Overview', cn: '总览', icon: LayoutDashboard, ready: true },
      { to: '/calendar', label: 'Calendar', cn: '日历', icon: CalendarDays, ready: true },
      { to: '/data', label: 'Data', cn: '数据', icon: Database, ready: true },
      { to: '/fitness', label: 'Fitness', cn: '体能', icon: Activity, ready: true },
      { to: '/geo', label: 'Geo', cn: '地理', icon: Map, ready: true },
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

  const handleBootFinish = useCallback(() => {
    try {
      sessionStorage.setItem('labolab_boot_played', '1')
    } catch {
      // ignore
    }
    setShowBootSplash(false)
  }, [])

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#090b10] text-slate-100">
      <BootSplashOverlay visible={showBootSplash} onFinish={handleBootFinish} />
      {isDesktop && (
        <div
          className="flex h-[34px] shrink-0 items-center border-b border-slate-800/80 bg-[#0d1118] px-4 text-[11px] font-medium text-slate-400 select-none"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        >
          <span className="font-mono text-cyan-400 mr-2">●</span>
          <span>Labolab — Your Cycling Data Laboratory</span>
        </div>
      )}
      <div className="flex flex-1 overflow-hidden">
      <aside className="flex w-56 shrink-0 flex-col border-r border-slate-800/80 bg-[#0d1118]">
        {/* Brand */}
        <div
          className="flex items-center gap-2.5 border-b border-slate-800/80 px-4 py-4 cursor-pointer"
          onDoubleClick={() => setShowBootSplash(true)}
          title="双击重播开机动画"
        >
          <img
            id="labolab-sidebar-logo"
            src="/logo.png"
            alt="Labolab"
            className="h-8 w-8 rounded-lg ring-1 ring-cyan-400/30 transition-opacity duration-200"
          />
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">Labolab</div>
            <div className="text-[10px] font-mono text-slate-400">v0.1.3 · Local Lab</div>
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

        <div className="border-t border-slate-800/80 px-4 py-3 text-[11px] text-slate-500">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span>Local-First · 数据本地归档</span>
          </div>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto bg-[#090b10]">
        <Outlet />
      </main>
      </div>
    </div>
  )
}
