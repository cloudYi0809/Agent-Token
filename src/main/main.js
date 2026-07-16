const { app, BrowserWindow, ipcMain, Tray, nativeImage, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { registerIpcHandlers, refreshData } = require('./ipc');
const store = require('../core/store');
const codexAppServer = require('./codex-app-server');

let mainWindow;
let islandWindow;
let tray;
let isQuitting = false;
const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) app.quit();

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) showFromTray();
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.moveTop();
    mainWindow.focus();
  }
});

const MINI_SIZE = { width: 332, height: 570 };
const NORMAL_SIZE = { width: 920, height: 680 };
const ISLAND_SIZE = { width: 590, height: 80 };
const MINI_LAYOUT_VERSION = 3;
const NORMAL_LAYOUT_VERSION = 2;
const LAUNCH_AGENT_LABEL = 'com.mycodex.token-usage-tracker';

function xmlEscape(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  }[char]));
}

function getLaunchAgentPath() {
  return path.join(os.homedir(), 'Library', 'LaunchAgents', `${LAUNCH_AGENT_LABEL}.plist`);
}

function setAutoLaunch(enabled) {
  if (process.platform !== 'darwin') {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    return { enabled: Boolean(enabled), method: 'login-item' };
  }

  // Packaged apps can use the native main-app login service directly.
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled), type: 'mainAppService' });
    const settings = app.getLoginItemSettings({ type: 'mainAppService' });
    return { enabled: settings.openAtLogin, method: 'login-item', status: settings.status };
  }

  // During local development Electron.app alone does not know which project to
  // launch. A LaunchAgent preserves both the Electron executable and this app path.
  const plistPath = getLaunchAgentPath();
  if (!enabled) {
    try { fs.unlinkSync(plistPath); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    return { enabled: false, method: 'launch-agent' };
  }

  fs.mkdirSync(path.dirname(plistPath), { recursive: true });
  const projectPath = app.getAppPath();
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LAUNCH_AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(process.execPath)}</string>
    <string>${xmlEscape(projectPath)}</string>
    <string>--hidden</string>
  </array>
  <key>WorkingDirectory</key><string>${xmlEscape(projectPath)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>\n`;
  fs.writeFileSync(plistPath, plist, { encoding: 'utf8', mode: 0o644 });
  return { enabled: true, method: 'launch-agent', path: plistPath };
}

function getAutoLaunchStatus() {
  if (process.platform === 'darwin' && !app.isPackaged) {
    return { enabled: fs.existsSync(getLaunchAgentPath()), method: 'launch-agent' };
  }
  const settings = app.getLoginItemSettings(process.platform === 'darwin' ? { type: 'mainAppService' } : undefined);
  return { enabled: settings.openAtLogin, method: 'login-item', status: settings.status };
}

function createTrayIcon() {
  // Use a real PNG template. SVG data URLs can produce an empty nativeImage in
  // some Electron/macOS combinations, leaving an invisible menu-bar item.
  const image = nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png'));
  if (image.isEmpty()) throw new Error('菜单栏图标加载失败');
  image.setTemplateImage(true);
  return image;
}

function positionWindowUnderTray() {
  if (!mainWindow || !tray) return;
  const trayBounds = tray.getBounds();
  const windowBounds = mainWindow.getBounds();
  const display = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y });
  const area = display.workArea;
  const x = Math.min(
    Math.max(Math.round(trayBounds.x + trayBounds.width / 2 - windowBounds.width / 2), area.x + 8),
    area.x + area.width - windowBounds.width - 8
  );
  const y = Math.min(trayBounds.y + trayBounds.height + 6, area.y + area.height - windowBounds.height - 8);
  mainWindow.setPosition(x, Math.max(y, area.y + 4), false);
}

function showFromTray() {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  if (!mainWindow) return;

  if (mainWindow.isVisible()) {
    mainWindow.hide();
    return;
  }

  if (mainWindow.isMinimized()) mainWindow.restore();
  const config = store.loadConfig();
  if ((config.mode || 'mini') === 'mini') positionWindowUnderTray();
  // A menu-bar-only app has no Dock activation to bring it forward. Explicitly
  // reveal it on the current Space and focus it after show() so a previously
  // hidden window reliably returns when the status icon is clicked.
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.show();
  mainWindow.moveTop();
  mainWindow.focus();
  app.focus({ steal: true });
  setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
    mainWindow.moveTop();
    mainWindow.focus();
    mainWindow.setVisibleOnAllWorkspaces(false, { visibleOnFullScreen: true });
  }, 80);
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('My Codex · Token 用量');
  tray.setIgnoreDoubleClickEvents(true);
  tray.on('click', showFromTray);
}

function positionIsland() {
  if (!islandWindow || islandWindow.isDestroyed()) return;
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const x = Math.round(area.x + (area.width - ISLAND_SIZE.width) / 2);
  // Keep the capsule clear of the menu bar/notch while retaining the
  // top-centre "Dynamic Island" placement.
  islandWindow.setPosition(x, area.y + 7, false);
}

function notifyIslandVisibility(visible) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('island-visibility-changed', Boolean(visible));
  }
}

function notifyAppTheme(theme) {
  for (const window of [mainWindow, islandWindow]) {
    if (window && !window.isDestroyed()) window.webContents.send('app-theme-changed', theme);
  }
}

function setIslandVisible(visible, persist = true) {
  const next = Boolean(visible);
  if (!islandWindow || islandWindow.isDestroyed()) createIslandWindow();
  if (!islandWindow) return false;
  if (next) {
    positionIsland();
    islandWindow.showInactive();
    islandWindow.moveTop();
  } else {
    islandWindow.hide();
  }
  if (persist) {
    const config = store.loadConfig();
    config.islandVisible = next;
    store.saveConfig(config);
  }
  notifyIslandVisibility(next);
  return next;
}

function createIslandWindow() {
  if (islandWindow && !islandWindow.isDestroyed()) return islandWindow;
  islandWindow = new BrowserWindow({
    width: ISLAND_SIZE.width,
    height: ISLAND_SIZE.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    acceptFirstMouse: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  islandWindow.setAlwaysOnTop(true, 'floating');
  islandWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  islandWindow.loadFile(path.join(__dirname, '..', 'renderer', 'island.html'));
  islandWindow.once('ready-to-show', () => {
    positionIsland();
    if (store.loadConfig().islandVisible !== false) islandWindow.showInactive();
    notifyIslandVisibility(islandWindow.isVisible());
  });
  islandWindow.on('closed', () => { islandWindow = null; });
  return islandWindow;
}

function loadWindowBounds() {
  const config = store.loadConfig();
  if ((config.mode || 'mini') === 'mini') return config.miniBounds || null;
  return config.normalBounds || config.windowBounds || null;
}

function saveWindowBounds() {
  if (!mainWindow) return;
  const bounds = mainWindow.getBounds();
  const isMaximized = mainWindow.isMaximized();
  const config = store.loadConfig();
  const key = config.mode === 'mini' ? 'miniBounds' : 'normalBounds';
  config[key] = { ...bounds, isMaximized };
  // Keep the legacy key in sync for upgrades from earlier builds.
  if (config.mode !== 'mini') config.windowBounds = config.normalBounds;
  store.saveConfig(config);
}

function createWindow() {
  const config = store.loadConfig();
  const startsMini = (config.mode || 'mini') === 'mini';
  const saved = loadWindowBounds();
  const needsCompactMiniMigration = startsMini && config.miniLayoutVersion !== MINI_LAYOUT_VERSION;
  const needsNormalMigration = !startsMini && config.normalLayoutVersion !== NORMAL_LAYOUT_VERSION;

  mainWindow = new BrowserWindow({
    width: needsCompactMiniMigration ? MINI_SIZE.width : (needsNormalMigration ? NORMAL_SIZE.width : (saved?.width || (startsMini ? MINI_SIZE.width : NORMAL_SIZE.width))),
    height: needsCompactMiniMigration ? MINI_SIZE.height : (needsNormalMigration ? NORMAL_SIZE.height : (saved?.height || (startsMini ? MINI_SIZE.height : NORMAL_SIZE.height))),
    minWidth: startsMini ? 310 : 720,
    minHeight: startsMini ? 520 : 560,
    x: saved?.x,
    y: saved?.y,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    backgroundColor: '#00000000',
    vibrancy: process.platform === 'darwin' ? 'under-window' : undefined,
    visualEffectState: process.platform === 'darwin' ? 'active' : undefined,
    roundedCorners: true,
    alwaysOnTop: startsMini ? true : (config.alwaysOnTop ?? config.windowBounds?.alwaysOnTop ?? false),
    alwaysOnTopLevel: startsMini ? 'floating' : undefined,
    resizable: !startsMini,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  if (needsCompactMiniMigration) {
    config.miniLayoutVersion = MINI_LAYOUT_VERSION;
    config.miniBounds = { ...mainWindow.getBounds(), isMaximized: false };
    store.saveConfig(config);
  }
  if (needsNormalMigration) {
    mainWindow.center();
    config.normalLayoutVersion = NORMAL_LAYOUT_VERSION;
    config.normalBounds = { ...mainWindow.getBounds(), isMaximized: false };
    store.saveConfig(config);
  }

  // 恢复最大化状态
  if (saved?.isMaximized) mainWindow.maximize();

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // 窗口移动/缩放时保存边界
  const saveDebounced = (() => {
    let t;
    return () => {
      clearTimeout(t);
      t = setTimeout(saveWindowBounds, 300);
    };
  })();
  mainWindow.on('resize', saveDebounced);
  mainWindow.on('move', saveDebounced);
  mainWindow.on('close', (event) => {
    if (process.platform === 'darwin' && !isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

// 置顶切换
ipcMain.handle('toggle-always-on-top', async () => {
  const next = !mainWindow.isAlwaysOnTop();
  mainWindow.setAlwaysOnTop(next);
  const config = store.loadConfig();
  config.alwaysOnTop = next;
  store.saveConfig(config);
  return next;
});

ipcMain.handle('get-always-on-top', async () => {
  return mainWindow ? mainWindow.isAlwaysOnTop() : false;
});

// 模式切换:正常模式 / 小窗口模式
async function setMiniMode(enabled) {
  if (!mainWindow) return false;
  const config = store.loadConfig();
  config.mode = enabled ? 'mini' : 'normal';
  store.saveConfig(config);

  if (enabled) {
    // Normal and mini windows keep independent bounds so neither mode crushes the other.
    config.normalBounds = mainWindow.getBounds();
    config.miniPrevAlwaysOnTop = mainWindow.isAlwaysOnTop();
    mainWindow.setResizable(false);
    mainWindow.setMinimumSize(310, 520);
    if (config.miniLayoutVersion !== MINI_LAYOUT_VERSION) {
      mainWindow.setSize(MINI_SIZE.width, MINI_SIZE.height);
      config.miniLayoutVersion = MINI_LAYOUT_VERSION;
    } else if (config.miniBounds) mainWindow.setBounds(config.miniBounds);
    else mainWindow.setSize(MINI_SIZE.width, MINI_SIZE.height);
    mainWindow.setSize(MINI_SIZE.width, MINI_SIZE.height);
    positionWindowUnderTray();
    // 小窗模式始终置顶,显示在所有窗口最顶层
    mainWindow.setAlwaysOnTop(true, 'floating');
  } else {
    config.miniBounds = mainWindow.getBounds();
    mainWindow.setResizable(true);
    mainWindow.setMinimumSize(720, 560);
    if (config.normalLayoutVersion !== NORMAL_LAYOUT_VERSION) {
      mainWindow.setSize(NORMAL_SIZE.width, NORMAL_SIZE.height);
      mainWindow.center();
      config.normalLayoutVersion = NORMAL_LAYOUT_VERSION;
    } else if (config.normalBounds) {
      mainWindow.setBounds(config.normalBounds);
    } else {
      mainWindow.setSize(NORMAL_SIZE.width, NORMAL_SIZE.height);
    }
    // 退出小窗:恢复用户原本的置顶偏好
    mainWindow.setAlwaysOnTop(config.miniPrevAlwaysOnTop ?? config.alwaysOnTop ?? false);
  }
  store.saveConfig(config);
  return enabled;
}

ipcMain.handle('set-mini-mode', async (_e, enabled) => {
  return setMiniMode(enabled);
});

ipcMain.handle('show-main-window', async () => {
  await setMiniMode(false);
  mainWindow.show();
  mainWindow.focus();
  return true;
});

ipcMain.handle('hide-window', async () => {
  mainWindow?.hide();
  return true;
});

ipcMain.handle('get-island-visible', async () => {
  return Boolean(islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible());
});

ipcMain.handle('set-island-visible', async (_event, visible) => {
  return setIslandVisible(visible);
});

ipcMain.handle('get-app-theme', async () => {
  const theme = store.loadConfig().theme;
  return theme === 'dark' || theme === 'light' ? theme : null;
});

ipcMain.handle('set-app-theme', async (_event, theme) => {
  const next = theme === 'dark' ? 'dark' : 'light';
  const config = store.loadConfig();
  config.theme = next;
  store.saveConfig(config);
  notifyAppTheme(next);
  return next;
});

ipcMain.handle('quit-app', async () => {
  isQuitting = true;
  app.quit();
  return true;
});

ipcMain.handle('get-auto-launch', async () => getAutoLaunchStatus());

ipcMain.handle('set-auto-launch', async (_event, enabled) => {
  const result = setAutoLaunch(Boolean(enabled));
  const config = store.loadConfig();
  config.autoLaunch = Boolean(enabled);
  store.saveConfig(config);
  return result;
});

ipcMain.handle('get-mode', async () => {
  const config = store.loadConfig();
  return config.mode || 'mini';
});

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  registerIpcHandlers();
  createTray();
  if (process.platform === 'darwin') app.dock?.hide();
  createWindow();
  createIslandWindow();
  if ((store.loadConfig().mode || 'mini') === 'mini') positionWindowUnderTray();
  if (process.argv.includes('--hidden')) mainWindow.hide();

  const startupConfig = store.loadConfig();
  if (startupConfig.autoLaunch !== false) {
    try { setAutoLaunch(true); } catch (err) { console.warn('[auto-launch] 配置失败:', err.message); }
  }

  // 启动时自动扫描
  try { await refreshData(); } catch (e) { console.error('启动扫描失败:', e); }

  // 定时刷新
  const config = store.loadConfig();
  if (config.autoRefreshMinutes > 0) {
    setInterval(() => { refreshData().catch(() => {}); }, config.autoRefreshMinutes * 60 * 1000);
  }

  screen.on('display-added', positionIsland);
  screen.on('display-removed', positionIsland);
  screen.on('display-metrics-changed', positionIsland);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  codexAppServer.dispose();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => codexAppServer.dispose());
