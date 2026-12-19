# Labolab v0.1.1 更新清单 (Backlog)

* **目标版本**：v0.1.1（增量体验升级，承接 v0.1.0 独立桌面端与网页版）
* **核心主题**：云端平台一键直连同步，免手工导出拷贝 `.fit` 文件

---

## 1. Intervals.icu 官方个人 API 直连同步
* **鉴权配置 (`Settings`)**：
  * 录入 `Athlete ID` 与 `API Key`（来源于 Intervals.icu `Settings → Developer Settings`，HTTP Basic Auth `API_KEY:<key>`），本地存储于 `system_settings`。
  * 提供“测试连接”按钮，校验通过后显示当前运动员信息。
* **同步能力 (`Data` 顶部一键同步)**：
  * 支持选择时间窗口（近 7 天 / 近 30 天 / 近 90 天 / 自定义起止日期）拉取活动列表。
  * 调用 `/api/v1/activity/{id}/fit-file` 下载原始 `.fit` 文件，直接接入 Labolab 现有 `ingest_file()` 管道（自动 SHA-256 `ingested_files` 去重，绝不重复建档）。
  * *(可选增强)* 支持同步 Intervals.icu 日历排期课表与赛事标记至 Labolab `Calendar`。

---

## 2. Garmin Connect 个人直连同步（支持中国区 & 国际区）
* **鉴权配置 (`Settings`)**：
  * 基于开源个人协议库 `garth` / `garminconnect`，支持一键切换 **佳明中国区 (`connect.garmin.cn`)** 与 **佳明国际区 (`connect.garmin.com`)**。
  * 支持账号密码登录 + 邮箱/短信 MFA 二次验证码弹窗；登录成功后仅在本地 `labolab_data/` 持久化 OAuth Token，不经过任何第三方服务器，后续免重复输入密码。
* **同步能力 (`Data` 顶部一键同步)**：
  * 拉取指定日期范围或最近 N 场活动，下载原始 `.fit`（自动解压 `.zip`）并直通 `ingest_file()` 管道。
  * 实时展示同步进度条及“新增 / 去重跳过 / 失败”统计结果。

---

## 3. 通用同步体验优化
* **启动可选增量同步**：`Settings` 增加开关（默认关闭），开启后启动桌面 App 自动静默拉取近 7 天新活动。
* **重新打包交付**：更新 Electron 桌面安装包 `Labolab-Setup-0.1.1.exe` 与同源网页版/Docker 镜像。
