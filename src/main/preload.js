const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  refreshData:        ()               => ipcRenderer.invoke('refresh-data'),
  getFullDashboard:   (period, range)  => ipcRenderer.invoke('get-full-dashboard', period, range),
  getDashboard:       (period, range)  => ipcRenderer.invoke('get-dashboard', period, range),
  addManualRecord:    (record)         => ipcRenderer.invoke('add-manual-record', record),
  getConfig:          ()               => ipcRenderer.invoke('get-config'),
  saveConfig:         (config)         => ipcRenderer.invoke('save-config', config),
  exportData:         (format)         => ipcRenderer.invoke('export-data', format),
  clearData:          ()               => ipcRenderer.invoke('clear-data'),
  getPaths:           ()               => ipcRenderer.invoke('get-paths'),
  toggleAlwaysOnTop:  ()               => ipcRenderer.invoke('toggle-always-on-top'),
  getAlwaysOnTop:     ()               => ipcRenderer.invoke('get-always-on-top'),
  setMiniMode:        (enabled)        => ipcRenderer.invoke('set-mini-mode', enabled),
  getMode:            ()               => ipcRenderer.invoke('get-mode'),
  openCodexThread:    (threadId)       => ipcRenderer.invoke('open-codex-thread', threadId),
  showMainWindow:     ()               => ipcRenderer.invoke('show-main-window'),
  hideWindow:         ()               => ipcRenderer.invoke('hide-window'),
  getIslandVisible:   ()               => ipcRenderer.invoke('get-island-visible'),
  setIslandVisible:   (visible)        => ipcRenderer.invoke('set-island-visible', visible),
  onIslandVisibilityChanged: (cb) => {
    const handler = (_event, visible) => cb(Boolean(visible));
    ipcRenderer.on('island-visibility-changed', handler);
    return () => ipcRenderer.removeListener('island-visibility-changed', handler);
  },
  getAppTheme:        ()               => ipcRenderer.invoke('get-app-theme'),
  setAppTheme:        (theme)          => ipcRenderer.invoke('set-app-theme', theme),
  onAppThemeChanged:  (cb) => {
    const handler = (_event, theme) => cb(theme === 'dark' ? 'dark' : 'light');
    ipcRenderer.on('app-theme-changed', handler);
    return () => ipcRenderer.removeListener('app-theme-changed', handler);
  },
  quitApp:            ()               => ipcRenderer.invoke('quit-app'),
  getAutoLaunch:      ()               => ipcRenderer.invoke('get-auto-launch'),
  setAutoLaunch:      (enabled)        => ipcRenderer.invoke('set-auto-launch', enabled),
  shouldUseDarkColors: ()              => window.matchMedia('(prefers-color-scheme: dark)').matches,
  onThemeChanged:     (cb) => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e) => cb(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }
});
