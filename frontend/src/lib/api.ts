async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const data = await res.json()
      msg = data.detail || data.message || msg
    } catch {
      // ignore
    }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

export interface ActivitySummary {
  id: number
  title: string
  sport_type: string
  activity_type: string
  device_name: string | null
  coord_corrected: number
  coord_mode?: 'wgs84' | 'gcj02_to_wgs84' | 'wgs84_to_gcj02'
  external_icu_id?: string | null
  start_time: string
  elapsed_time_sec: number
  moving_time_sec: number
  distance_m: number
  elevation_gain_m: number
  avg_speed_mps: number
  avg_power: number | null
  normalized_power: number | null
  max_power: number | null
  intensity_factor: number | null
  tss: number | null
  tss_source: 'power' | 'hr' | 'none'
  variability_index: number | null
  efficiency_factor: number | null
  aerobic_decoupling_pct: number | null
  avg_hr: number | null
  max_hr: number | null
  avg_cadence: number | null
  calories_kj: number | null
  ftp_snapshot: number | null
  weight_snapshot: number | null
  bike_name?: string | null
  linked_calendar_id?: number | null
  linked_planned_tss?: number | null
}

export interface ActivityDetail extends ActivitySummary {
  simplified_polyline: [number, number][]
  mmp: Record<string, number>
  zones: { power: number[]; hr: number[] }
  climbs: Array<{
    id: number
    start_sec: number
    end_sec: number
    distance_m: number
    elevation_gain_m: number
    avg_grade_pct: number
    max_grade_pct: number
    avg_power: number | null
    w_per_kg: number | null
    vam: number
    avg_hr: number | null
  }>
}

export interface WorkoutBlockPreview {
  start_sec: number
  end_sec: number
  duration_sec: number
  kind: 'steady' | 'ramp' | 'freeride'
  watts_start: number
  watts_end: number
  pct_start: number
  pct_end: number
  cadence_low?: number | null
  cadence_high?: number | null
  cue?: string | null
}

export interface WorkoutTemplate {
  id: number
  title: string
  category: string
  is_builtin: number
  dsl_text: string
  steps: { version: number; steps: any[] }
  duration_sec: number
  estimated_np: number
  estimated_if: number
  estimated_tss: number
}

export interface CalendarItem {
  id: number
  target_date: string
  end_date: string | null
  item_type: 'workout' | 'race' | 'note' | 'block'
  title: string
  description: string | null
  dsl_text: string | null
  steps: { version: number; steps: any[] } | null
  planned_duration_sec: number
  planned_np: number | null
  planned_if: number | null
  planned_tss: number
  linked_activity_id: number | null
  linked_activity: ActivitySummary | null
  compliance_pct: number | null
  compliance_status: 'green' | 'yellow' | 'red' | null
  race_priority: string | null
  note_tag: string | null
  block_color: string | null
}

export interface WeeklyRollup {
  week_start: string
  week_end: string
  planned_duration_sec: number
  actual_duration_sec: number
  planned_tss: number
  actual_tss: number
  actual_distance_km: number
  actual_elevation_m: number
  ctl_end: number
  ramp_rate: number
  ramp_warning: boolean
}

