# Labolab v0.1.0 — Your Cycling Data Laboratory

Local-First 个人骑行数据中枢、结构化课表工作站与运动生理学分析实验室。

## v0.1.0 包含功能
* **Overview 总览驾驶舱**：多时间窗 KPI（距离/爬升/耗时/TSS/CTL/ATL/TSB）、本周负荷达标进度、近期活动速览、今日与未来课表、快捷文件投递箱。
* **Calendar 训练日历与课表中心**：月/周视图（周一为起点 + 周汇总 Ramp Rate 预警）、已配对 Plan vs Actual 合并卡片、拖拽改期与模板拖入、整周复制（含强度缩放）、双模 Workout DSL 编辑器（严格区分 `ramp` 斜坡与稳态区间）、12 节预置经典课表、导出标准 `.fit` Workout（含 `±3% FTP` 容差带）与 `.zwo`。
* **Data 数据中枢与单次骑行实验室**：批量拖拽上传与 `inbox/` Watchdog 自动入库（`.fit` / `.gpx`）、`ingested_files` SHA-256 去重、白名单 + 可逆手动 GCJ-02 反纠偏、Power TSS / `hrTSS` 多运动兼容、多轴 ECharts 联动图与 **1Hz 框选实时切片聚合**、MapLibre 轨迹地图、功率 7 区间与自动爬坡提取。
* **Settings 生理基准与系统设置**：随时间演变的 FTP/CP/W'/体重/LTHR 快照、GCJ-02 白名单、`.fit` 导出默认参数与存储占用监控。

---

## 使用方式

### 1. Windows 独立桌面客户端安装包（Electron 原生暗黑窗口，推荐）
直接双击运行 `packaging\output\Labolab-Setup-0.1.0.exe` 安装。启动后直接打开独立的暗黑原生桌面窗口（无浏览器地址栏、独立任务栏图标、内嵌本地 Python 数据引擎，关闭窗口自动清理后台进程）。
* 数据默认存储在：`%APPDATA%\labolab-desktop\labolab_data\`（可在应用内 `Settings` 页面查看路径与存储占用）。

### 2. 网页版（本机一键启动）
双击运行 `packaging\start-web.bat`，自动启动本地服务并打开 `http://127.0.0.1:8765`。

### 3. Docker / 家庭 NAS 部署
```bash
cd packaging
docker compose up -d --build
```
访问 `http://<NAS-IP>:8765`，数据全部持久化挂载在 `./labolab_data/`。
