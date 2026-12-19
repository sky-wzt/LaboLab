export interface ReleaseNoteEntry {
  version: string
  date: string
  highlights: string[]
}

export const RELEASE_NOTES: ReleaseNoteEntry[] = [
  {
    version: '0.1.6',
    date: '2026-12-20',
    highlights: [
      '新增迈金 Magene（顽鹿运动 u.onelap.cn）原生 .fit 直连同步，支持账号密码与网页 Cookie 双模式并接入全局一键同步',
      '设置页重构为手风琴单开下拉分组；云端同步下 Garmin / Intervals.icu / iGPSPORT / 迈金各自独立成行，点开即配',
      '全局「一键同步」移至左侧边栏底部常驻，支持 7天 / 30天 / 90天 / 全部 范围切换并与设置页共用记忆',
      '软件更新区块新增「版本更新说明」，支持查看新版本发布内容与历史版本更新日志',
    ],
  },
  {
    version: '0.1.5',
    date: '2026-12-19',
    highlights: [
      '升级 Intervals.icu 风格多时长 Morton 3-Parameter CP 模型 eFTP，支持自由设置最低检测时长（默认 3m）并在 MMP 图叠加理论曲线',
      '地图模块新增全链路操作记忆（视野位置/缩放层级、三态模式、年份筛选、排序、聚光灯与海报排版参数）',
      '数据页新增年份 / 设备 / 运动类型多维联合筛选与实时统计汇总，默认上限提升至 1000 条',
      '总览页新增统计周期与运动范围操作记忆',
    ],
  },
  {
    version: '0.1.4',
    date: '2026-12-19',
    highlights: [
      '移除桌面端顶部横贯页眉，实现 Win11 无页眉通顶界面与原生窗口控制键融合',
      '「地理」更名为「地图」，精简为顶部三态切换栏，全历史热力图与年度艺术海报工坊支持全屏模式（ESC 退出）',
    ],
  },
  {
    version: '0.1.3',
    date: '2026-12-19',
    highlights: [
      '上线 Win11 无边框 Mica 开机进入动画（拉宝蓄力冲刺拉出 LaboLab 字母并弧线归位至侧边栏 Logo，支持点击跳过与双击重播）',
    ],
  },
  {
    version: '0.1.2',
    date: '2026-12-19',
    highlights: [
      '新增 iGPSPORT（迹驰）原生 .fit 直连同步（AES-256-GCM 加密，SHA-256 自动去重）',
      '解除全历史同步截断限制（支持 2000 条活动 + 365 天恢复数据），修复高德地图 GPS 坐标偏移问题',
    ],
  },
  {
    version: '0.1.1',
    date: '2026-12-19',
    highlights: [
      '上线 Intervals.icu 风格数据分析工作台（多泳道同步遥测、1Hz 框选切片、自动间歇检测、单次 MMP 对比）',
      '融合高德城市肌理底图（7 套 City-Map 主题）与 Strava 256 色阶像素热力图引擎',
      '新增软件内一键自动更新（基于 GitHub Releases）',
    ],
  },
]
