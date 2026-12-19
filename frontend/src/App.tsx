import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SidebarLayout } from './components/layout/SidebarLayout'
import { OverviewPage } from './features/overview/OverviewPage'
import { CalendarPage } from './features/calendar/CalendarPage'
import { DataListPage } from './features/data/DataListPage'
import { ActivityLabPage } from './features/data/ActivityLabPage'
import { FitnessPage } from './features/fitness/FitnessPage'
import { GeoPage } from './features/geo/GeoPage'
import { SettingsPage } from './features/settings/SettingsPage'
import { ComingSoonPage } from './features/ComingSoonPage'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, retry: 1 },
  },
})

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<SidebarLayout />}>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/data" element={<DataListPage />} />
            <Route path="/data/:id" element={<ActivityLabPage />} />
            <Route path="/fitness" element={<FitnessPage />} />
            <Route path="/geo" element={<GeoPage />} />
            <Route
              path="/trainer"
              element={
                <ComingSoonPage
                  moduleName="06 · Trainer"
                  title="智能骑行台蓝牙控台 (Web Bluetooth)"
                  description="支持桌面端 Chrome/Edge 原生直连 FTMS/CPS/HRS 传感器、PowerMatch 功率匹配、战斗机式 ERG HUD 及练完直存入库。"
                />
              }
            />
            <Route
              path="/garage"
              element={
                <ComingSoonPage
                  moduleName="07 · Garage"
                  title="电子车库与零件寿命追踪"
                  description="基于服役区间动态聚合引擎，精准追踪链条、外胎、刹车片与功率计电池的里程与使用小时寿命预警。"
                />
              }
            />
            <Route
              path="/toolbox"
              element={
                <ComingSoonPage
                  moduleName="08 · Toolbox"
                  title="模块化骑行工具箱"
                  description="内置齿比速度矩阵、胎压推荐器、爬坡功率模拟器、碳水补给计算器与 .fit 底层诊断修复工具。"
                />
              }
            />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

export default App
