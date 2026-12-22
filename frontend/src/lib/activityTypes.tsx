import type { CSSProperties } from 'react'

export interface ActivityTypeMeta {
  value: string
  label: string
  shortLabel: string
  sportType: string
  accent: string
  bg: string
  border: string
  text: string
}

export const CYCLING_SUBTYPE_LIST: ActivityTypeMeta[] = [
  {
    value: 'road_cycling',
    label: '公路骑行',
    shortLabel: '公路',
    sportType: 'cycling',
    accent: '#FC4C02',
    bg: 'rgba(252, 76, 2, 0.10)',
    border: 'rgba(252, 76, 2, 0.28)',
    text: '#C2410C',
  },
  {
    value: 'mountain_biking',
    label: '山地骑行',
    shortLabel: '山地',
    sportType: 'cycling',
    accent: '#15803D',
    bg: 'rgba(21, 128, 61, 0.10)',
    border: 'rgba(21, 128, 61, 0.28)',
    text: '#166534',
  },
  {
    value: 'gravel_cycling',
    label: '砾石骑行',
    shortLabel: '砾石',
    sportType: 'cycling',
    accent: '#B45309',
    bg: 'rgba(180, 83, 9, 0.10)',
    border: 'rgba(180, 83, 9, 0.28)',
    text: '#92400E',
  },
  {
    value: 'indoor_trainer',
    label: '骑行台训练',
    shortLabel: '骑行台',
    sportType: 'cycling',
    accent: '#7C3AED',
    bg: 'rgba(124, 58, 237, 0.10)',
    border: 'rgba(124, 58, 237, 0.28)',
    text: '#6D28D9',
  },
  {
    value: 'virtual_ride',
    label: '虚拟骑行',
    shortLabel: '虚拟',
    sportType: 'cycling',
    accent: '#0284C7',
    bg: 'rgba(2, 132, 199, 0.10)',
    border: 'rgba(2, 132, 199, 0.28)',
    text: '#0369A1',
  },
  {
    value: 'tt_triathlon',
    label: '计时赛 / 铁三',
    shortLabel: 'TT/铁三',
    sportType: 'cycling',
    accent: '#DC2626',
    bg: 'rgba(220, 38, 38, 0.10)',
    border: 'rgba(220, 38, 38, 0.28)',
    text: '#B91C1C',
  },
  {
    value: 'commute_cycling',
    label: '通勤骑行',
    shortLabel: '通勤',
    sportType: 'cycling',
    accent: '#0D9488',
    bg: 'rgba(13, 148, 136, 0.10)',
    border: 'rgba(13, 148, 136, 0.28)',
    text: '#0F766E',
  },
  {
    value: 'ebike_ride',
    label: '电助力骑行',
    shortLabel: '电助力',
    sportType: 'cycling',
    accent: '#2563EB',
    bg: 'rgba(37, 99, 235, 0.10)',
    border: 'rgba(37, 99, 235, 0.28)',
    text: '#1D4ED8',
  },
  {
    value: 'outdoor_cycling',
    label: '户外骑行',
    shortLabel: '户外',
    sportType: 'cycling',
    accent: '#475569',
    bg: 'rgba(71, 85, 105, 0.10)',
    border: 'rgba(71, 85, 105, 0.24)',
    text: '#334155',
  },
]

export const OTHER_SPORT_TYPE_LIST: ActivityTypeMeta[] = [
  {
    value: 'running',
    label: '跑步',
    shortLabel: '跑步',
    sportType: 'running',
    accent: '#E11D48',
    bg: 'rgba(225, 29, 72, 0.10)',
    border: 'rgba(225, 29, 72, 0.26)',
    text: '#BE123C',
  },
  {
    value: 'swimming',
    label: '游泳',
    shortLabel: '游泳',
    sportType: 'swimming',
    accent: '#0891B2',
    bg: 'rgba(8, 145, 178, 0.10)',
    border: 'rgba(8, 145, 178, 0.26)',
    text: '#0E7490',
  },
  {
    value: 'hiking',
    label: '登山',
    shortLabel: '登山',
    sportType: 'hiking',
    accent: '#4D7C0F',
    bg: 'rgba(77, 124, 15, 0.10)',
    border: 'rgba(77, 124, 15, 0.26)',
    text: '#3F6212',
  },
  {
    value: 'walking',
    label: '徒步/步行',
    shortLabel: '步行',
    sportType: 'walking',
    accent: '#059669',
    bg: 'rgba(5, 150, 105, 0.10)',
    border: 'rgba(5, 150, 105, 0.26)',
    text: '#047857',
  },
  {
    value: 'strength',
    label: '力量训练',
    shortLabel: '力量',
    sportType: 'strength',
    accent: '#9333EA',
    bg: 'rgba(147, 51, 234, 0.10)',
    border: 'rgba(147, 51, 234, 0.26)',
    text: '#7E22CE',
  },
  {
    value: 'other',
    label: '其他运动',
    shortLabel: '其他',
    sportType: 'other',
    accent: '#64748B',
    bg: 'rgba(100, 116, 139, 0.10)',
    border: 'rgba(100, 116, 139, 0.24)',
    text: '#475569',
  },
]

const ALL_LIST = [...CYCLING_SUBTYPE_LIST, ...OTHER_SPORT_TYPE_LIST]

export const ACTIVITY_TYPE_MAP: Record<string, ActivityTypeMeta> = Object.fromEntries(
  ALL_LIST.map((m) => [m.value, m])
)

// Normalize legacy aliases like indoor_cycling -> indoor_trainer
export function normalizeActivityType(activityType?: string | null, sportType?: string | null): string {
  const raw = (activityType || '').trim().toLowerCase()
  if (raw === 'indoor_cycling') return 'indoor_trainer'
  if (raw && ACTIVITY_TYPE_MAP[raw]) return raw
  const sp = (sportType || '').trim().toLowerCase()
  if (sp === 'cycling') return 'outdoor_cycling'
  if (sp && ACTIVITY_TYPE_MAP[sp]) return sp
  return 'other'
}

export function getActivityTypeMeta(activityType?: string | null, sportType?: string | null): ActivityTypeMeta {
  const key = normalizeActivityType(activityType, sportType)
  return ACTIVITY_TYPE_MAP[key] || ACTIVITY_TYPE_MAP.other
}

export function ActivityTypeBadge({
  activityType,
  sportType,
  compact = false,
}: {
  activityType?: string | null
  sportType?: string | null
  compact?: boolean
}) {
  const meta = getActivityTypeMeta(activityType, sportType)
  const style: CSSProperties = {
    backgroundColor: meta.bg,
    borderColor: meta.border,
    color: meta.text,
  }
  return (
    <span
      style={style}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border font-sans font-medium leading-none ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
      }`}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: meta.accent }}
      />
      {compact ? meta.shortLabel : meta.label}
    </span>
  )
}
