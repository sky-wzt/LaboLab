import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Plus,
  Trash2,
  Save,
  HardDrive,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  ChevronDown,
  Activity,
  SlidersHorizontal,
  DownloadCloud,
  BookOpen,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatBytes, toIsoDate } from '@/lib/format'
import { RELEASE_NOTES } from '@/data/releaseNotes'
import { CLOUD_PLATFORM_GUIDES, USER_GUIDE_SECTIONS } from '@/data/userGuide'

type SectionKey = 'cloud' | 'profile' | 'ingestion' | 'storage' | 'update'
type CloudSourceKey = 'garmin' | 'icu' | 'igpsport' | 'magene' | 'mywhoosh' | 'zwift'
const SETTINGS_OPEN_KEY = 'labolab_settings_active_section_v1'
const VALID_SECTIONS = new Set<string>(['cloud', 'profile', 'ingestion', 'storage', 'update'])

function GarminIcon() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-sky-500/15 text-sky-400">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="currentColor">
        <path d="M8 2.2 14 13H2L8 2.2Z" />
      </svg>
    </span>
  )
}

function IcuIcon() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-cyan-500/15 text-cyan-300">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="1.5,10 4.5,10 6.5,4 9.5,12 11.5,7.5 14.5,7.5" />
      </svg>
    </span>
  )
}

function IgpIcon() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-400">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="8" cy="8" r="5.5" />
        <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
      </svg>
    </span>
  )
}

function MageneIcon() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-orange-500/15 text-orange-400">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 12.5V4l5.5 5 5.5-5v8.5" />
      </svg>
    </span>
  )
}

function MyWhooshIcon() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-fuchsia-500/15 text-fuchsia-400">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 4.5l2.6 7 3.4-5.2 3.4 5.2L14 4.5" />
      </svg>
    </span>
  )
}

function ZwiftIcon() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#FC4C02]/15 text-[#FC4C02]">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.5 4h9l-9 8h9" />
      </svg>
    </span>
  )
}

function loadActiveSection(): SectionKey | null {
  try {
    const raw = localStorage.getItem(SETTINGS_OPEN_KEY)
    if (raw === '') return null
    if (raw && VALID_SECTIONS.has(raw)) return raw as SectionKey
    return 'cloud'
  } catch {
    return 'cloud'
  }
}