export const api = {
  getOverview: (period = 'week', sportScope = 'cycling') =>
    request<any>(`/api/overview/summary?period=${period}&sport_scope=${sportScope}`),

  listActivities: (params?: { sport_type?: string; year?: string; device?: string; search?: string }) => {
    const q = new URLSearchParams()
    if (params?.sport_type) q.set('sport_type', params.sport_type)
    if (params?.year) q.set('year', params.year)
    if (params?.device) q.set('device', params.device)
    if (params?.search) q.set('search', params.search)
    return request<{
      activities: ActivitySummary[]
      overlap_alerts: any[]
      facets?: {
        years: Array<{ value: string; count: number }>
        devices: Array<{ value: string; count: number }>
        sport_types: Array<{ value: string; count: number }>
      }
    }>(`/api/activities?${q.toString()}`)
  },

  uploadActivities: async (files: File[], forceGcj02?: boolean) => {
    const fd = new FormData()
    files.forEach((f) => fd.append('files', f))
    const q = forceGcj02 !== undefined ? `?force_gcj02=${forceGcj02}` : ''
    return request<{ results: any[] }>(`/api/activities/upload${q}`, {
      method: 'POST',
      body: fd,
    })
  },

  getActivity: (id: number) => request<ActivityDetail>(`/api/activities/${id}`),

  getStreams: (id: number, smooth = 3) =>
    request<{ count: number; total_1hz_points: number; streams: Record<string, (number | null)[]> }>(
      `/api/activities/${id}/streams?max_points=1500&power_smooth=${smooth}`
    ),

  getSlice: (id: number, startSec: number, endSec: number) =>
    request<any>(`/api/activities/${id}/slice?start_sec=${startSec}&end_sec=${endSec}`),

  getActivityAnalysis: (id: number) => request<any>(`/api/activities/${id}/analysis`),

  getFitnessSummary: (days = 90, sportScope = 'cycling', eftpMinDuration?: number) => {
    const q = new URLSearchParams({ days: String(days), sport_scope: sportScope })
    if (eftpMinDuration != null) q.set('eftp_min_duration', String(eftpMinDuration))
    return request<any>(`/api/fitness/summary?${q.toString()}`)
  },

  getFitnessWellness: (days = 90) =>
    request<any>(`/api/fitness/wellness?days=${days}`),

  getGeoRoutes: (year = 'all') =>
    request<any>(`/api/geo/routes?year=${year}`),

  getGeoClimbs: (sortBy = 'vam', limit = 100) =>
    request<any>(`/api/geo/climbs?sort_by=${sortBy}&limit=${limit}`),

  getAnnualReport: (year: number) =>
    request<any>(`/api/geo/annual-report?year=${year}`),

  toggleGcj02: (id: number, coordMode: 'wgs84' | 'gcj02_to_wgs84' | 'wgs84_to_gcj02') =>
    request<any>(`/api/activities/${id}/gcj02`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coord_mode: coordMode }),
    }),

  patchActivity: (id: number, body: { title?: string }) =>
    request<any>(`/api/activities/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  deleteActivity: (id: number) =>
    request<any>(`/api/activities/${id}`, { method: 'DELETE' }),

  // Calendar & Workouts
  getCalendarRange: (start: string, end: string, sportScope = 'cycling') =>
    request<{
      items: CalendarItem[]
      unlinked_activities: ActivitySummary[]
      weekly_rollups: WeeklyRollup[]
    }>(`/api/calendar/range?start=${start}&end=${end}&sport_scope=${sportScope}`),

  createCalendarItem: (body: any) =>
    request<{ id: number; planned_tss: number }>('/api/calendar/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  patchCalendarItem: (id: number, body: any) =>
    request<any>(`/api/calendar/items/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  deleteCalendarItem: (id: number) =>
    request<any>(`/api/calendar/items/${id}`, { method: 'DELETE' }),

  pairCalendarItem: (itemId: number, activityId: number) =>
    request<any>(`/api/calendar/items/${itemId}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activity_id: activityId }),
    }),

  unpairCalendarItem: (itemId: number) =>
    request<any>(`/api/calendar/items/${itemId}/pair`, { method: 'DELETE' }),

  copyWeek: (body: { source_week_start: string; target_week_start: string; intensity_scale: number }) =>
    request<any>('/api/calendar/weeks/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  clearWeekUnlinked: (weekStart: string) =>
    request<any>(`/api/calendar/weeks/${weekStart}/unlinked`, { method: 'DELETE' }),

  listWorkouts: (category = 'all', search = '') => {
    const q = new URLSearchParams()
    if (category !== 'all') q.set('category', category)
    if (search) q.set('search', search)
    return request<WorkoutTemplate[]>(`/api/workouts?${q.toString()}`)
  },

  createWorkout: (body: { title: string; category: string; dsl_text: string }) =>
    request<any>('/api/workouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  deleteWorkout: (id: number) =>
    request<any>(`/api/workouts/${id}`, { method: 'DELETE' }),

  parseDsl: (dsl_text: string, target_date?: string) =>
    request<{
      steps_json: any
      formatted_dsl: string
      errors: Array<{ line: number; message: string }>
      ftp_w: number
      duration_sec: number
      estimated_np: number
      estimated_if: number
      estimated_tss: number
      blocks: WorkoutBlockPreview[]
    }>('/api/workouts/parse-dsl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dsl_text, target_date }),
    }),

  exportWorkout: async (format: 'fit' | 'zwo', body: any, filename: string) => {
    const res = await fetch(`/api/workouts/export/${format}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) throw new Error('导出失败')
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${filename}.${format}`
    a.click()
    URL.revokeObjectURL(url)
  },

  // Settings
  listProfiles: () => request<any[]>('/api/settings/profiles'),
  upsertProfile: (body: any) =>
    request<any>('/api/settings/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  deleteProfile: (id: number) =>
    request<any>(`/api/settings/profiles/${id}`, { method: 'DELETE' }),
  getSystemSettings: () => request<any>('/api/settings/system'),
  patchSystemSettings: (settings: Record<string, any>) =>
    request<any>('/api/settings/system', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings }),
    }),

  // Cloud Integrations (Garmin Personal API + Intervals.icu)
  getIntegrationStatus: () => request<any>('/api/integrations/status'),
  saveGarminCreds: (body: { region: 'cn' | 'global'; personal_api_key: string }) =>
    request<any>('/api/integrations/garmin', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  saveIcuCreds: (body: { athlete_id: string; api_key: string }) =>
    request<any>('/api/integrations/icu', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  testGarmin: () => request<any>('/api/integrations/garmin/test', { method: 'POST' }),
  testIcu: () => request<any>('/api/integrations/icu/test', { method: 'POST' }),
  syncAll: (activity_days = 3650, wellness_days = 365) =>
    request<any>('/api/integrations/sync-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activity_days, wellness_days }),
    }),
  syncIcuActivities: (oldest?: string, newest?: string) =>
    request<any>('/api/integrations/icu/sync-activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldest, newest }),
    }),
  syncIcuCalendar: (oldest?: string, newest?: string) =>
    request<any>('/api/integrations/icu/sync-calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldest, newest }),
    }),
  saveIgpsportCreds: (body: {
    region: 'cn' | 'en'
    auth_mode: 'password' | 'token'
    username?: string
    password?: string
    bearer_token?: string
  }) =>
    request<any>('/api/integrations/igpsport', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  testIgpsport: () => request<any>('/api/integrations/igpsport/test', { method: 'POST' }),
  syncIgpsport: (oldest?: string, newest?: string) =>
    request<any>('/api/integrations/igpsport/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldest, newest }),
    }),
  saveMageneCreds: (body: {
    auth_mode: 'password' | 'cookie'
    username?: string
    password?: string
    cookie?: string
  }) =>
    request<any>('/api/integrations/magene', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  testMagene: () => request<any>('/api/integrations/magene/test', { method: 'POST' }),
  syncMagene: (oldest?: string, newest?: string) =>
    request<any>('/api/integrations/magene/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldest, newest }),
    }),
  editIcuActivity: (
    id: number,
    body: { name?: string; feel?: number; rpe?: number; description?: string }
  ) =>
    request<any>(`/api/integrations/icu/activity/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
}
