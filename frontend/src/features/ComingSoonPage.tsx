import { Sparkles } from 'lucide-react'

interface Props {
  title: string
  moduleName: string
  description: string
}

export function ComingSoonPage({ title, moduleName, description }: Props) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-md rounded-2xl border border-slate-800/90 bg-[#0f131b] p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/10 ring-1 ring-cyan-500/30">
          <Sparkles className="h-5 w-5 text-cyan-400" />
        </div>
        <div className="mt-4 font-mono text-xs text-cyan-400">{moduleName} · Planned for v0.2+</div>
        <h1 className="mt-1 text-lg font-semibold text-white">{title}</h1>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">{description}</p>
        <div className="mt-5 rounded-lg bg-[#141923] px-3 py-2 text-[11px] text-slate-400">
          底层 SQLite 表结构与 Parquet 1Hz 时序底座已在 v0.1.0 就绪，后续版本无缝升级保留全部历史数据。
        </div>
      </div>
    </div>
  )
}