export function SettingsPage() {
  const qc = useQueryClient()
  const { data: profiles } = useQuery({ queryKey: ['profiles'], queryFn: api.listProfiles })
  const { data: sys } = useQuery({ queryKey: ['system-settings'], queryFn: api.getSystemSettings })
  const { data: intStatus } = useQuery({ queryKey: ['integrations-status'], queryFn: api.getIntegrationStatus })
  const { data: seasonsData } = useQuery({ queryKey: ['seasons'], queryFn: api.getSeasons })
  const [seasonsDraft, setSeasonsDraft] = useState<Array<{ name: string; start: string; end: string }>>([])
  useEffect(() => {
    if (seasonsData?.seasons) setSeasonsDraft(seasonsData.seasons)
  }, [seasonsData])
  const saveSeasonsMut = useMutation({
    mutationFn: () => api.saveSeasons(seasonsDraft),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['seasons'] })
      qc.invalidateQueries({ queryKey: ['power-curves'] })
      setSavedNotice('赛季配置已保存')
      setTimeout(() => setSavedNotice(null), 2500)
    },
  })

  const [garminRegion, setGarminRegion] = useState<'cn' | 'global'>('cn')
  const [garminKey, setGarminKey] = useState('')
  const [icuAthleteId, setIcuAthleteId] = useState('')
  const [icuKey, setIcuKey] = useState('')
  const [igpRegion, setIgpRegion] = useState<'cn' | 'en'>('cn')
  const [igpAuthMode, setIgpAuthMode] = useState<'password' | 'token'>('password')
  const [igpUsername, setIgpUsername] = useState('')
  const [igpPassword, setIgpPassword] = useState('')
  const [igpToken, setIgpToken] = useState('')
  const [mageneAuthMode, setMageneAuthMode] = useState<'password' | 'cookie'>('password')
  const [mageneUsername, setMageneUsername] = useState('')
  const [magenePassword, setMagenePassword] = useState('')
  const [mageneCookie, setMageneCookie] = useState('')
  const [mwAuthMode, setMwAuthMode] = useState<'password' | 'token' | 'local_dir'>('password')
  const [mwUsername, setMwUsername] = useState('')
  const [mwPassword, setMwPassword] = useState('')
  const [mwToken, setMwToken] = useState('')
  const [mwLocalDir, setMwLocalDir] = useState('')
  const [zwAuthMode, setZwAuthMode] = useState<'password' | 'local_dir'>('password')
  const [zwUsername, setZwUsername] = useState('')
  const [zwPassword, setZwPassword] = useState('')
  const [zwLocalDir, setZwLocalDir] = useState('')
  const [cloudMsg, setCloudMsg] = useState<string | null>(null)
  const [cloudErr, setCloudErr] = useState<string | null>(null)

  useEffect(() => {
    if (intStatus) {
      setGarminRegion(intStatus.garmin?.region === 'global' ? 'global' : 'cn')
      setIcuAthleteId(intStatus.icu?.athlete_id || '')
      setIgpRegion(intStatus.igpsport?.region === 'en' ? 'en' : 'cn')
      setIgpAuthMode(intStatus.igpsport?.auth_mode === 'token' ? 'token' : 'password')
      setIgpUsername(intStatus.igpsport?.username || '')
      setMageneAuthMode(intStatus.magene?.auth_mode === 'cookie' ? 'cookie' : 'password')
      setMageneUsername(intStatus.magene?.username || '')
      setMwAuthMode(
        intStatus.mywhoosh?.auth_mode === 'token' || intStatus.mywhoosh?.auth_mode === 'local_dir'
          ? intStatus.mywhoosh.auth_mode
          : 'password'
      )
      setMwUsername(intStatus.mywhoosh?.username || '')
      setMwLocalDir(intStatus.mywhoosh?.local_dir || '')
      setZwAuthMode(intStatus.zwift?.auth_mode === 'local_dir' ? 'local_dir' : 'password')
      setZwUsername(intStatus.zwift?.username || '')
      setZwLocalDir(intStatus.zwift?.local_dir || '')
    }
  }, [intStatus])

  const saveGarminMut = useMutation({
    mutationFn: () => api.saveGarminCreds({ region: garminRegion, personal_api_key: garminKey }),
    onSuccess: () => {
      setGarminKey('')
      setCloudErr(null)
      setCloudMsg('Garmin Personal API Key 已使用 AES-256-GCM 加密保存')
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const testGarminMut = useMutation({
    mutationFn: api.testGarmin,
    onSuccess: (r) => {
      setCloudErr(null)
      setCloudMsg(`Garmin (${r.region === 'cn' ? '中国区' : '国际区'}) 连接成功，JWT 令牌已安全缓存`)
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const saveIcuMut = useMutation({
    mutationFn: () => api.saveIcuCreds({ athlete_id: icuAthleteId, api_key: icuKey }),
    onSuccess: () => {
      setIcuKey('')
      setCloudErr(null)
      setCloudMsg('Intervals.icu 凭证已使用 AES-256-GCM 加密保存')
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const testIcuMut = useMutation({
    mutationFn: api.testIcu,
    onSuccess: (r) => {
      setCloudErr(null)
      setCloudMsg(`Intervals.icu 连接成功：${r.name} (${r.athlete_id})`)
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const saveIgpMut = useMutation({
    mutationFn: () =>
      api.saveIgpsportCreds({
        region: igpRegion,
        auth_mode: igpAuthMode,
        username: igpUsername,
        password: igpPassword,
        bearer_token: igpToken,
      }),
    onSuccess: () => {
      setIgpPassword('')
      setIgpToken('')
      setCloudErr(null)
      setCloudMsg('iGPSPORT（迹驰）凭证已使用 AES-256-GCM 加密保存')
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const testIgpMut = useMutation({
    mutationFn: api.testIgpsport,
    onSuccess: (r) => {
      if (r.ok) {
        setCloudErr(null)
        setCloudMsg(r.message)
      } else {
        setCloudErr(r.message || 'iGPSPORT 连接失败')
      }
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const syncIgpMut = useMutation({
    mutationFn: () => api.syncIgpsport('2018-01-01'),
    onSuccess: (r) => {
      setCloudErr(r.errors?.length ? r.errors.join(' | ') : null)
      setCloudMsg(
        `iGPSPORT 同步完成：云端 ${r.total_remote ?? 0} 条，新增 ${r.ingested ?? 0} 条，去重跳过 ${r.duplicates ?? 0} 条`
      )
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const saveMageneMut = useMutation({
    mutationFn: () =>
      api.saveMageneCreds({
        auth_mode: mageneAuthMode,
        username: mageneUsername,
        password: magenePassword,
        cookie: mageneCookie,
      }),
    onSuccess: () => {
      setMagenePassword('')
      setMageneCookie('')
      setCloudErr(null)
      setCloudMsg('迈金（顽鹿运动）凭证已使用 AES-256-GCM 加密保存')
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const testMageneMut = useMutation({
    mutationFn: api.testMagene,
    onSuccess: (r) => {
      if (r.ok) {
        setCloudErr(null)
        setCloudMsg(r.message)
      } else {
        setCloudErr(r.message || '迈金连接失败')
      }
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const syncMageneMut = useMutation({
    mutationFn: () => api.syncMagene('2018-01-01'),
    onSuccess: (r) => {
      setCloudErr(r.errors?.length ? r.errors.join(' | ') : null)
      setCloudMsg(
        `迈金同步完成：云端 ${r.total_remote ?? 0} 条，新增 ${r.ingested ?? 0} 条，去重跳过 ${r.duplicates ?? 0} 条`
      )
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const saveMyWhooshMut = useMutation({
    mutationFn: () =>
      api.saveMyWhooshCreds({
        auth_mode: mwAuthMode,
        username: mwUsername,
        password: mwPassword,
        web_token: mwToken,
        local_dir: mwLocalDir,
      }),
    onSuccess: () => {
      setMwPassword('')
      setMwToken('')
      setCloudErr(null)
      setCloudMsg('MyWhoosh 凭证已使用 AES-256-GCM 加密保存')
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const testMyWhooshMut = useMutation({
    mutationFn: api.testMyWhoosh,
    onSuccess: (r) => {
      if (r.ok) {
        setCloudErr(null)
        setCloudMsg(`MyWhoosh 连接成功：检测到 ${r.total_activities ?? 0} 条虚拟骑行活动`)
      } else {
        setCloudErr(r.error || 'MyWhoosh 连接失败')
      }
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const syncMyWhooshMut = useMutation({
    mutationFn: () => api.syncMyWhoosh('2020-01-01'),
    onSuccess: (r) => {
      setCloudErr(r.errors?.length ? r.errors.join(' | ') : null)
      setCloudMsg(
        `MyWhoosh 同步完成：云端 ${r.total_remote ?? 0} 条，新增 ${r.ingested ?? 0} 条，去重跳过 ${r.duplicates ?? 0} 条`
      )
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const saveZwiftMut = useMutation({
    mutationFn: () =>
      api.saveZwiftCreds({
        auth_mode: zwAuthMode,
        username: zwUsername,
        password: zwPassword,
        local_dir: zwLocalDir,
      }),
    onSuccess: () => {
      setZwPassword('')
      setCloudErr(null)
      setCloudMsg('Zwift 凭证已使用 AES-256-GCM 加密保存')
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const testZwiftMut = useMutation({
    mutationFn: api.testZwift,
    onSuccess: (r) => {
      if (r.ok) {
        setCloudErr(null)
        const who = r.athlete_name ? ` (${r.athlete_name})` : ''
        const extra = r.total_activities != null ? `，发现 ${r.total_activities} 个本地 .fit 文件` : ''
        setCloudMsg(`Zwift 连接成功${who}${extra}`)
      } else {
        setCloudErr(r.error || 'Zwift 连接失败')
      }
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const syncZwiftMut = useMutation({
    mutationFn: () => api.syncZwift('2018-01-01'),
    onSuccess: (r) => {
      setCloudErr(r.errors?.length ? r.errors.join(' | ') : null)
      setCloudMsg(
        `Zwift 同步完成：云端 ${r.total_remote ?? 0} 条，新增 ${r.ingested ?? 0} 条，去重跳过 ${r.duplicates ?? 0} 条`
      )
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const syncAllMut = useMutation({
    mutationFn: (days: number) => api.syncAll(days, days >= 365 ? 365 : Math.max(days, 90)),
    onSuccess: (r) => {
      setCloudErr(r.errors?.length ? r.errors.join(' | ') : null)
      const act = r.icu_activities
      const igp = r.igpsport_activities
      const mg = r.magene_activities
      const mw = r.mywhoosh_activities
      const zw = r.zwift_activities
      const cal = r.icu_calendar
      const igpPart = igp ? `，iGPSPORT 新增 ${igp.ingested ?? 0}（去重 ${igp.duplicates ?? 0}）` : ''
      const mgPart = mg ? `，迈金新增 ${mg.ingested ?? 0}（去重 ${mg.duplicates ?? 0}）` : ''
      const mwPart = mw ? `，MyWhoosh 新增 ${mw.ingested ?? 0}（去重 ${mw.duplicates ?? 0}）` : ''
      const zwPart = zw ? `，Zwift 新增 ${zw.ingested ?? 0}（去重 ${zw.duplicates ?? 0}）` : ''
      setCloudMsg(
        `同步完成：ICU 新增活动 ${act?.ingested ?? 0}（去重 ${act?.duplicates ?? 0}）${igpPart}${mgPart}${mwPart}${zwPart}，新增日历 ${cal?.imported ?? 0}，恢复数据 ${r.wellness_days_synced ?? 0} 天`
      )
      qc.invalidateQueries({ queryKey: ['integrations-status'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
    },
    onError: (e: any) => setCloudErr(e.message),
  })

  const [form, setForm] = useState({
    effective_date: toIsoDate(new Date()),
    weight_kg: '68',
    ftp_w: '250',
    indoor_ftp_w: '',
    cp_w: '250',
    w_prime_j: '20000',
    max_hr: '190',
    lthr: '172',
    rhr: '52',
  })

  const [whitelistText, setWhitelistText] = useState('')
  const [tolerancePct, setTolerancePct] = useState('3')
  const [rampMode, setRampMode] = useState('split_steps')
  const [savedNotice, setSavedNotice] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<SectionKey | null>(() => loadActiveSection())
  const [activeCloudSource, setActiveCloudSource] = useState<CloudSourceKey | null>(null)
  const [showAllChangelog, setShowAllChangelog] = useState(false)
  const [showUserGuide, setShowUserGuide] = useState(false)
  const [syncRangeDays, setSyncRangeDays] = useState<number>(() => {
    const saved = Number(localStorage.getItem('labolab_sync_range_days'))
    return [7, 30, 90, 9999].includes(saved) ? saved : 90
  })

  const selectSyncRange = (d: number) => {
    setSyncRangeDays(d)
    try {
      localStorage.setItem('labolab_sync_range_days', String(d))
    } catch {
      // ignore
    }
  }

  const toggleCloudSource = (src: CloudSourceKey) => {
    setActiveCloudSource((prev) => (prev === src ? null : src))
  }

  const toggleSection = (key: SectionKey) => {
    setActiveSection((prev) => {
      const next = prev === key ? null : key
      try {
        localStorage.setItem(SETTINGS_OPEN_KEY, next ?? '')
      } catch {
        // ignore
      }
      return next
    })
  }

  const desktopUpdater = (window as any).labolabDesktop?.updater
  const [upd, setUpd] = useState<any>({
    status: 'idle',
    currentVersion: '0.2.1',
    progress: 0,
    message: '',
  })

  useEffect(() => {
    if (!desktopUpdater) return
    desktopUpdater.getState().then((s: any) => s && setUpd(s)).catch(() => {})
    const off = desktopUpdater.onStatus((s: any) => setUpd(s))
    return () => off && off()
  }, [desktopUpdater])

  useEffect(() => {
    if (sys?.settings) {
      try {
        const wl = JSON.parse(sys.settings.gcj02_whitelist || '[]')
        setWhitelistText(Array.isArray(wl) ? wl.join(', ') : '')
      } catch {
        setWhitelistText('')
      }
      setTolerancePct(sys.settings.fit_export_tolerance_pct || '3')
      setRampMode(sys.settings.fit_export_ramp_mode || 'split_steps')
    }
  }, [sys])

  const upsertMut = useMutation({
    mutationFn: () =>
      api.upsertProfile({
        effective_date: form.effective_date,
        weight_kg: Number(form.weight_kg),
        ftp_w: Number(form.ftp_w),
        indoor_ftp_w: form.indoor_ftp_w ? Number(form.indoor_ftp_w) : undefined,
        cp_w: Number(form.cp_w || form.ftp_w),
        w_prime_j: Number(form.w_prime_j),
        max_hr: Number(form.max_hr),
        lthr: Number(form.lthr),
        rhr: Number(form.rhr),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profiles'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
    },
  })

  const delMut = useMutation({
    mutationFn: (id: number) => api.deleteProfile(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profiles'] }),
  })

  const saveSysMut = useMutation({
    mutationFn: () =>
      api.patchSystemSettings({
        gcj02_whitelist: whitelistText
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean),
        fit_export_tolerance_pct: tolerancePct,
        fit_export_ramp_mode: rampMode,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['system-settings'] })
      setSavedNotice('系统策略已保存')
      setTimeout(() => setSavedNotice(null), 2500)
    },
  })

  const latestProfile = profiles?.[0]

  return (
    <div className="w-full space-y-3 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
        <div>
          <h1 className="text-xl font-semibold text-white">设置</h1>
        </div>
        {activeSection && (
          <button
            type="button"
            onClick={() => {
              setActiveSection(null)
              try {
                localStorage.setItem(SETTINGS_OPEN_KEY, '')
              } catch {
                // ignore
              }
            }}
            className="rounded-lg border border-slate-800 bg-[#0f131b] px-3 py-1.5 text-xs text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-300"
          >
            全部收起
          </button>
        )}
      </div>

      {/* 1. Cloud Sync */}
      <section className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0f131b]">
        <button
          type="button"
          onClick={() => toggleSection('cloud')}
          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-800/30"
        >
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
            <div className="text-sm font-semibold text-white">云端同步</div>
          </div>
          <ChevronDown
            className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${activeSection === 'cloud' ? 'rotate-180' : ''}`}
          />
        </button>

        {activeSection === 'cloud' && (
          <div className="space-y-3 border-t border-slate-800/80 p-5">
            <div className="flex flex-wrap items-center justify-end">
              <div className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#090b10] p-0.5">
                {[
                  { days: 7, label: '7天' },
                  { days: 30, label: '30天' },
                  { days: 90, label: '90天' },
                  { days: 9999, label: '全部' },
                ].map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    disabled={syncAllMut.isPending}
                    onClick={() => selectSyncRange(opt.days)}
                    className={`rounded-md px-2 py-1 text-[11px] transition ${
                      syncRangeDays === opt.days
                        ? 'bg-slate-800 font-medium text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                <button
                  disabled={syncAllMut.isPending}
                  onClick={() => syncAllMut.mutate(syncRangeDays)}
                  className="ml-0.5 inline-flex items-center gap-1.5 rounded-md bg-cyan-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncAllMut.isPending ? 'animate-spin' : ''}`} />
                  {syncAllMut.isPending ? '同步中...' : '一键同步'}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {/* Garmin Connect */}
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#141923]">
                <button
                  type="button"
                  onClick={() => toggleCloudSource('garmin')}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-2.5">
                    <GarminIcon />
                    <span className="text-xs font-semibold text-white">Garmin Connect</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[10px] ${
                        intStatus?.garmin?.configured
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {intStatus?.garmin?.configured ? '已连接' : '未连接'}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${activeCloudSource === 'garmin' ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>
                {activeCloudSource === 'garmin' && (
                  <div className="space-y-3 border-t border-slate-800/80 p-4">
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <label className="col-span-1 text-[11px] text-slate-400">
                        服务器区域
                        <select
                          value={garminRegion}
                          onChange={(e) => setGarminRegion(e.target.value as 'cn' | 'global')}
                          className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-white"
                        >
                          <option value="cn">中国区 (garmin.cn)</option>
                          <option value="global">国际区 (garmin.com)</option>
                        </select>
                      </label>
                      <label className="col-span-2 text-[11px] text-slate-400">
                        Personal API Key
                        <input
                          type="password"
                          placeholder={intStatus?.garmin?.configured ? '已加密保存（留空保持不变）' : '粘贴 Garmin Personal API Key'}
                          value={garminKey}
                          onChange={(e) => setGarminKey(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => saveGarminMut.mutate()}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-700"
                      >
                        加密保存
                      </button>
                      <button
                        disabled={testGarminMut.isPending}
                        onClick={() => testGarminMut.mutate()}
                        className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-cyan-300 hover:border-cyan-400"
                      >
                        {testGarminMut.isPending ? '测试中...' : '测试连接'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Intervals.icu */}
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#141923]">
                <button
                  type="button"
                  onClick={() => toggleCloudSource('icu')}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-2.5">
                    <IcuIcon />
                    <span className="text-xs font-semibold text-white">Intervals.icu</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[10px] ${
                        intStatus?.icu?.configured
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {intStatus?.icu?.configured ? '已连接' : '未连接'}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${activeCloudSource === 'icu' ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>
                {activeCloudSource === 'icu' && (
                  <div className="space-y-3 border-t border-slate-800/80 p-4">
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <label className="col-span-1 text-[11px] text-slate-400">
                        Athlete ID
                        <input
                          type="text"
                          placeholder="如 i12345"
                          value={icuAthleteId}
                          onChange={(e) => setIcuAthleteId(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1.5 font-mono text-xs text-white"
                        />
                      </label>
                      <label className="col-span-2 text-[11px] text-slate-400">
                        API Key
                        <input
                          type="password"
                          placeholder={intStatus?.icu?.configured ? '已加密保存（留空保持不变）' : '粘贴 Intervals.icu API Key'}
                          value={icuKey}
                          onChange={(e) => setIcuKey(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => saveIcuMut.mutate()}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-700"
                      >
                        加密保存
                      </button>
                      <button
                        disabled={testIcuMut.isPending}
                        onClick={() => testIcuMut.mutate()}
                        className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-cyan-300 hover:border-cyan-400"
                      >
                        {testIcuMut.isPending ? '测试中...' : '测试连接'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* iGPSPORT */}
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#141923]">
                <button
                  type="button"
                  onClick={() => toggleCloudSource('igpsport')}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-2.5">
                    <IgpIcon />
                    <span className="text-xs font-semibold text-white">iGPSPORT</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[10px] ${
                        intStatus?.igpsport?.configured
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {intStatus?.igpsport?.configured ? '已连接' : '未连接'}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${activeCloudSource === 'igpsport' ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>
                {activeCloudSource === 'igpsport' && (
                  <div className="space-y-3 border-t border-slate-800/80 p-4">
                    <div className="grid gap-2 text-xs sm:grid-cols-12">
                      <label className="sm:col-span-3 text-[11px] text-slate-400">
                        服务器区域
                        <select
                          value={igpRegion}
                          onChange={(e) => setIgpRegion(e.target.value as 'cn' | 'en')}
                          className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-white"
                        >
                          <option value="cn">中国大陆 (zh.igpsport.com)</option>
                          <option value="en">国际区 (en.igpsport.com)</option>
                        </select>
                      </label>

                      <label className="sm:col-span-3 text-[11px] text-slate-400">
                        认证方式
                        <select
                          value={igpAuthMode}
                          onChange={(e) => setIgpAuthMode(e.target.value as 'password' | 'token')}
                          className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-white"
                        >
                          <option value="password">账号密码直连</option>
                          <option value="token">网页 Bearer Token</option>
                        </select>
                      </label>

                      {igpAuthMode === 'password' ? (
                        <>
                          <label className="sm:col-span-3 text-[11px] text-slate-400">
                            手机号 / 邮箱
                            <input
                              type="text"
                              placeholder="迹驰 App 登录账号"
                              value={igpUsername}
                              onChange={(e) => setIgpUsername(e.target.value)}
                              className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                            />
                          </label>
                          <label className="sm:col-span-3 text-[11px] text-slate-400">
                            登录密码
                            <input
                              type="password"
                              placeholder={intStatus?.igpsport?.configured ? '已加密保存（留空不变）' : '输入登录密码'}
                              value={igpPassword}
                              onChange={(e) => setIgpPassword(e.target.value)}
                              className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                            />
                          </label>
                        </>
                      ) : (
                        <label className="sm:col-span-6 text-[11px] text-slate-400">
                          Bearer Token（登录 app.zh.igpsport.com → F12 网络请求复制 Authorization）
                          <input
                            type="password"
                            placeholder={intStatus?.igpsport?.configured ? '已加密保存（留空不变）' : '粘贴 Bearer JWT Token'}
                            value={igpToken}
                            onChange={(e) => setIgpToken(e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                          />
                        </label>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => saveIgpMut.mutate()}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-700"
                      >
                        加密保存
                      </button>
                      <button
                        disabled={testIgpMut.isPending}
                        onClick={() => testIgpMut.mutate()}
                        className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-cyan-300 hover:border-cyan-400"
                      >
                        {testIgpMut.isPending ? '测试中...' : '测试连接'}
                      </button>
                      <button
                        disabled={syncIgpMut.isPending}
                        onClick={() => syncIgpMut.mutate()}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-60"
                      >
                        <RefreshCw className={`h-3 w-3 ${syncIgpMut.isPending ? 'animate-spin' : ''}`} />
                        {syncIgpMut.isPending ? '同步中...' : '立即同步 iGPSPORT 全历史'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Magene (迈金 / 顽鹿运动) */}
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#141923]">
                <button
                  type="button"
                  onClick={() => toggleCloudSource('magene')}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-2.5">
                    <MageneIcon />
                    <span className="text-xs font-semibold text-white">迈金 Magene</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[10px] ${
                        intStatus?.magene?.configured
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {intStatus?.magene?.configured ? '已连接' : '未连接'}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${activeCloudSource === 'magene' ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>
                {activeCloudSource === 'magene' && (
                  <div className="space-y-3 border-t border-slate-800/80 p-4">
                    <div className="grid gap-2 text-xs sm:grid-cols-12">
                      <label className="sm:col-span-4 text-[11px] text-slate-400">
                        认证方式（顽鹿运动 u.onelap.cn）
                        <select
                          value={mageneAuthMode}
                          onChange={(e) => setMageneAuthMode(e.target.value as 'password' | 'cookie')}
                          className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-white"
                        >
                          <option value="password">账号密码直连</option>
                          <option value="cookie">网页 Cookie</option>
                        </select>
                      </label>

                      {mageneAuthMode === 'password' ? (
                        <>
                          <label className="sm:col-span-4 text-[11px] text-slate-400">
                            手机号 / 邮箱
                            <input
                              type="text"
                              placeholder="顽鹿运动登录账号"
                              value={mageneUsername}
                              onChange={(e) => setMageneUsername(e.target.value)}
                              className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                            />
                          </label>
                          <label className="sm:col-span-4 text-[11px] text-slate-400">
                            登录密码
                            <input
                              type="password"
                              placeholder={intStatus?.magene?.configured ? '已加密保存（留空不变）' : '输入登录密码'}
                              value={magenePassword}
                              onChange={(e) => setMagenePassword(e.target.value)}
                              className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                            />
                          </label>
                        </>
                      ) : (
                        <label className="sm:col-span-8 text-[11px] text-slate-400">
                          网页 Cookie（登录 u.onelap.cn → F12 网络请求复制请求头 Cookie）
                          <input
                            type="password"
                            placeholder={intStatus?.magene?.configured ? '已加密保存（留空不变）' : '粘贴 u.onelap.cn Cookie'}
                            value={mageneCookie}
                            onChange={(e) => setMageneCookie(e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                          />
                        </label>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => saveMageneMut.mutate()}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-700"
                      >
                        加密保存
                      </button>
                      <button
                        disabled={testMageneMut.isPending}
                        onClick={() => testMageneMut.mutate()}
                        className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-cyan-300 hover:border-cyan-400"
                      >
                        {testMageneMut.isPending ? '测试中...' : '测试连接'}
                      </button>
                      <button
                        disabled={syncMageneMut.isPending}
                        onClick={() => syncMageneMut.mutate()}
                        className="inline-flex items-center gap-1 rounded-md border border-orange-500/40 bg-orange-500/10 px-3 py-1.5 text-xs text-orange-300 hover:bg-orange-500/20 disabled:opacity-60"
                      >
                        <RefreshCw className={`h-3 w-3 ${syncMageneMut.isPending ? 'animate-spin' : ''}`} />
                        {syncMageneMut.isPending ? '同步中...' : '立即同步迈金全历史'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* MyWhoosh Virtual Cycling */}
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#141923]">
                <button
                  type="button"
                  onClick={() => toggleCloudSource('mywhoosh')}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-2.5">
                    <MyWhooshIcon />
                    <span className="text-xs font-semibold text-white">MyWhoosh</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[10px] ${
                        intStatus?.mywhoosh?.configured
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {intStatus?.mywhoosh?.configured ? '已连接' : '未连接'}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${activeCloudSource === 'mywhoosh' ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>
                {activeCloudSource === 'mywhoosh' && (
                  <div className="space-y-3 border-t border-slate-800/80 p-4">
                    <div className="grid gap-2 text-xs sm:grid-cols-12">
                      <label className="sm:col-span-4 text-[11px] text-slate-400">
                        同步方式
                        <select
                          value={mwAuthMode}
                          onChange={(e) => setMwAuthMode(e.target.value as 'password' | 'token' | 'local_dir')}
                          className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-white"
                        >
                          <option value="password">邮箱密码云端直连</option>
                          <option value="token">网页 Web Token（event.mywhoosh.com）</option>
                          <option value="local_dir">本机 .fit 目录扫盘</option>
                        </select>
                      </label>

                      {mwAuthMode === 'password' ? (
                        <>
                          <label className="sm:col-span-4 text-[11px] text-slate-400">
                            MyWhoosh 邮箱
                            <input
                              type="email"
                              placeholder="登录邮箱"
                              value={mwUsername}
                              onChange={(e) => setMwUsername(e.target.value)}
                              className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                            />
                          </label>
                          <label className="sm:col-span-4 text-[11px] text-slate-400">
                            登录密码
                            <input
                              type="password"
                              placeholder={intStatus?.mywhoosh?.configured ? '已加密保存（留空不变）' : '输入登录密码'}
                              value={mwPassword}
                              onChange={(e) => setMwPassword(e.target.value)}
                              className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                            />
                          </label>
                        </>
                      ) : mwAuthMode === 'token' ? (
                        <label className="sm:col-span-8 text-[11px] text-slate-400">
                          Web Token（登录 event.mywhoosh.com → F12 控制台输入 localStorage.getItem('webToken') 复制）
                          <input
                            type="password"
                            placeholder={intStatus?.mywhoosh?.configured ? '已加密保存（留空不变）' : '粘贴 webToken'}
                            value={mwToken}
                            onChange={(e) => setMwToken(e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                          />
                        </label>
                      ) : (
                        <label className="sm:col-span-8 text-[11px] text-slate-400">
                          本地 .fit 目录路径（留空则自动探测 Windows MyWhoosh 安装目录）
                          <input
                            type="text"
                            placeholder="留空自动探测，或填写自定义 .fit 目录路径"
                            value={mwLocalDir}
                            onChange={(e) => setMwLocalDir(e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                          />
                        </label>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => saveMyWhooshMut.mutate()}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-700"
                      >
                        加密保存
                      </button>
                      <button
                        disabled={testMyWhooshMut.isPending}
                        onClick={() => testMyWhooshMut.mutate()}
                        className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-cyan-300 hover:border-cyan-400"
                      >
                        {testMyWhooshMut.isPending ? '测试中...' : '测试连接'}
                      </button>
                      <button
                        disabled={syncMyWhooshMut.isPending}
                        onClick={() => syncMyWhooshMut.mutate()}
                        className="inline-flex items-center gap-1 rounded-md border border-fuchsia-500/40 bg-fuchsia-500/10 px-3 py-1.5 text-xs text-fuchsia-300 hover:bg-fuchsia-500/20 disabled:opacity-60"
                      >
                        <RefreshCw className={`h-3 w-3 ${syncMyWhooshMut.isPending ? 'animate-spin' : ''}`} />
                        {syncMyWhooshMut.isPending ? '同步中...' : '立即同步 MyWhoosh'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Zwift Virtual Cycling */}
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#141923]">
                <button
                  type="button"
                  onClick={() => toggleCloudSource('zwift')}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-2.5">
                    <ZwiftIcon />
                    <span className="text-xs font-semibold text-white">Zwift</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[10px] ${
                        intStatus?.zwift?.configured
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {intStatus?.zwift?.configured ? '已连接' : '未连接'}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${activeCloudSource === 'zwift' ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>
                {activeCloudSource === 'zwift' && (
                  <div className="space-y-3 border-t border-slate-800/80 p-4">
                    <div className="grid gap-2 text-xs sm:grid-cols-12">
                      <label className="sm:col-span-4 text-[11px] text-slate-400">
                        同步方式
                        <select
                          value={zwAuthMode}
                          onChange={(e) => setZwAuthMode(e.target.value as 'password' | 'local_dir')}
                          className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-white"
                        >
                          <option value="password">Zwift 账号云端直连</option>
                          <option value="local_dir">本机 Documents/Zwift/Activities 扫盘</option>
                        </select>
                      </label>

                      {zwAuthMode === 'password' ? (
                        <>
                          <label className="sm:col-span-4 text-[11px] text-slate-400">
                            Zwift 邮箱
                            <input
                              type="email"
                              placeholder="Zwift 登录邮箱"
                              value={zwUsername}
                              onChange={(e) => setZwUsername(e.target.value)}
                              className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                            />
                          </label>
                          <label className="sm:col-span-4 text-[11px] text-slate-400">
                            登录密码
                            <input
                              type="password"
                              placeholder={intStatus?.zwift?.configured ? '已加密保存（留空不变）' : '输入登录密码'}
                              value={zwPassword}
                              onChange={(e) => setZwPassword(e.target.value)}
                              className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                            />
                          </label>
                        </>
                      ) : (
                        <label className="sm:col-span-8 text-[11px] text-slate-400">
                          本地 Activities 目录（留空自动探测 Documents\Zwift\Activities）
                          <input
                            type="text"
                            placeholder="留空自动探测，或填写自定义 .fit 目录路径"
                            value={zwLocalDir}
                            onChange={(e) => setZwLocalDir(e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                          />
                        </label>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => saveZwiftMut.mutate()}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-700"
                      >
                        加密保存
                      </button>
                      <button
                        disabled={testZwiftMut.isPending}
                        onClick={() => testZwiftMut.mutate()}
                        className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-cyan-300 hover:border-cyan-400"
                      >
                        {testZwiftMut.isPending ? '测试中...' : '测试连接'}
                      </button>
                      <button
                        disabled={syncZwiftMut.isPending}
                        onClick={() => syncZwiftMut.mutate()}
                        className="inline-flex items-center gap-1 rounded-md border border-[#FC4C02]/40 bg-[#FC4C02]/10 px-3 py-1.5 text-xs text-[#FC4C02] hover:bg-[#FC4C02]/20 disabled:opacity-60"
                      >
                        <RefreshCw className={`h-3 w-3 ${syncZwiftMut.isPending ? 'animate-spin' : ''}`} />
                        {syncZwiftMut.isPending ? '同步中...' : '立即同步 Zwift'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

        {cloudMsg && (
          <div className="flex items-center gap-1.5 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {cloudMsg}
          </div>
        )}
        {cloudErr && (
          <div className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{cloudErr}</div>
        )}
          </div>
        )}
      </section>

      {/* 2. Physiological Profile Timeline */}
      <section className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0f131b]">
        <button
          type="button"
          onClick={() => toggleSection('profile')}
          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-800/30"
        >
          <div className="flex items-center gap-2.5">
            <Activity className="h-4 w-4 shrink-0 text-cyan-400" />
            <div className="text-sm font-semibold text-white">生理基准时间轴</div>
          </div>
          <div className="flex items-center gap-2.5">
            {latestProfile && (
              <span className="hidden rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-cyan-300 sm:inline">
                FTP {latestProfile.ftp_w}W · {latestProfile.weight_kg}kg · {profiles?.length ?? 0} 条
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${activeSection === 'profile' ? 'rotate-180' : ''}`}
            />
          </div>
        </button>

        {activeSection === 'profile' && (
          <div className="space-y-4 border-t border-slate-800/80 p-5">

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-9">
          {[
            { k: 'effective_date', label: '生效日期', type: 'date' },
            { k: 'weight_kg', label: '体重 kg', type: 'number' },
            { k: 'ftp_w', label: '室外 FTP', type: 'number' },
            { k: 'indoor_ftp_w', label: '室内 FTP', type: 'number' },
            { k: 'cp_w', label: 'CP (W)', type: 'number' },
            { k: 'w_prime_j', label: "W' (J)", type: 'number' },
            { k: 'lthr', label: 'LTHR', type: 'number' },
            { k: 'max_hr', label: 'MaxHR', type: 'number' },
            { k: 'rhr', label: 'RHR', type: 'number' },
          ].map((f) => (
            <label key={f.k} className="block text-[11px] text-slate-400">
              {f.label}
              <input
                type={f.type}
                value={(form as any)[f.k]}
                onChange={(e) => setForm((prev) => ({ ...prev, [f.k]: e.target.value }))}
                className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </label>
          ))}
        </div>

        <button
          onClick={() => upsertMut.mutate()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
        >
          <Plus className="h-3.5 w-3.5" /> 保存 / 更新该日期基准
        </button>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[11px] text-slate-400">
              <tr>
                <th className="py-2">生效日期</th>
                <th>体重</th>
                <th>FTP / 室内</th>
                <th>W/kg</th>
                <th>CP / W'</th>
                <th>LTHR / Max / RHR</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
              {profiles?.map((p) => (
                <tr key={p.id} className="hover:bg-slate-800/20">
                  <td className="py-2 text-slate-200">{p.effective_date}</td>
                  <td>{p.weight_kg} kg</td>
                  <td className="text-cyan-300">
                    {p.ftp_w}W{p.indoor_ftp_w ? ` / ${p.indoor_ftp_w}W` : ''}
                  </td>
                  <td className="text-emerald-300">{(p.ftp_w / p.weight_kg).toFixed(2)}</td>
                  <td>
                    {p.cp_w ?? p.ftp_w}W / {Math.round((p.w_prime_j ?? 20000) / 1000)}kJ
                  </td>
                  <td>
                    {p.lthr ?? '--'} / {p.max_hr ?? '--'} / {p.rhr ?? '--'}
                  </td>
                  <td className="text-right">
                    <button
                      onClick={() => delMut.mutate(p.id)}
                      className="rounded p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                      title="删除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Custom Seasons Manager */}
        <div className="space-y-2.5 border-t border-slate-800/80 pt-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">自定义赛季 (Seasons)</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  setSeasonsDraft((prev) => [
                    ...prev,
                    { name: `${new Date().getFullYear()} S${prev.length + 1}`, start: `${new Date().getFullYear()}-01-01`, end: `${new Date().getFullYear()}-12-31` },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:border-cyan-400"
              >
                <Plus className="h-3 w-3" /> 添加赛季
              </button>
              <button
                type="button"
                disabled={saveSeasonsMut.isPending}
                onClick={() => saveSeasonsMut.mutate()}
                className="inline-flex items-center gap-1 rounded-md bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
              >
                <Save className="h-3 w-3" /> 保存赛季
              </button>
            </div>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {seasonsDraft.map((s, idx) => (
              <div key={idx} className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#090b10] p-2 text-xs">
                <input
                  value={s.name}
                  onChange={(e) => {
                    const next = [...seasonsDraft]
                    next[idx] = { ...next[idx], name: e.target.value }
                    setSeasonsDraft(next)
                  }}
                  className="w-24 rounded border border-slate-700 bg-[#0f131b] px-2 py-1 text-white"
                />
                <input
                  type="date"
                  value={s.start}
                  onChange={(e) => {
                    const next = [...seasonsDraft]
                    next[idx] = { ...next[idx], start: e.target.value }
                    setSeasonsDraft(next)
                  }}
                  className="flex-1 rounded border border-slate-700 bg-[#0f131b] px-1.5 py-1 font-mono text-[11px] text-slate-200"
                />
                <span className="text-slate-600">→</span>
                <input
                  type="date"
                  value={s.end}
                  onChange={(e) => {
                    const next = [...seasonsDraft]
                    next[idx] = { ...next[idx], end: e.target.value }
                    setSeasonsDraft(next)
                  }}
                  className="flex-1 rounded border border-slate-700 bg-[#0f131b] px-1.5 py-1 font-mono text-[11px] text-slate-200"
                />
                <button
                  type="button"
                  onClick={() => setSeasonsDraft((prev) => prev.filter((_, i) => i !== idx))}
                  className="rounded p-1 text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
          </div>
        )}
      </section>

      {/* 3. Ingestion & Export Rules */}
      <section className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0f131b]">
        <button
          type="button"
          onClick={() => toggleSection('ingestion')}
          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-800/30"
        >
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-amber-400" />
            <div className="text-sm font-semibold text-white">数据摄入与导出策略</div>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="hidden rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-amber-300 sm:inline">
              ±{tolerancePct}% FTP · {rampMode === 'split_steps' ? '阶梯拆分' : '单步区间'}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${activeSection === 'ingestion' ? 'rotate-180' : ''}`}
            />
          </div>
        </button>

        {activeSection === 'ingestion' && (
          <div className="space-y-4 border-t border-slate-800/80 p-5">
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-xs text-slate-300">
            GCJ-02 火星坐标来源白名单（逗号分隔，仅命中时自动纠偏，默认信任 WGS-84）
            <input
              type="text"
              value={whitelistText}
              onChange={(e) => setWhitelistText(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-700 bg-[#090b10] px-3 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-slate-300">
              .fit 导出功率容差带 (±% FTP)
              <input
                type="number"
                value={tolerancePct}
                onChange={(e) => setTolerancePct(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-[#090b10] px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </label>
            <label className="block text-xs text-slate-300">
              .fit 导出斜坡兼容模式
              <select
                value={rampMode}
                onChange={(e) => setRampMode(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-[#090b10] px-3 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
              >
                <option value="split_steps">阶梯拆分（码表最佳兼容）</option>
                <option value="range">单步区间目标</option>
              </select>
            </label>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => saveSysMut.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Save className="h-3.5 w-3.5" /> 保存策略
          </button>
          {savedNotice && <span className="text-xs text-emerald-300">{savedNotice}</span>}
        </div>
          </div>
        )}
      </section>

      {/* 4. Local Storage Info */}
      <section className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0f131b]">
        <button
          type="button"
          onClick={() => toggleSection('storage')}
          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-800/30"
        >
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-4 w-4 shrink-0 text-cyan-400" />
            <div className="text-sm font-semibold text-white">本地数据目录与存储占用</div>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="hidden rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300 sm:inline">
              总计 {formatBytes(sys?.storage_bytes?.total ?? 0)}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${activeSection === 'storage' ? 'rotate-180' : ''}`}
            />
          </div>
        </button>

        {activeSection === 'storage' && (
          <div className="space-y-3 border-t border-slate-800/80 p-5">
        <div className="grid gap-3 sm:grid-cols-4 font-mono text-xs">
          <div className="rounded-lg bg-[#141923] p-3">
            <div className="text-slate-400">SQLite 元数据</div>
            <div className="mt-1 text-base text-white">{formatBytes(sys?.storage_bytes?.db ?? 0)}</div>
          </div>
          <div className="rounded-lg bg-[#141923] p-3">
            <div className="text-slate-400">Parquet 1Hz 时序</div>
            <div className="mt-1 text-base text-white">{formatBytes(sys?.storage_bytes?.parquet ?? 0)}</div>
          </div>
          <div className="rounded-lg bg-[#141923] p-3">
            <div className="text-slate-400">原始文件归档</div>
            <div className="mt-1 text-base text-white">{formatBytes(sys?.storage_bytes?.raw ?? 0)}</div>
          </div>
          <div className="rounded-lg bg-[#141923] p-3">
            <div className="text-slate-400">总占用</div>
            <div className="mt-1 text-base text-cyan-300">{formatBytes(sys?.storage_bytes?.total ?? 0)}</div>
          </div>
        </div>
        <div className="space-y-1 font-mono text-[11px] text-slate-400">
          <div>数据根目录: {sys?.paths?.data_dir}</div>
          <div>Watchdog 自动监听目录 (inbox): {sys?.paths?.inbox_dir}</div>
        </div>
          </div>
        )}
      </section>

      {/* 5. Auto Update & Diagnostics */}
      <section className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0f131b]">
        <button
          type="button"
          onClick={() => toggleSection('update')}
          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-800/30"
        >
          <div className="flex items-center gap-2.5">
            <DownloadCloud className="h-4 w-4 shrink-0 text-emerald-400" />
            <div className="text-sm font-semibold text-white">软件更新与诊断</div>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
              {upd.status === 'available'
                ? `有新版本 v${upd.availableVersion}`
                : upd.status === 'downloaded'
                  ? '已就绪 · 待重启'
                  : `v${upd.currentVersion || '0.2.1'}`}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${activeSection === 'update' ? 'rotate-180' : ''}`}
            />
          </div>
        </button>

        {activeSection === 'update' && (
          <div className="space-y-3 border-t border-slate-800/80 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-mono text-[11px] text-slate-400">
                当前版本：v{upd.currentVersion || '0.2.1'} · 更新源：GitHub Releases (sky-wzt/LaboLab)
              </p>
          {desktopUpdater ? (
            <div className="flex items-center gap-2">
              <button
                disabled={upd.status === 'checking' || upd.status === 'downloading'}
                onClick={() => desktopUpdater.check()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#141923] px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-400 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${upd.status === 'checking' ? 'animate-spin' : ''}`} />
                检查更新
              </button>
              {upd.status === 'available' && (
                <button
                  onClick={() => desktopUpdater.download()}
                  className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  下载 v{upd.availableVersion}
                </button>
              )}
              {upd.status === 'downloaded' && (
                <button
                  onClick={() => desktopUpdater.install()}
                  className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  重启并完成升级
                </button>
              )}
            </div>
          ) : (
            <span className="rounded bg-slate-800 px-2.5 py-1 text-[11px] text-slate-400">
              网页模式（请拉取最新 Docker 镜像或源码升级）
            </span>
          )}
        </div>
        {upd.status === 'downloading' && (
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div className="h-full bg-cyan-400 transition-all" style={{ width: `${upd.progress || 0}%` }} />
          </div>
        )}
        {upd.message && (
          <div
            className={`text-xs ${
              upd.status === 'error' ? 'text-rose-300' : 'text-emerald-300'
            }`}
          >
            {upd.message}
          </div>
        )}

        {/* Remote Release Notes (when a new version is detected) */}
        {upd.releaseNotes && (
          <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3.5 space-y-1.5">
            <div className="text-xs font-semibold text-cyan-300">
              v{upd.availableVersion} 更新说明
            </div>
            <div className="whitespace-pre-line text-xs leading-relaxed text-slate-300">
              {String(upd.releaseNotes).replace(/<[^>]+>/g, '').trim()}
            </div>
          </div>
        )}

        {/* Built-in Software User Guide */}
        <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
          <button
            type="button"
            onClick={() => setShowUserGuide((v) => !v)}
            className="flex w-full items-center justify-between rounded-lg border border-slate-800/80 bg-[#141923] px-3.5 py-2.5 text-left transition hover:border-cyan-500/40"
          >
            <span className="flex items-center gap-2 text-xs font-semibold text-white">
              <BookOpen className="h-3.5 w-3.5 text-[#FC4C02]" />
              LABOLAB 软件使用说明书（离线内置）
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-cyan-400">
              {showUserGuide ? '收起' : '展开阅读'}
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-200 ${showUserGuide ? 'rotate-180' : ''}`}
              />
            </span>
          </button>

          {showUserGuide && (
            <div className="space-y-4 rounded-xl border border-slate-800/80 bg-[#141923] p-4 text-xs leading-relaxed text-slate-300">
              {USER_GUIDE_SECTIONS.slice(0, 2).map((sec) => (
                <div key={sec.id} className="space-y-2">
                  <div className="font-semibold text-white">{sec.title}</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {sec.items.map((it) => (
                      <div key={it.heading} className="rounded-lg border border-slate-800/70 bg-[#0f131b] p-2.5">
                        <div className="font-semibold text-cyan-300">{it.heading}</div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{it.desc}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              <div className="space-y-2">
                <div className="font-semibold text-white">三、六大云端平台同步指南（AES-256-GCM 本地加密）</div>
                <div className="overflow-x-auto rounded-lg border border-slate-800/70 bg-[#0f131b]">
                  <table className="w-full text-left text-[11px]">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="px-3 py-2 font-medium">平台</th>
                        <th className="px-3 py-2 font-medium">同步内容</th>
                        <th className="px-3 py-2 font-medium">配置方式</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-slate-300">
                      {CLOUD_PLATFORM_GUIDES.map((g) => (
                        <tr key={g.name}>
                          <td className="whitespace-nowrap px-3 py-2 font-semibold text-white">{g.name}</td>
                          <td className="px-3 py-2 text-slate-300">{g.content}</td>
                          <td className="px-3 py-2 text-slate-400">{g.setup}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {USER_GUIDE_SECTIONS.slice(2).map((sec) => (
                <div key={sec.id} className="space-y-2">
                  <div className="font-semibold text-white">{sec.title}</div>
                  <div className="space-y-2">
                    {sec.items.map((it) => (
                      <div key={it.heading} className="rounded-lg border border-slate-800/70 bg-[#0f131b] p-2.5">
                        <div className="font-semibold text-amber-300">{it.heading}</div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{it.desc}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Local Version Release Notes */}
        <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">版本更新说明</span>
            {RELEASE_NOTES.length > 1 && (
              <button
                type="button"
                onClick={() => setShowAllChangelog((v) => !v)}
                className="text-[11px] text-cyan-400 hover:text-cyan-300"
              >
                {showAllChangelog ? '仅看最新版本' : `查看全部 ${RELEASE_NOTES.length} 个版本`}
              </button>
            )}
          </div>
          <div className="space-y-2">
            {(showAllChangelog ? RELEASE_NOTES : RELEASE_NOTES.slice(0, 1)).map((rel) => (
              <div key={rel.version} className="rounded-lg border border-slate-800/80 bg-[#141923] p-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-cyan-300">v{rel.version}</span>
                  <span className="font-mono text-[10px] text-slate-500">{rel.date}</span>
                </div>
                <ul className="space-y-1 text-xs leading-relaxed text-slate-300">
                  {rel.highlights.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-cyan-400/80" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
          </div>
        )}
      </section>
    </div>
  )
}
