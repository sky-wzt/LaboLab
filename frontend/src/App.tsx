import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SidebarLayout } from './components/layout/SidebarLayout'
import { OverviewPage } from './features/overview/OverviewPage'
import { CalendarPage } from './features/calendar/CalendarPage'
import { DataListPage } from './features/data/DataListPage'
import { ActivityLabPage } from './features/data/ActivityLabPage'
import { FitnessPage } from './features/fitness/FitnessPage'
import { GeoPage } from './features/geo/GeoPage'
import { TrainerPage } from './features/trainer/TrainerPage'
import { TrainerSessionProvider } from './features/trainer/TrainerContext'
import { GaragePage } from './features/garage/GaragePage'
import { ToolboxPage } from './features/toolbox/ToolboxPage'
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
      <TrainerSessionProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<SidebarLayout />}>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/data" element={<DataListPage />} />
              <Route path="/data/:id" element={<ActivityLabPage />} />
              <Route path="/fitness" element={<FitnessPage />} />
              <Route path="/geo" element={<GeoPage />} />
              <Route path="/workouts" element={<Navigate to="/trainer?tab=workouts" replace />} />
              <Route path="/trainer" element={<TrainerPage />} />
              <Route path="/garage" element={<GaragePage />} />
              <Route path="/toolbox" element={<ToolboxPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </TrainerSessionProvider>
    </QueryClientProvider>
  )
}

export default App
