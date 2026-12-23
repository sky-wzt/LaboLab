const { app, BrowserWindow, Tray, Menu, nativeImage, shell, dialog, ipcMain } = require('electron')
const { spawn } = require('child_process')
const http = require('http')
const net = require('net')
const path = require('path')
const fs = require('fs')

if (process.platform === 'win32') {
  app.setAppUserModelId('com.labolab.cycling')
}

let autoUpdater = null
try {
  ({ autoUpdater } = require('electron-updater'))
} catch {
  autoUpdater = null
}

let mainWindow = null
let tray = null
let isQuitting = false
let backendProc = null
let backendPort = 8765
let pendingBluetoothCallback = null

function resolveAppIconPath() {
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, 'labolab.ico'),
        path.join(__dirname, 'labolab.ico'),
      ]
    : [
        path.resolve(__dirname, '..', 'packaging', 'labolab.ico'),
        path.resolve(__dirname, '..', 'frontend', 'public', 'logo.png'),
      ]
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  return undefined
}

function showAndFocusWindow(routePath) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
  if (routePath && backendPort) {
    const targetUrl = `http://127.0.0.1:${backendPort}${routePath}`
    const currentUrl = mainWindow.webContents.getURL() || ''
    if (currentUrl.startsWith(`http://127.0.0.1:${backendPort}`)) {
      mainWindow.webContents.executeJavaScript(
        `window.history.pushState({}, '', ${JSON.stringify(routePath)}); window.dispatchEvent(new PopStateEvent('popstate'));`
      ).catch(() => mainWindow.loadURL(targetUrl))
    }
  }
}

function setupTray() {
  if (tray) return
  const iconPath = resolveAppIconPath()
  if (!iconPath) return
  const trayImg = nativeImage.createFromPath(iconPath)
  tray = new Tray(trayImg)
  tray.setToolTip('LABOLAB · 骑行数据实验室')

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示 LABOLAB',
      click: () => showAndFocusWindow(),
    },
    { type: 'separator' },
    {
      label: '总览 (Overview)',
      click: () => showAndFocusWindow('/'),
    },
    {
      label: '日历 (Calendar)',
      click: () => showAndFocusWindow('/calendar'),
    },
    {
      label: '骑行台 (Trainer)',
      click: () => showAndFocusWindow('/trainer'),
    },
    {
      label: '地图 (Map)',
      click: () => showAndFocusWindow('/geo'),
    },
    { type: 'separator' },
    {
      label: '退出 LABOLAB',
      click: () => {
        isQuitting = true
        app.quit()
      },
    },
  ])

  tray.setContextMenu(contextMenu)
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused()) {
      mainWindow.hide()
    } else {
      showAndFocusWindow()
    }
  })
  tray.on('double-click', () => showAndFocusWindow())
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showAndFocusWindow()
  })
}

let updaterState = {
  status: 'idle', // idle | checking | available | not-available | downloading | downloaded | error
  currentVersion: app.getVersion(),
  availableVersion: null,
  releaseNotes: null,
  progress: 0,
  message: '',
}

function broadcastUpdater(patch) {
  updaterState = { ...updaterState, ...patch }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', updaterState)
  }
}

