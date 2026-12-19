import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, Save, HardDrive, ShieldCheck, RefreshCw, CheckCircle2 } from 'lucide-react'
import { api } from '@/lib/api'
import { formatBytes, toIsoDate } from '@/lib/format'

export function SettingsPage() {
  const qc = useQueryClient()
  const { data: profiles } = useQuery({ queryKey: ['profiles'], queryFn: api.listProfiles })
  const { data: sys } = useQuery({ queryKey: ['system-settings'], queryFn: api.getSystemSettings })
  const { data: intStatus } = useQuery({ queryKey: ['integrations-status'], queryFn: api.getIntegrationStatus })

  const [garminRegion, setGarminRegion] = useState<'cn' | 'global'>('cn')
  const [garminKey, setGarminKey] = useState('')
  const [icuAthleteId, setIcuAthleteId] = useState('')
  const [icuKey, setIcuKey] = useState('')
  const [igpRegion, setIgpRegion] = useState<'cn' | 'en'>('cn')
  const [igpAuthMode, setIgpAuthMode] = useState<'password' | 'token'>('password')
  const [igpUsername, setIgpUsername] = useState('')
  const [igpPassword, setIgpPassword] = useState('')
  const [igpToken, setIgpToken] = useState('')
  const [cloudMsg, setCloudMsg] = useState<string | null>(null)
  const [cloudErr, setCloudErr] = useState<string | null>(null)

  useEffect(() => {
    if (intStatus) {
      setGarminRegion(intStatus.garmin?.region === 'global' ? 'global' : 'cn')
      setIcuAthleteId(intStatus.icu?.athlete_id || '')
      setIgpRegion(intStatus.igpsport?.region === 'en' ? 'en' : 'cn')
      setIgpAuthMode(intStatus.igpsport?.auth_mode === 'token' ? 'token' : 'password')
      setIgpUsername(intStatus.igpsport?.username || '')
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

  const syncAllMut = useMutation({
    mutationFn: (days: number) => api.syncAll(days, days >= 365 ? 365 : Math.max(days, 90)),
    onSuccess: (r) => {
      setCloudErr(r.errors?.length ? r.errors.join(' | ') : null)
      const act = r.icu_activities
      const igp = r.igpsport_activities
      const cal = r.icu_calendar
      const igpPart = igp ? `，iGPSPORT 新增 ${igp.ingested ?? 0}（去重 ${igp.duplicates ?? 0}）` : ''
      setCloudMsg(
        `同步完成：ICU 新增活动 ${act?.ingested ?? 0}（去重 ${act?.duplicates ?? 0}）${igpPart}，新增日历 ${cal?.imported ?? 0}，恢复数据 ${r.wellness_days_synced ?? 0} 天`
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

  const desktopUpdater = (window as any).labolabDesktop?.updater
  const [upd, setUpd] = useState<any>({
    status: 'idle',
    currentVersion: '0.1.2',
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

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold text-white">Settings 生理基准与系统设置</h1>
        <p className="mt-0.5 text-xs text-slate-400">
          配置 Garmin / Intervals.icu 官方个人 API（本地 AES-256-GCM 加密）、随时间演变的生理基准与本地存储。
        </p>
      </div>

      {/* Cloud Integrations (Garmin Personal API + Intervals.icu) */}
      <section className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            Garmin × Intervals.icu × iGPSPORT 云端同步（本地 AES-256-GCM 加密保险箱）
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={syncAllMut.isPending}
              onClick={() => syncAllMut.mutate(90)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncAllMut.isPending ? 'animate-spin' : ''}`} />
              {syncAllMut.isPending ? '同步中...' : '一键同步（近90天）'}
            </button>
            <button
              disabled={syncAllMut.isPending}
              onClick={() => syncAllMut.mutate(9999)}
              className="rounded-lg border border-slate-700 bg-[#141923] px-2.5 py-1.5 text-xs text-slate-200 hover:border-cyan-400 disabled:opacity-60"
            >
              同步全历史
            </button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {/* Garmin Card */}
          <div className="rounded-xl border border-slate-800 bg-[#141923] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">Garmin Connect 官方 Personal API</span>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-mono ${
                  intStatus?.garmin?.configured
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {intStatus?.garmin?.configured ? '已配置' : '未配置'}
              </span>
            </div>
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

          {/* Intervals.icu Card */}
          <div className="rounded-xl border border-slate-800 bg-[#141923] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">Intervals.icu 官方个人 API</span>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-mono ${
                  intStatus?.icu?.configured
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {intStatus?.icu?.configured ? '已配置' : '未配置'}
              </span>
            </div>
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

          {/* iGPSPORT (迹驰) Card */}
          <div className="rounded-xl border border-slate-800 bg-[#141923] p-4 space-y-3 md:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-white">iGPSPORT（迹驰）原生 .fit 直连同步</span>
                <span className="rounded bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-300">
                  原汁原味 WGS-84 · 零偏移 · SHA-256 自动去重
                </span>
              </div>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-mono ${
                  intStatus?.igpsport?.configured
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {intStatus?.igpsport?.configured ? '已配置' : '未配置'}
              </span>
            </div>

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
        </div>

        {cloudMsg && (
          <div className="flex items-center gap-1.5 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {cloudMsg}
          </div>
        )}
        {cloudErr && (
          <div className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{cloudErr}</div>
        )}
      </section>

      {/* Physiological Profile Timeline */}
      <section className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-5 space-y-4">
        <h2 className="text-sm font-semibold text-white">生理基准时间轴 (Effective-Dated Profile)</h2>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {[
            { k: 'effective_date', label: '生效日期', type: 'date' },
            { k: 'weight_kg', label: '体重 kg', type: 'number' },
            { k: 'ftp_w', label: 'FTP (W)', type: 'number' },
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
                <th>FTP</th>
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
                  <td className="text-cyan-300">{p.ftp_w} W</td>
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
      </section>

      {/* Ingestion & Export Rules */}
      <section className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-5 space-y-4">
        <h2 className="text-sm font-semibold text-white">数据摄入与导出策略</h2>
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
      </section>

      {/* Local Storage Info */}
      <section className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <HardDrive className="h-4 w-4 text-cyan-400" /> 本地数据目录与存储占用
        </div>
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
      </section>

      {/* Auto Update & Diagnostics */}
      <section className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">软件更新与诊断</h2>
            <p className="mt-0.5 font-mono text-[11px] text-slate-400">
              当前版本：v{upd.currentVersion || '0.1.1'} · 更新源：GitHub Releases (sky-wzt/LaboLab)
            </p>
          </div>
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
      </section>
    </div>
  )
}
