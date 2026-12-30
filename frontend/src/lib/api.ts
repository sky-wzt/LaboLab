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
  merged_from_json?: string | null
  linked_calendar_id?: number | null
  linked_planned_tss?: number | null
  skyline?: Array<{ pct: number; zone: number }>
}

export interface ActivityDetail extends ActivitySummary {
  merged_from?: {
    source_ids: number[]
    primary_id: number
    channels: Record<string, number>
    sources: Array<{ id: number; title: string; device: string }>
    merged_at: string
  } | null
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
  item_type: 'workout' | 'race' | 'note' | 'block' | 'sick' | 'injured' | 'holiday' | 'season' | 'target'
  title: string
  description: string | null
  dsl_text: string | null
  steps: { version: number; steps: any[] } | null
  planned_duration_sec: number
  planned_np: number | null
  planned_if: number | null
  planned_tss: number
  distance_target_km?: number | null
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
  target_duration_sec?: number
  target_tss?: number
  target_distance_km?: number
  zone_secs?: number[]
  tid?: {
    tid_type: string
    polarization_index: number | null
    s1_pct: number
    s2_pct: number
    s3_pct: number
  }
}

export interface GarageComponent {
  id: number
  bike_id: number
  slot_name: string
  brand_model: string
  track_mode: 'distance' | 'hours'
  threshold_value: number
  initial_offset: number
  status: 'active' | 'retired'
  installed_date: string
  retired_date: string | null
  notes: string | null
  used_km: number
  used_hours: number
  used_value: number
  remaining_value: number
  wear_pct: number
  health: 'good' | 'warn' | 'critical'
  ride_count: number
}

export interface GarageBike {
  id: number
  name: string
  bike_type: string
  weight_kg: number
  is_default: number
  is_retired: number
  initial_distance_m: number
  total_distance_km: number
  total_hours: number
  ride_count: number
  warn_count: number
  critical_count: number
  components: GarageComponent[]
  retired_components: GarageComponent[]
}