function setupAutoUpdater() {
  if (!autoUpdater) return
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('checking-for-update', () => {
    broadcastUpdater({ status: 'checking', message: '正在连接 GitHub Releases 检查新版本...' })
  })

  autoUpdater.on('update-available', (info) => {
    const notes =
      typeof info.releaseNotes === 'string'
        ? info.releaseNotes
        : Array.isArray(info.releaseNotes)
        ? info.releaseNotes.map((n) => n.note || '').join('\n')
        : null
    broadcastUpdater({
      status: 'available',
      availableVersion: info.version,
      releaseNotes: notes,
      progress: 0,
      message: `发现新版本 v${info.version}`,
    })
  })

  autoUpdater.on('update-not-available', () => {
    broadcastUpdater({
      status: 'not-available',
      availableVersion: null,
      progress: 0,
      message: `当前已是最新版本 (v${app.getVersion()})`,
    })
  })

  autoUpdater.on('download-progress', (p) => {
    const pct = Math.round(p.percent || 0)
    broadcastUpdater({
      status: 'downloading',
      progress: pct,
      message: `正在下载更新 ${pct}%`,
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    broadcastUpdater({
      status: 'downloaded',
      availableVersion: info.version,
      progress: 100,
      message: `v${info.version} 已下载完成，点击重启即可完成升级`,
    })
  })

  autoUpdater.on('error', (err) => {
    const rawMsg = err instanceof Error ? err.message : String(err)
    if (
      /No published versions on GitHub/i.test(rawMsg) ||
      /Cannot find latest\.yml/i.test(rawMsg) ||
      /\b404\b/.test(rawMsg)
    ) {
      broadcastUpdater({
        status: 'not-available',
        availableVersion: null,
        progress: 0,
        message: `当前已是最新版本 (v${app.getVersion()})`,
      })
      return
    }
    broadcastUpdater({ status: 'error', message: rawMsg })
  })
}

ipcMain.handle('updater:get-state', () => updaterState)

ipcMain.handle('updater:check', async () => {
  if (!autoUpdater || !app.isPackaged) {
    broadcastUpdater({
      status: 'not-available',
      message: `开发模式或未配置在线发布 (v${app.getVersion()})`,
    })
    return updaterState
  }
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    // Handled by error listener
  }
  return updaterState
})

ipcMain.handle('updater:download', async () => {
  if (!autoUpdater || !app.isPackaged) return updaterState
  try {
    await autoUpdater.downloadUpdate()
  } catch (err) {
    broadcastUpdater({ status: 'error', message: String(err) })
  }
  return updaterState
})

ipcMain.handle('updater:install', () => {
  if (!autoUpdater || !app.isPackaged) return
  isQuitting = true
  stopBackend()
  autoUpdater.quitAndInstall(false, true)
})

ipcMain.handle('bluetooth:select', (_event, deviceId) => {
  if (pendingBluetoothCallback) {
    const cb = pendingBluetoothCallback
    pendingBluetoothCallback = null
    try {
      cb(deviceId || '')
    } catch {
      // ignore
    }
  }
  return { ok: true }
})

ipcMain.handle('bluetooth:cancel', () => {
  if (pendingBluetoothCallback) {
    const cb = pendingBluetoothCallback
    pendingBluetoothCallback = null
    try {
      cb('')
    } catch {
      // ignore
    }
  }
  return { ok: true }
})

function findFreePort(preferred = 8765) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    server.on('error', () => {
      const fallback = net.createServer()
      fallback.unref()
      fallback.listen(0, '127.0.0.1', () => {
        const port = fallback.address().port
        fallback.close(() => resolve(port))
      })
    })
    server.listen(preferred, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

function waitForHealth(port, timeoutMs = 25000) {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        if (res.statusCode === 200) {
          res.resume()
          resolve(true)
        } else {
          res.resume()
          retry()
        }
      })
      req.on('error', retry)
      req.setTimeout(1000, () => {
        req.destroy()
        retry()
      })
    }
    const retry = () => {
      if (Date.now() - start > timeoutMs) {
        reject(new Error('Labolab 本地数据引擎启动超时'))
      } else {
        setTimeout(check, 250)
      }
    }
    check()
  })
}

function startBackend(port) {
  const dataDir = path.join(app.getPath('userData'), 'labolab_data')
  fs.mkdirSync(dataDir, { recursive: true })

  const env = {
    ...process.env,
    LABOLAB_HOST: '127.0.0.1',
    LABOLAB_PORT: String(port),
    LABOLAB_DATA_DIR: dataDir,
  }

  if (app.isPackaged) {
    const exePath = path.join(process.resourcesPath, 'backend', 'labolab-server.exe')
    backendProc = spawn(exePath, [], { env, windowsHide: true, stdio: 'ignore' })
  } else {
    const pyPath = path.resolve(__dirname, '..', 'backend', '.venv', 'Scripts', 'python.exe')
    const cwd = path.resolve(__dirname, '..', 'backend')
    backendProc = spawn(pyPath, ['-m', 'app.server_entry'], { cwd, env, windowsHide: true, stdio: 'inherit' })
  }

  backendProc.on('exit', () => {
    backendProc = null
  })
}

function stopBackend() {
  if (!backendProc) return
  try {
    if (process.platform === 'win32' && backendProc.pid) {
      spawn('taskkill', ['/pid', String(backendProc.pid), '/f', '/t'], { windowsHide: true })
    } else {
      backendProc.kill('SIGTERM')
    }
  } catch {
    // ignore
  }
  backendProc = null
}

async function createWindow() {
  setupAutoUpdater()
  setupTray()

  const iconPath = resolveAppIconPath()

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    title: 'LABOLAB',
    icon: iconPath,
    backgroundColor: '#f7f7fa',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#3f3f46',
      height: 32,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  })

  mainWindow.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault()
      mainWindow.hide()
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(`http://127.0.0.1:${backendPort}`)) {
      shell.openExternal(url)
      return { action: 'deny' }
    }
    return { action: 'allow' }
  })

  mainWindow.webContents.on('select-bluetooth-device', (event, deviceList, callback) => {
    event.preventDefault()
    pendingBluetoothCallback = callback
    const cleanList = (deviceList || []).map((d) => ({
      deviceId: d.deviceId,
      deviceName: d.deviceName || '未知蓝牙设备',
    }))
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('bluetooth:devices', cleanList)
    }
  })

  await mainWindow.loadFile(path.join(__dirname, 'splash.html'))

  try {
    backendPort = await findFreePort(8765)
    startBackend(backendPort)
    await waitForHealth(backendPort)
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(`http://127.0.0.1:${backendPort}`)
    }
  } catch (err) {
    dialog.showErrorBox('Labolab 启动失败', String(err.message || err))
    app.quit()
  }
}

app.whenReady().then(createWindow)

app.on('window-all-closed', () => {
  if (isQuitting || !tray) {
    stopBackend()
    app.quit()
  }
})

app.on('before-quit', () => {
  isQuitting = true
  if (tray) {
    tray.destroy()
    tray = null
  }
  stopBackend()
})
