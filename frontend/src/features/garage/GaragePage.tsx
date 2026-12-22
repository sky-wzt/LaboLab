import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bike,
  Layers,
  Minimize2,
  Plus,
  RefreshCw,
  Save,
  CheckCircle2,
  AlertTriangle,
  History,
  Box,
  X,
} from 'lucide-react'
import { api, type GarageComponent } from '@/lib/api'
import { ExplodedRoadBike, SLOT_LABEL_MAP, healthColor } from './ExplodedRoadBike'

export function GaragePage() {
  const qc = useQueryClient()
  const [selectedBikeId, setSelectedBikeId] = useState<number | null>(null)
  const [selectedSlot, setSelectedSlot] = useState<string>('chain')
  const [explode, setExplode] = useState<number>(0.78) // Start partially exploded so user immediately sees 3D disassembly!
  const [tiltEnabled, setTiltEnabled] = useState<boolean>(true)
  const [addBikeOpen, setAddBikeOpen] = useState(false)
  const [newBikeForm, setNewBikeForm] = useState({ name: '', weight_kg: '7.2', initial_distance_km: '0' })
  const [notice, setNotice] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['garage-bikes'],
    queryFn: () => api.listGarageBikes(),
  })

  const bikes = data?.bikes || []
  const currentBike = useMemo(() => {
    if (!bikes.length) return null
    if (selectedBikeId) {
      const found = bikes.find((b) => b.id === selectedBikeId)
      if (found) return found
    }
    return bikes[0]
  }, [bikes, selectedBikeId])

  const components = currentBike?.components || []
  const selectedComp: GarageComponent | null = useMemo(
    () => components.find((c) => c.slot_name === selectedSlot) || components[0] || null,
    [components, selectedSlot]
  )

  // Editable form state synced to selected component
  const [editForm, setEditForm] = useState({
    brand_model: '',
    threshold_value: '',
    initial_offset: '',
    installed_date: '',
    notes: '',
  })

  useEffect(() => {
    if (!selectedComp) return
    setEditForm({
      brand_model: selectedComp.brand_model || '',
      threshold_value: String(selectedComp.threshold_value ?? 3000),
      initial_offset: String(selectedComp.initial_offset ?? 0),
      installed_date: selectedComp.installed_date || '',
      notes: selectedComp.notes || '',
    })
  }, [selectedComp?.id])

  const flash = (msg: string) => {
    setNotice(msg)
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 4000)
  }

  const patchCompMut = useMutation({
    mutationFn: () => {
      if (!selectedComp) throw new Error('未选中部件')
      return api.patchGarageComponent(selectedComp.id, {
        brand_model: editForm.brand_model,
        threshold_value: Number(editForm.threshold_value) || selectedComp.threshold_value,
        initial_offset: Number(editForm.initial_offset) || 0,
        installed_date: editForm.installed_date || selectedComp.installed_date,
        notes: editForm.notes,
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['garage-bikes'] })
      flash('部件参数与里程偏置已保存')
    },
  })

  const replaceCompMut = useMutation({
    mutationFn: () => {
      if (!selectedComp) throw new Error('未选中部件')
      return api.replaceGarageComponent(selectedComp.id, {
        brand_model: editForm.brand_model || selectedComp.brand_model,
        threshold_value: Number(editForm.threshold_value) || selectedComp.threshold_value,
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['garage-bikes'] })
      flash('已归档旧件并换装全新部件（里程从 0 km 重新计起）')
    },
  })

  const createBikeMut = useMutation({
    mutationFn: () =>
      api.createGarageBike({
        name: newBikeForm.name.trim() || '新公路车',
        bike_type: 'road',
        weight_kg: Number(newBikeForm.weight_kg) || 7.4,
        initial_distance_km: Number(newBikeForm.initial_distance_km) || 0,
        seed_default_components: true,
      }),
    onSuccess: (b) => {
      qc.invalidateQueries({ queryKey: ['garage-bikes'] })
      setSelectedBikeId(b.id)
      setAddBikeOpen(false)
      setNewBikeForm({ name: '', weight_kg: '7.2', initial_distance_km: '0' })
      flash(`已新增车辆「${b.name}」并自动装配 10 大标准公路车部件`)
    },
  })

  const sortedComponents = useMemo(
    () => [...components].sort((a, b) => b.wear_pct - a.wear_pct),
    [components]
  )

  if (isLoading && !currentBike) {
    return <div className="p-6 text-xs text-slate-500">正在加载立体车库与部件磨损数据...</div>
  }

  return (
    <div className="w-full space-y-4 p-5">
      {/* Top Bar: Bike Switcher + Explode Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-[#0f131b] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {bikes.map((b) => {
            const active = currentBike?.id === b.id
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => setSelectedBikeId(b.id)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-[#FC4C02]/60 bg-[#FC4C02]/10 text-[#FC4C02]'
                    : 'border-slate-700/80 bg-slate-900/50 text-slate-300 hover:border-slate-500'
                }`}
              >
                <Bike className="h-3.5 w-3.5" />
                <span>{b.name}</span>
                <span className="font-mono text-[10px] opacity-80">{b.weight_kg}kg</span>
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => setAddBikeOpen(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-dashed border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 transition hover:border-[#FC4C02] hover:text-[#FC4C02]"
          >
            <Plus className="h-3.5 w-3.5" /> 添加车辆
          </button>
        </div>

        {/* Explode View Controls */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setExplode((e) => (e > 0.35 ? 0 : 1))}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#FC4C02] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#E34402]"
          >
            {explode > 0.35 ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" /> 合拢整车
              </>
            ) : (
              <>
                <Layers className="h-3.5 w-3.5" /> 一键拆解部件
              </>
            )}
          </button>

          <label className="inline-flex items-center gap-2 text-xs text-slate-400">
            <span>拆解度</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(explode * 100)}
              onChange={(e) => setExplode(Number(e.target.value) / 100)}
              className="w-24 accent-[#FC4C02]"
            />
            <span className="w-9 font-mono text-[11px] tabular-nums text-white">{Math.round(explode * 100)}%</span>
          </label>

          <button
            type="button"
            onClick={() => setTiltEnabled((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] transition ${
              tiltEnabled
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-500'
                : 'border-slate-700 text-slate-400'
            }`}
          >
            <Box className="h-3 w-3" /> 3D 视差 {tiltEnabled ? '开' : '关'}
          </button>
        </div>
      </div>

      {/* Bike Summary Strip */}
      {currentBike && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] px-4 py-3">
            <div className="text-[11px] text-slate-400">整车累计里程</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-white">
              {currentBike.total_distance_km.toLocaleString()} <span className="text-xs font-normal text-slate-400">km</span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] px-4 py-3">
            <div className="text-[11px] text-slate-400">累计服役时长</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-white">
              {currentBike.total_hours} <span className="text-xs font-normal text-slate-400">h · {currentBike.ride_count} 场</span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] px-4 py-3">
            <div className="text-[11px] text-slate-400">已装配可拆解部件</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-white">
              {components.length} <span className="text-xs font-normal text-slate-400">组核心件</span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] px-4 py-3">
            <div className="text-[11px] text-slate-400">磨损预警状态</div>
            <div className="mt-1 flex items-center gap-2 font-mono text-sm font-semibold">
              {currentBike.critical_count > 0 ? (
                <span className="inline-flex items-center gap-1 text-rose-500">
                  <AlertTriangle className="h-4 w-4" /> {currentBike.critical_count} 项建议更换
                </span>
              ) : currentBike.warn_count > 0 ? (
                <span className="inline-flex items-center gap-1 text-amber-500">
                  <AlertTriangle className="h-4 w-4" /> {currentBike.warn_count} 项需关注
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-emerald-500">
                  <CheckCircle2 className="h-4 w-4" /> 全车状态良好
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-600">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Main 12-Col Stage: 3D Exploded Road Bike + Right Inspector */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <ExplodedRoadBike
            components={components}
            selectedSlot={selectedComp?.slot_name || null}
            onSelectSlot={(slot) => setSelectedSlot(slot)}
            explode={explode}
            tiltEnabled={tiltEnabled}
          />
        </div>

        {/* Right 4 cols: Selected Component Inspector */}
        <div className="flex flex-col rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 lg:col-span-4">
          {selectedComp ? (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-medium text-slate-400">
                    {SLOT_LABEL_MAP[selectedComp.slot_name]?.label || selectedComp.slot_name}
                  </div>
                  <h3 className="mt-0.5 text-base font-bold text-white">
                    {selectedComp.brand_model || '未填写型号'}
                  </h3>
                </div>
                <span
                  className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
                  style={{
                    backgroundColor: `${healthColor(selectedComp.health)}1a`,
                    color: healthColor(selectedComp.health),
                  }}
                >
                  {selectedComp.wear_pct}% 磨损
                </span>
              </div>

              {/* Big Wear Progress & Mileage */}
              <div className="mt-4 rounded-xl border border-slate-800/70 bg-[#141923] p-3.5">
                <div className="flex items-baseline justify-between font-mono tabular-nums">
                  <div>
                    <span className="text-2xl font-bold text-white">{selectedComp.used_km}</span>
                    <span className="ml-1 text-xs text-slate-400">/ {selectedComp.threshold_value} km</span>
                  </div>
                  <span className="text-xs text-slate-400">{selectedComp.used_hours} h</span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(100, selectedComp.wear_pct)}%`,
                      backgroundColor: healthColor(selectedComp.health),
                    }}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                  <span>装车日期：{selectedComp.installed_date}</span>
                  <span className="font-mono">剩余约 {selectedComp.remaining_value} km</span>
                </div>
              </div>

              {/* Editable Component Specs */}
              <div className="mt-4 space-y-2.5 text-xs">
                <label className="block">
                  <span className="text-[11px] text-slate-400">品牌与型号</span>
                  <input
                    type="text"
                    value={editForm.brand_model}
                    onChange={(e) => setEditForm((f) => ({ ...f, brand_model: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 text-xs text-white focus:border-[#FC4C02] focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="text-[11px] text-slate-400">建议寿命 (km)</span>
                    <input
                      type="number"
                      value={editForm.threshold_value}
                      onChange={(e) => setEditForm((f) => ({ ...f, threshold_value: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-xs text-white focus:border-[#FC4C02] focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">历史已有里程 (km)</span>
                    <input
                      type="number"
                      value={editForm.initial_offset}
                      onChange={(e) => setEditForm((f) => ({ ...f, initial_offset: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-xs text-white focus:border-[#FC4C02] focus:outline-none"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="text-[11px] text-slate-400">安装日期（从此日起自动累计骑行里程）</span>
                  <input
                    type="date"
                    value={editForm.installed_date}
                    onChange={(e) => setEditForm((f) => ({ ...f, installed_date: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-xs text-white focus:border-[#FC4C02] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-[11px] text-slate-400">维护备注（如打蜡/上油/换胎压）</span>
                  <input
                    type="text"
                    placeholder="例如：2000km 时已热蜡保养..."
                    value={editForm.notes}
                    onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 text-xs text-white focus:border-[#FC4C02] focus:outline-none"
                  />
                </label>
              </div>

              <div className="mt-auto flex items-center gap-2 pt-4">
                <button
                  type="button"
                  disabled={patchCompMut.isPending}
                  onClick={() => patchCompMut.mutate()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#FC4C02] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#E34402] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" /> 保存参数
                </button>
                <button
                  type="button"
                  disabled={replaceCompMut.isPending}
                  onClick={() => {
                    if (
                      confirm(
                        `确定将当前「${SLOT_LABEL_MAP[selectedComp.slot_name]?.shortLabel || selectedComp.slot_name}」退役归档，并从今天起换装全新部件吗？`
                      )
                    ) {
                      replaceCompMut.mutate()
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-emerald-500 hover:text-emerald-500"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> 更换新件
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
              点击左侧立体公路车的任意部件查看磨损与里程详情
            </div>
          )}
        </div>
      </div>

      {/* Bottom: All 10 Components Wear Matrix (Click to focus on 3D Bike) */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-xs font-semibold text-white">整车部件磨损总览（按磨损度排序 · 点击联动立体图）</span>
          <span className="font-mono text-[11px] text-slate-400">自动聚合安装日期至今的所有骑行记录</span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {sortedComponents.map((c) => {
            const active = selectedComp?.id === c.id
            const col = healthColor(c.health)
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedSlot(c.slot_name)}
                className={`rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-[#FC4C02]/70 bg-[#FC4C02]/5 ring-1 ring-[#FC4C02]/25'
                    : 'border-slate-800/80 bg-[#141923] hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-xs font-semibold text-white">
                    {SLOT_LABEL_MAP[c.slot_name]?.shortLabel || c.slot_name}
                  </span>
                  <span className="font-mono text-[11px] font-bold" style={{ color: col }}>
                    {Math.round(c.wear_pct)}%
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[10px] text-slate-400">{c.brand_model || '标准件'}</div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.min(100, c.wear_pct)}%`, backgroundColor: col }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span>{c.used_km} km</span>
                  <span>{c.used_hours} h</span>
                </div>
              </button>
            )
          })}
        </div>

        {/* Retired History */}
        {currentBike && currentBike.retired_components.length > 0 && (
          <div className="mt-4 border-t border-slate-800/70 pt-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
              <History className="h-3.5 w-3.5" /> 已退役更换记录 ({currentBike.retired_components.length})
            </div>
            <div className="flex flex-wrap gap-2">
              {currentBike.retired_components.map((rc) => (
                <div
                  key={rc.id}
                  className="rounded-lg border border-slate-800 bg-[#141923] px-2.5 py-1.5 text-[11px] text-slate-400"
                >
                  <span className="font-medium text-slate-200">
                    {SLOT_LABEL_MAP[rc.slot_name]?.shortLabel || rc.slot_name}
                  </span>{' '}
                  ({rc.brand_model}) · 服役 {rc.used_km} km · {rc.installed_date} ~ {rc.retired_date}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Add Bike Modal */}
      {addBikeOpen && (
        <div
          className="fixed inset-0 z-[900] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddBikeOpen(false)
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">新增公路车</h3>
              <button
                type="button"
                onClick={() => setAddBikeOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <label className="block">
                <span className="text-slate-600">车辆名称</span>
                <input
                  type="text"
                  placeholder="例如：Tarmac SL8 / Canyon Aeroad"
                  value={newBikeForm.name}
                  onChange={(e) => setNewBikeForm((f) => ({ ...f, name: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-[#FC4C02] focus:outline-none"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-slate-600">整车重量 (kg)</span>
                  <input
                    type="number"
                    step="0.1"
                    value={newBikeForm.weight_kg}
                    onChange={(e) => setNewBikeForm((f) => ({ ...f, weight_kg: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-900"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-600">历史已有里程 (km)</span>
                  <input
                    type="number"
                    value={newBikeForm.initial_distance_km}
                    onChange={(e) => setNewBikeForm((f) => ({ ...f, initial_distance_km: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-900"
                  />
                </label>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddBikeOpen(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs text-slate-700"
              >
                取消
              </button>
              <button
                type="button"
                disabled={createBikeMut.isPending}
                onClick={() => createBikeMut.mutate()}
                className="rounded-lg bg-[#FC4C02] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#E34402]"
              >
                {createBikeMut.isPending ? '创建中...' : '创建并装配 10 大部件'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