export const api = {
  getOverview: (period = 'week', sportScope = 'cycling') =>
    request<any>(`/api/overview/summary?period=${period}&sport_scope=${sportScope}`),

  listActivities: (params?: {
    sport_type?: string
    activity_type?: string
    year?: string
    device?: string
    search?: string
  }) => {
    const q = new URLSearchParams()
    if (params?.sport_type) q.set('sport_type', params.sport_type)
    if (params?.activity_type) q.set('activity_type', params.activity_type)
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
        activity_types: Array<{ value: string; count: number }>
      }
    }>(`/api/activities?${q.toString()}`)
  },

  reclassifyActivities: () =>
    request<{ status: string; total: number; updated: number; breakdown: Record<string, number> }>(
      '/api/activities/reclassify',
      { method: 'POST' }
    ),

  getOverlapPairs: (windowMin?: number) =>
    request<{
      count: number
      window_min: number
      pairs: Array<{
        pair_key: string
        diff_sec: number
        activity_a: {
          id: number
          title: string
          device_name: string
          sport_type: string
          activity_type: string
          start_time: string
          moving_time_sec: number
          distance_m: number
          elevation_gain_m: number
          avg_power: number | null
          normalized_power: number | null
          avg_hr: number | null
          avg_cadence: number | null
          tss: number | null
          has_gps: boolean
          has_power: boolean
          has_hr: boolean
          has_cadence: boolean
          has_parquet: boolean
        }
        activity_b: {
          id: number
          title: string
          device_name: string
          sport_type: string
          activity_type: string
          start_time: string
          moving_time_sec: number
          distance_m: number
          elevation_gain_m: number
          avg_power: number | null
          normalized_power: number | null
          avg_hr: number | null
          avg_cadence: number | null
          tss: number | null
          has_gps: boolean
          has_power: boolean
          has_hr: boolean
          has_cadence: boolean
          has_parquet: boolean
        }
        recommended: {
          primary_id: number
          gps_source: number
          power_source: number
          hr_source: number
          cadence_source: number
          altitude_source: number
          title: string
          activity_type: string
        }
      }>
    }>(`/api/activities/overlaps${windowMin ? `?window_min=${windowMin}` : ''}`),

  mergeActivities: (body: {
    activity_a_id: number
    activity_b_id: number
    primary_id?: number
    gps_source?: number
    power_source?: number
    hr_source?: number
    cadence_source?: number
    altitude_source?: number
    title?: string
    activity_type?: string
  }) =>
    request<{ status: string; activity_id: number; title: string; source_ids: number[]; device_name: string }>(
      '/api/activities/merge',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    ),

  batchMergeActivities: (body?: { pairs?: number[][]; window_min?: number }) =>
    request<{
      status: string
      merged_count: number
      skipped_count: number
      merged_activity_ids: number[]
      errors: string[]
    }>('/api/activities/merge-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    }),

  unmergeActivity: (id: number) =>
    request<{ status: string; restored_ids: number[] }>(`/api/activities/${id}/unmerge`, {
      method: 'POST',
    }),

  recordTrainerSession: (body: {
    title?: string
    device_name?: string
    activity_type?: string
    start_time?: string
    samples: Array<{
      elapsed_sec: number
      power?: number | null
      heart_rate?: number | null
      cadence?: number | null
      speed_mps?: number | null
      distance_m?: number | null
    }>
  }) =>
    request<{
      status: string
      activity_id: number
      title: string
      tss: number | null
      normalized_power: number | null
      avg_hr: number | null
    }>('/api/activities/record-trainer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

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

  // 07 · Garage
  listGarageBikes: () => request<{ bikes: GarageBike[] }>('/api/garage/bikes'),

  createGarageBike: (body: {
    name: string
    bike_type?: string
    weight_kg?: number
    is_default?: boolean
    initial_distance_km?: number
    seed_default_components?: boolean
  }) =>
    request<GarageBike>('/api/garage/bikes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  patchGarageBike: (
    bikeId: number,
    body: { name?: string; weight_kg?: number; is_default?: boolean; initial_distance_km?: number }
  ) =>
    request<GarageBike>(`/api/garage/bikes/${bikeId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  patchGarageComponent: (
    compId: number,
    body: {
      brand_model?: string
      threshold_value?: number
      initial_offset?: number
      installed_date?: string
      notes?: string
    }
  ) =>
    request<any>(`/api/garage/components/${compId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  replaceGarageComponent: (
    compId: number,
    body: { brand_model?: string; threshold_value?: number; installed_date?: string; notes?: string }
  ) =>
    request<any>(`/api/garage/components/${compId}/replace`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  // 08 · Toolbox FIT Doctor & Route Combiner
  inspectFitFile: async (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<any>('/api/toolbox/fit-doctor', {
      method: 'POST',
      body: fd,
    })
  },

  combineRoutes: async (
    files: File[],
    opts: { title: string; mode: 'stitch_continuous' | 'preserve_time'; action: 'preview' | 'export_gpx' | 'ingest' }
  ) => {
    const fd = new FormData()
    files.forEach((f) => fd.append('files', f))
    fd.append('title', opts.title)
    fd.append('mode', opts.mode)
    fd.append('action', opts.action)
    if (opts.action === 'export_gpx') {
      const res = await fetch('/api/toolbox/route-combine', { method: 'POST', body: fd })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || `HTTP ${res.status}`)
      }
      return res.blob()
    }
    return request<any>('/api/toolbox/route-combine', { method: 'POST', body: fd })
  },

  toggleGcj02: (id: number, coordMode: 'wgs84' | 'gcj02_to_wgs84' | 'wgs84_to_gcj02') =>
    request<any>(`/api/activities/${id}/gcj02`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coord_mode: coordMode }),
    }),

  patchActivity: (id: number, body: { title?: string; activity_type?: string; gear_bike_id?: number }) =>
    request<any>(`/api/activities/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  deleteActivity: (id: number) =>
    request<any>(`/api/activities/${id}`, { method: 'DELETE' }),

  batchActivities: (body: { ids: number[]; action: 'delete' | 'set_type'; activity_type?: string }) =>
    request<{ status: string; affected: number }>('/api/activities/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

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

  pullIcuWorkouts: () =>
    request<{
      status: string
      total_remote: number
      imported: number
      updated: number
      skipped: number
    }>('/api/integrations/icu/pull-workouts', { method: 'POST' }),

  pushWorkoutToIcu: (body: {
    title: string
    dsl_text: string
    target: 'calendar' | 'library'
    target_date?: string
    workout_type?: string
  }) =>
    request<{
      status: string
      target: string
      target_date?: string
      icu_id: any
      title: string
    }>('/api/integrations/icu/push-workout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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
  saveMyWhooshCreds: (body: {
    auth_mode: 'password' | 'token' | 'local_dir'
    username?: string
    password?: string
    web_token?: string
    local_dir?: string
  }) =>
    request<any>('/api/integrations/mywhoosh', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  testMyWhoosh: () => request<any>('/api/integrations/mywhoosh/test', { method: 'POST' }),
  syncMyWhoosh: (oldest?: string, newest?: string) =>
    request<any>('/api/integrations/mywhoosh/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldest, newest }),
    }),
  saveZwiftCreds: (body: {
    auth_mode: 'password' | 'local_dir'
    username?: string
    password?: string
    local_dir?: string
  }) =>
    request<any>('/api/integrations/zwift', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  testZwift: () => request<any>('/api/integrations/zwift/test', { method: 'POST' }),
  syncZwift: (oldest?: string, newest?: string) =>
    request<any>('/api/integrations/zwift/sync', {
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

  // v0.2.0 Intervals.icu-grade deep analytics & tools
  getActivityAnalysisV2: (id: number, excludeWarmupPct = 0) =>
    request<any>(`/api/activities/${id}/analysis?exclude_warmup_pct=${excludeWarmupPct}`),

  saveActivityIntervals: (
    id: number,
    body: {
      intervals?: Array<{ index?: number; type: string; label: string; start_sec: number; end_sec: number }>
      reset?: boolean
    }
  ) =>
    request<any>(`/api/activities/${id}/intervals`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  cleanActivity: (
    id: number,
    body: {
      fix_power_spikes?: boolean
      max_power_w?: number
      fix_hr_spikes?: boolean
      max_hr_bpm?: number
      ignore_parts?: Array<{ start_sec: number; end_sec: number; channels: string[] }>
      crop_start_sec?: number
      crop_end_sec?: number
    }
  ) =>
    request<any>(`/api/activities/${id}/clean`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  extractWorkoutFromActivity: (id: number, body?: { title?: string; category?: string }) =>
    request<any>(`/api/activities/${id}/extract-workout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    }),

  getMultiPeriodPowerCurves: (preloadKj = 0, scope: 'all' | 'indoor' | 'outdoor' = 'all') =>
    request<any>(`/api/fitness/power-curves?preload_kj=${preloadKj}&scope=${scope}`),

  saveWellnessCheckin: (
    day: string,
    body: {
      weight_kg?: number
      resting_hr?: number
      hrv_ms?: number
      sleep_score?: number
      soreness?: number
      fatigue?: number
      stress_avg?: number
      mood?: number
      motivation?: number
      hydration?: number
      notes?: string
      push_icu?: boolean
    }
  ) =>
    request<any>(`/api/fitness/wellness/${day}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  getSeasons: () => request<{ seasons: Array<{ name: string; start: string; end: string }> }>('/api/settings/seasons'),

  saveSeasons: (seasons: Array<{ name: string; start: string; end: string }>) =>
    request<any>('/api/settings/seasons', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seasons }),
    }),

  getTotals: (params?: { start?: string; end?: string; scope?: 'all' | 'indoor' | 'outdoor'; sport_scope?: 'cycling' | 'all' }) => {
    const q = new URLSearchParams()
    if (params?.start) q.set('start', params.start)
    if (params?.end) q.set('end', params.end)
    if (params?.scope) q.set('scope', params.scope)
    if (params?.sport_scope) q.set('sport_scope', params.sport_scope)
    return request<any>(`/api/analytics/totals?${q.toString()}`)
  },

  comparePeriods: (params: {
    start_a: string
    end_a: string
    start_b: string
    end_b: string
    label_a?: string
    label_b?: string
  }) => {
    const q = new URLSearchParams({
      start_a: params.start_a,
      end_a: params.end_a,
      start_b: params.start_b,
      end_b: params.end_b,
      label_a: params.label_a || '周期 A',
      label_b: params.label_b || '周期 B',
    })
    return request<any>(`/api/analytics/compare-periods?${q.toString()}`)
  },

  compareActivities: (activityIds: number[], axis: 'time' | 'distance' = 'time') =>
    request<any>('/api/analytics/compare-activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activity_ids: activityIds, axis }),
    }),
}
