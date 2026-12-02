// electron/preload.ts - Secure Preload Context Isolation Bridge
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  version: process.versions.electron,
  printDocument: () => ipcRenderer.invoke('app:print'),
  getPrinters: () => ipcRenderer.invoke('app:get-printers'),
  openExternal: (url: string) => ipcRenderer.invoke('app:open-external', url),
  setSoftwareIcon: (dataUrl: string | null) => ipcRenderer.invoke('app:set-software-icon', dataUrl),
  setTitleBarTheme: (isDark: boolean) => ipcRenderer.invoke('app:set-title-bar-theme', isDark),
  windowMinimize: () => ipcRenderer.invoke('app:window-minimize'),
  windowMaximize: () => ipcRenderer.invoke('app:window-maximize'),
  windowClose: () => ipcRenderer.invoke('app:window-close'),
  windowIsMaximized: () => ipcRenderer.invoke('app:window-is-maximized'),
  onWindowMaximizedChange: (callback: (isMaximized: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, isMaximized: boolean) => callback(isMaximized);
    ipcRenderer.on('app:window-maximized-changed', handler);
    return () => ipcRenderer.removeListener('app:window-maximized-changed', handler);
  },
  getLanConfig: () => ipcRenderer.invoke('app:get-lan-config'),
  setLanConfig: (config: {
    role: 'STANDALONE' | 'LAN_HOST' | 'LAN_CLIENT';
    hostIp?: string;
    port?: number;
    deviceName?: string;
    staffName?: string;
    minimizeToTray?: boolean;
    autoStartOnBoot?: boolean;
  }) => ipcRenderer.invoke('app:set-lan-config', config),
  testLanHost: (hostIp: string, port?: number) => ipcRenderer.invoke('app:test-lan-host', hostIp, port),
  relaunchApp: () => ipcRenderer.invoke('app:relaunch'),
  getAppVersion: () => ipcRenderer.invoke('app:get-app-version'),
  installOfflineUpdate: (opts?: { filePath?: string }) => ipcRenderer.invoke('app:install-offline-update', opts),
  exportUpdatePackage: () => ipcRenderer.invoke('app:export-update-package'),
  updateFromLan: () => ipcRenderer.invoke('app:update-from-lan'),
  factoryReset: () => ipcRenderer.invoke('app:factory-reset'),
  selectFolder: (defaultPath?: string) => ipcRenderer.invoke('app:select-folder', defaultPath),
  saveFileLocally: (params: { folderPath: string; filename: string; fileBase64: string }) =>
    ipcRenderer.invoke('app:save-file-locally', params),
});
