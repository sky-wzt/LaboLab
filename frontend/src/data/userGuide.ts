export interface GuideSection {
  id: string
  title: string
  items: Array<{ heading: string; desc: string }>
}

export interface CloudPlatformGuide {
  name: string
  content: string
  setup: string
}

export const USER_GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'quickstart',
    title: '一、3 分钟快速上手',
    items: [
      {
        heading: '本地优先 & 托盘常驻',
        desc: '所有 .fit/.gpx 活动、数据库与加密凭证均保存在你自己的电脑本地。点击右上角 × 会最小化到右下角系统托盘以保持骑行台蓝牙连接；右键托盘图标可快捷跳转或彻底退出。',
      },
      {
        heading: '设置生理基准参数',
        desc: '在「设置 → 生理参数与区间」中填好 FTP、LTHR 与体重（kg），即可自动计算功率/心率区间、TSS、NP、IF 与 eFTP。',
      },
      {
        heading: '导入骑行记录',
        desc: '在「设置 → 云端同步」配置常用平台后，点击左侧边栏底部「一键同步」（支持 7天/30天/90天/全部）；也可直接将 .fit/.gpx 拖入「数据」页批量上传。',
      },
    ],
  },
  {
    id: 'modules',
    title: '二、八大核心模块',
    items: [
      {
        heading: '总览 (Overview)',
        desc: '集中展示近周期训练量、体能摘要与近期活动，筛选与视图自动记忆；点击活动直达单次实验室。',
      },
      {
        heading: '日历 (Calendar)',
        desc: '月/周视图、周一至周日周汇总、整周复制（支持渐进负荷缩放）；右侧课表库支持拖拽排期、.zwo/.txt 导入、一键推送/拉取 Intervals.icu 与直达骑行台跟练。',
      },
      {
        heading: '数据 (Data) & 双源融合',
        desc: '支持 9 种骑行细分类型自动识别与筛选；自动检测重叠双录活动，支持 1Hz 时间戳对齐、5 传感器通道优选、一键批量合并与 100% 可逆撤销融合。',
      },
      {
        heading: '体能 (Fitness)',
        desc: 'PMC 体能/疲劳/状态曲线（CTL/ATL/TSB）、多时长 Morton CP 模型估算 eFTP（可自定义最低检测时长）、全周期 MMP 功率曲线与 Garmin/ICU HRV、睡眠分期及 Body Battery。',
      },
      {
        heading: '地图 (Map)',
        desc: 'Strava Maps 全画幅热力图/线条、爬坡榜与年度艺术海报（支持全屏）。默认当前年份、暖米纸感底图与烈焰色带，4 项选项独立记忆且切换底图/颜色不缩放，定位锚定最近一次骑行区域。',
      },
      {
        heading: '骑行台 (Trainer)',
        desc: 'Zwift 风格 4 合 1 蓝牙配对中心（FTMS/HRS/CPS/CSC + PowerMatch + 模拟模式），支持 ERG/阻力/坡度控台；蓝牙连接与 1Hz 录制常驻应用根节点，切页不断连；内置「驾驶舱 / 课程与 ICU」双视图与练完一键入库。',
      },
      {
        heading: '车库 (Garage)',
        desc: '立体公路车 10 大核心部件 3D 爆炸拆解图，按装车日期自动汇总公里数与工时、实时磨损热力预警、一键换新与旧件归档。',
      },
      {
        heading: '工具箱 (Toolbox)',
        desc: '集成齿比速度矩阵、Silca 级胎压推荐（含 Hookless 72.5 PSI 限压）、爬坡功率模拟器、碳水补给规划、多段路线整合拼接器（地图预览/导出 Strava GPX/直接入库）与 FIT 底层诊断体检。',
      },
    ],
  },
  {
    id: 'faq',
    title: '四、常见问题 FAQ',
    items: [
      {
        heading: '为什么 ICU 里今天从 MyWhoosh/Strava 来的活动没有同步？',
        desc: '受 Strava API 协议限制，Intervals.icu 不会向第三方软件下发「来源为 Strava」的活动。请直接在「设置 → 云端同步」配置 MyWhoosh / Zwift 原生直连，或在对应平台官网直接绑定 Intervals.icu。',
      },
      {
        heading: '本地数据存放在哪里？如何备份？',
        desc: 'Windows 桌面版默认存放在 %APPDATA%\\Labolab\\labolab_data\\（包含 SQLite 数据库、原始 .fit/.gpx 与 Parquet 序列），定期复制该文件夹即可完整备份。',
      },
      {
        heading: '如何彻底退出应用或刷新任务栏图标？',
        desc: '右键任务栏右下角 LABOLAB 托盘图标选择「退出 LABOLAB」即可彻底退出。若升级后任务栏固定图标仍为旧缓存，取消固定后重新打开固定即可刷新。',
      },
    ],
  },
]

export const CLOUD_PLATFORM_GUIDES: CloudPlatformGuide[] = [
  { name: 'Garmin Connect', content: '睡眠分期、HRV、Body Battery、静息心率', setup: 'Personal API Key（区分国区 cn / 国际区 global）' },
  { name: 'Intervals.icu', content: '骑行活动 (.fit)、训练日历、课表双向同步、恢复', setup: 'Athlete ID（如 i12345 或 0）+ ICU API Key' },
  { name: 'iGPSPORT', content: '原生 .fit 活动直连（自动国内坐标纠偏）', setup: '账号密码直连，或网页 Bearer Token' },
  { name: '迈金 Magene', content: '顽鹿运动原生 .fit 活动直连', setup: '顽鹿账号密码直连，或 u.onelap.cn 网页 Cookie' },
  { name: 'MyWhoosh', content: '虚拟骑行原生 .fit 直连', setup: '邮箱密码云端直连 / 网页 webToken / 本机目录扫盘' },
  { name: 'Zwift', content: '虚拟骑行原生 .fit 直连', setup: 'Zwift 账号云端直连 / Documents\\Zwift\\Activities 扫盘' },
]
