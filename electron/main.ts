// electron/main.ts - Secure Electron Desktop Application Lifecycle
import { app, BrowserWindow, ipcMain, shell, dialog, nativeImage, Tray, Menu } from 'electron';
import path from 'path';
import fs from 'fs';
import {
  LanDesktopConfig,
  loadLanConfig,
  saveLanConfig,
  getLocalLanIps,
  testLanHostConnection,
} from './lanConfig';

// Dynamically load the bundled standalone server or local development server
let startServer: (port?: number) => Promise<any>;
let stopServer: (() => Promise<void>) | null = null;
try {
  const s = require('../dist-server/index');
  startServer = s.startServer;
  stopServer = s.stopServer || null;
} catch {
  try {
    const s = require('../../dist-server/index');
    startServer = s.startServer;
    stopServer = s.stopServer || null;
  } catch {
    const s = require('../src/server/index');
    startServer = s.startServer;
    stopServer = s.stopServer || null;
  }
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let hasShownTrayHint = false;
let activeLanConfig: LanDesktopConfig = {
  role: 'STANDALONE',
  hostIp: '',
  port: 4200,
  deviceId: '',
  deviceName: 'Office PC',
  minimizeToTray: true,
  autoStartOnBoot: false,
};
let activeAppOrigin = 'http://127.0.0.1:4200';
const launchedHidden = process.argv.includes('--hidden');

function resolveWritableDir(preferredDir: string, fallbackDir: string): string {
  try {
    if (!fs.existsSync(preferredDir)) {
      fs.mkdirSync(preferredDir, { recursive: true });
    }
    fs.accessSync(preferredDir, fs.constants.W_OK);
    return preferredDir;
  } catch (err) {
    console.warn('[Electron] Directory not writable, falling back:', preferredDir, err);
    try {
      if (!fs.existsSync(fallbackDir)) {
        fs.mkdirSync(fallbackDir, { recursive: true });
      }
    } catch (innerErr) {
      console.error('[Electron] Error creating fallback directory:', innerErr);
    }
    return fallbackDir;
  }
}

// Isolate Chromium userData & single-instance lock per launch mode so dev / portable instances
// never hijack or block the installed desktop application's single-instance lock.
const defaultUserDataDir = app.getPath('userData');
let resolvedDataDir = '';

if (process.env.APP_DATA_DIR) {
  resolvedDataDir = resolveWritableDir(process.env.APP_DATA_DIR, path.join(defaultUserDataDir, 'data'));
} else if (process.env.PORTABLE_EXECUTABLE_DIR) {
  const portableDataDir = path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'data');
  resolvedDataDir = resolveWritableDir(portableDataDir, path.join(defaultUserDataDir, 'data'));
  if (resolvedDataDir === portableDataDir) {
    app.setPath('userData', path.join(portableDataDir, 'electron-profile'));
  }
} else if (!app.isPackaged) {
  const devUserDataDir = path.join(app.getPath('appData'), 'enterprise-invoice-manager-dev');
  app.setPath('userData', devUserDataDir);
  resolvedDataDir = resolveWritableDir(path.join(devUserDataDir, 'data'), path.join(defaultUserDataDir, 'data'));
} else {
  resolvedDataDir = resolveWritableDir(
    path.join(defaultUserDataDir, 'data'),
    path.join(app.getPath('temp'), 'enterprise-invoice-manager-data')
  );
}

process.env.APP_DATA_DIR = resolvedDataDir;

// Ensure single instance lock so multiple clicks do not collide or lock files
console.log('[Electron] Checking single instance lock...');
const gotSingleLock = app.requestSingleInstanceLock();
console.log('[Electron] Got single instance lock:', gotSingleLock);
if (!gotSingleLock) {
  console.warn('[Electron] Could not get single instance lock, quitting this instance');
  app.quit();
} else {
  app.on('second-instance', () => {
    console.log('[Electron] Second instance launched, restoring main window');
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      mainWindow.moveTop();
    } else if (app.isReady()) {
      createMainWindow().catch((err) => console.error('[Electron] Failed to recreate window:', err));
    }
  });

  app.whenReady().then(async () => {
    console.log('[Electron] app.whenReady fired');
    // Remove default legacy Win32 application menu (File, Edit, View, Window)
    Menu.setApplicationMenu(null);
    // 1. Ensure persistent application data directory exists
    if (!fs.existsSync(resolvedDataDir)) {
      fs.mkdirSync(resolvedDataDir, { recursive: true });
    }
    process.env.APP_DATA_DIR = resolvedDataDir;

    // 2. Load Direct Desktop-to-Desktop LAN configuration
    activeLanConfig = loadLanConfig(resolvedDataDir);
    console.log('[Electron] Loaded LAN config:', activeLanConfig.role, activeLanConfig.hostIp || 'local', activeLanConfig.port);

    let connectToRemoteHost = false;
    if (activeLanConfig.role === 'LAN_CLIENT' && activeLanConfig.hostIp) {
      let resolvedRemote = false;
      let initialAttempts = 0;
      while (!resolvedRemote) {
        initialAttempts++;
        console.log(`[Electron] Auto-connecting to Main Office Server at ${activeLanConfig.hostIp}:${activeLanConfig.port} (Attempt ${initialAttempts})...`);
        const probe = await testLanHostConnection(activeLanConfig.hostIp, activeLanConfig.port, 4000);
        if (probe.success) {
          connectToRemoteHost = true;
          activeAppOrigin = `http://${activeLanConfig.hostIp}:${activeLanConfig.port}`;
          console.log(`[Electron] Successfully connected to Main Office Server at ${activeAppOrigin}`);
          resolvedRemote = true;
          break;
        }

        // Automatically retry 3 times without disturbing the user (allows Tailscale or WiFi to settle on boot)
        if (initialAttempts < 3) {
          console.log('[Electron] Server not reachable yet, waiting 1500ms before next automatic retry...');
          await new Promise((res) => setTimeout(res, 1500));
          continue;
        }

        const choice = await dialog.showMessageBox({
          type: 'warning',
          title: 'Main Office Server Unreachable',
          message: `Could not connect to Main Office Server at ${activeLanConfig.hostIp}:${activeLanConfig.port}.`,
          detail:
            `Server IP "${activeLanConfig.hostIp}" is permanently saved.\n\nMake sure the Main Office PC is powered on and connected to Tailscale or office LAN.\n\nClick "Retry Connection" to try again, or "Open Offline (Local PC)" to continue for this session without changing your saved server IP.`,
          buttons: ['Retry Connection', 'Open Offline (Keeps Saved Server IP)', 'Exit'],
          defaultId: 0,
          cancelId: 2,
        });
        if (choice.response === 0) {
          continue;
        } else if (choice.response === 1) {
          resolvedRemote = true;
          connectToRemoteHost = false;
          // CRITICAL: NEVER erase activeLanConfig.role or hostIp in lan-config.json!
          // We run locally for this session only, while keeping the saved server IP intact for next launch.
          console.log('[Electron] Running in temporary offline mode for this session only; keeping saved server IP intact.');
        } else {
          app.quit();
          return;
        }
      }
    }

    // 3. Start local embedded backend server (unless connected as a remote LAN Client)
    if (!connectToRemoteHost) {
      process.env.SERVER_HOST = activeLanConfig.role === 'LAN_HOST' ? '0.0.0.0' : '127.0.0.1';
      try {
        await startServer(activeLanConfig.port || 4200);
        const boundPort = process.env.ACTUAL_SERVER_PORT || String(activeLanConfig.port || 4200);
        activeAppOrigin = `http://127.0.0.1:${boundPort}`;
        if (Number(boundPort) !== activeLanConfig.port) {
          // startServer may move to the next free port; persist it so the host
          // advertises the port that staff computers can actually reach.
          activeLanConfig = saveLanConfig(resolvedDataDir, { ...activeLanConfig, port: Number(boundPort) });
        }
        console.log(`[Server] Backend successfully started on ${process.env.SERVER_HOST}:${boundPort}`);
      } catch (err: any) {
        console.warn('[Server] Server active or bound:', err.message);
        const boundPort = process.env.ACTUAL_SERVER_PORT || String(activeLanConfig.port || 4200);
        activeAppOrigin = `http://127.0.0.1:${boundPort}`;
      }
    }

    // 4. Create system tray for background Office Host mode & create main window
    if (activeLanConfig.role === 'LAN_HOST' && activeLanConfig.minimizeToTray) {
      ensureHostTray();
    }
    console.log('[Electron] Invoking createMainWindow()...');
    await createMainWindow();
    console.log('[Electron] Main window created successfully');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });
}

function loadSavedSoftwareIcon() {
  try {
    const candidatePaths = [
      path.join(app.getAppPath(), 'assets', 'icons', 'icon.png'),
      path.join(process.resourcesPath || '', 'assets', 'icons', 'icon.png'),
    ];
    for (const iconPath of candidatePaths) {
      if (fs.existsSync(iconPath)) {
        const img = nativeImage.createFromPath(iconPath);
        if (!img.isEmpty()) {
          return img;
        }
      }
    }
  } catch (err) {
    console.warn('[Electron] Could not load default software icon:', err);
  }
  return undefined;
}

function getTrayIconImage() {
  const saved = loadSavedSoftwareIcon();
  if (saved && !saved.isEmpty()) return saved.resize({ width: 16, height: 16 });
  // Built-in crisp 16x16 blue PNG fallback icon so Tray always renders cleanly on Windows
  const fallbackSvg =
    'data:image/svg+xml;base64,' +
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#2563eb"/><text x="50%" y="56%" dominant-baseline="middle" text-anchor="middle" fill="white" font-size="20" font-family="Arial" font-weight="bold">E</text></svg>'
    ).toString('base64');
  return nativeImage.createFromDataURL(fallbackSvg).resize({ width: 16, height: 16 });
}

function ensureHostTray() {
  if (tray) return;
  try {
    tray = new Tray(getTrayIconImage());
    const ips = getLocalLanIps();
    const port = process.env.ACTUAL_SERVER_PORT || String(activeLanConfig.port || 4200);
    const ipLabel = ips.length > 0 ? `${ips[0]}:${port}` : `Port ${port}`;
    tray.setToolTip(`Enterprise Management — Office Host Active (${ipLabel})`);

    const menu = Menu.buildFromTemplate([
      {
        label: `Office Host Running (${ipLabel})`,
        enabled: false,
      },
      { type: 'separator' },
      {
        label: 'Open Enterprise Management',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          } else {
            createMainWindow().catch(() => {});
          }
        },
      },
      { type: 'separator' },
      {
        label: 'Quit Office Host Server',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on('double-click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (err) {
    console.warn('[Electron] Could not initialize system tray:', err);
  }
}

async function createMainWindow() {
  const savedIcon = loadSavedSoftwareIcon();
  const startHiddenInTray = launchedHidden && activeLanConfig.role === 'LAN_HOST' && activeLanConfig.minimizeToTray;
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 840,
    minWidth: 1024,
    minHeight: 700,
    center: true,
    title: 'Enterprise Management',
    ...(savedIcon ? { icon: savedIcon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    autoHideMenuBar: true,
    ...(process.platform === 'win32'
      ? {
          frame: false,
        }
      : {}),
    show: !startHiddenInTray,
    backgroundColor: '#ffffff',
  });

  // Secure Window Open Handler: Deny in-app new windows and open external http/https links in default OS browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
      shell.openExternal(url).catch((err) => console.error('[Electron] Failed to open external URL:', err));
    }
    return { action: 'deny' };
  });

  // Navigation Guard: Prevent top-level navigation away from the active local or configured LAN office server
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const activePort = process.env.ACTUAL_SERVER_PORT || String(activeLanConfig.port || 4200);
    let isAllowed = false;
    try {
      const parsed = new URL(url);
      const targetOrigin = `${parsed.protocol}//${parsed.host}`;
      if (targetOrigin === activeAppOrigin) {
        isAllowed = true;
      } else if (
        parsed.protocol === 'http:' &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
        parsed.port === activePort
      ) {
        isAllowed = true;
      } else if (parsed.protocol === 'file:' && parsed.pathname.endsWith('/dist/index.html')) {
        isAllowed = true;
      }
    } catch {
      isAllowed = false;
    }

    if (!isAllowed) {
      event.preventDefault();
      if (url.startsWith('http://') || url.startsWith('https://')) {
        shell.openExternal(url).catch((err) => console.error('[Electron] Failed to open external URL:', err));
      }
    }
  });

  mainWindow.webContents.on('console-message', (details: any) => {
    const message = details?.message || '';
    if (message) {
      console.log(`[Renderer Console] ${message}`);
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    console.log('[Electron] WebContents did-finish-load');
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error(`[Electron] WebContents did-fail-load: ${errorCode} - ${errorDescription}`);
  });

  mainWindow.focus();
  mainWindow.moveTop();

  mainWindow.once('ready-to-show', () => {
    console.log('[Electron] ready-to-show event fired');
    if (mainWindow && !startHiddenInTray) {
      mainWindow.show();
      mainWindow.focus();
      mainWindow.moveTop();
    }
  });

  const appUrl = activeAppOrigin || `http://127.0.0.1:${process.env.ACTUAL_SERVER_PORT || '4200'}`;
  let loaded = false;

  // Clear session cache on launch to prevent stale script/styling execution across version updates
  try {
    if (mainWindow && mainWindow.webContents && mainWindow.webContents.session) {
      await mainWindow.webContents.session.clearCache();
    }
  } catch (cacheErr) {
    console.warn('[Electron] Failed to clear session cache:', cacheErr);
  }

  console.log(`[Electron] Loading application URL: ${appUrl}`);
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      await mainWindow.loadURL(appUrl);
      loaded = true;
      console.log(`[Electron] Successfully loaded ${appUrl} on attempt ${attempt}`);
      break;
    } catch (e: any) {
      console.warn(`[Electron] Attempt ${attempt} failed: ${e.message}, retrying in 500ms...`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  if (!loaded) {
    // Fallback: try loading the static build file directly if local server port was delayed
    const candidatePaths = [
      path.resolve(__dirname, '../../../dist/index.html'),
      path.resolve(__dirname, '../../dist/index.html'),
      path.resolve(__dirname, '../dist/index.html'),
      path.join(process.cwd(), 'dist/index.html'),
    ];
    const foundPath = candidatePaths.find((p) => fs.existsSync(p));
    if (foundPath) {
      console.log(`[Electron] Loading fallback static file: ${foundPath}`);
      await mainWindow.loadFile(foundPath);
    } else {
      dialog.showErrorBox(
        'Server Launch Timeout',
        'Could not connect to the local management service. Please restart the application.'
      );
    }
  }

  // Ensure window is visible (unless auto-started silently in Host System Tray mode)
  if (mainWindow && !mainWindow.isVisible() && !startHiddenInTray) {
    mainWindow.show();
    mainWindow.focus();
  }

  // Minimize to System Tray on close when running as Office LAN Host so staff PCs stay connected
  mainWindow.on('close', (event) => {
    if (!isQuitting && activeLanConfig.role === 'LAN_HOST' && activeLanConfig.minimizeToTray) {
      event.preventDefault();
      ensureHostTray();
      mainWindow?.hide();
      if (tray && !hasShownTrayHint && process.platform === 'win32') {
        hasShownTrayHint = true;
        try {
          tray.displayBalloon({
            title: 'Enterprise Management — Office Host Active',
            content:
              'Running quietly in the system tray so office staff PCs stay connected. Right-click this tray icon to quit completely.',
          });
        } catch {
          // ignore balloon errors
        }
      }
    }
  });

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('app:window-maximized-changed', true);
    }
  });

  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('app:window-maximized-changed', false);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC Handlers
ipcMain.handle('app:print', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  return new Promise((resolve) => {
    win.webContents.print({ silent: false, printBackground: true }, (success) => {
      resolve(success);
    });
  });
});

ipcMain.handle('app:get-printers', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return [];
  return win.webContents.getPrintersAsync();
});

ipcMain.handle('app:open-external', async (_, url: string) => {
  if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
    await shell.openExternal(url);
  }
});

ipcMain.handle('app:set-title-bar-theme', async () => {
  return process.platform === 'win32';
});

ipcMain.handle('app:window-minimize', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (win && !win.isDestroyed()) {
    win.minimize();
  }
});

ipcMain.handle('app:window-maximize', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (!win || win.isDestroyed()) return false;
  if (win.isMaximized()) {
    win.unmaximize();
  } else {
    win.maximize();
  }
  return win.isMaximized();
});

ipcMain.handle('app:window-close', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (win && !win.isDestroyed()) {
    win.close();
  }
});

ipcMain.handle('app:window-is-maximized', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  return win && !win.isDestroyed() ? win.isMaximized() : false;
});

ipcMain.handle('app:set-software-icon', async (event, dataUrl: string | null) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (win && !win.isDestroyed()) {
      if (dataUrl && typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
        const img = nativeImage.createFromDataURL(dataUrl);
        if (!img.isEmpty()) {
          win.setIcon(img);
        }
      }
    }

    // Refresh Windows Desktop and Start Menu shortcuts with the new icon
    try {
      let applyFn: any = null;
      try {
        applyFn = require('../dist-server/index').applySoftwareIconToDesktop;
      } catch {
        try {
          applyFn = require('../src/server/services/softwareIconService').applySoftwareIconToDesktop;
        } catch {}
      }
      if (typeof applyFn === 'function') {
        await applyFn(dataUrl);
      }
    } catch (iconUpdateErr) {
      console.warn('[Electron] Error syncing desktop shortcut icon:', iconUpdateErr);
    }

    return true;
  } catch (err) {
    console.warn('[Electron] Failed to update live window icon:', err);
    return false;
  }
});

// Direct Desktop-to-Desktop LAN IPC Handlers (stored locally per PC)
ipcMain.handle('app:get-lan-config', async () => {
  const config = loadLanConfig(resolvedDataDir);
  return {
    config,
    localIps: getLocalLanIps(),
    connectedUrl: activeAppOrigin,
    isElectron: true,
  };
});

ipcMain.handle('app:set-lan-config', async (_event, nextConfig: Partial<LanDesktopConfig>) => {
  const saved = saveLanConfig(resolvedDataDir, nextConfig || {});
  activeLanConfig = saved;

  // Configure Windows auto-start in background tray when Host Mode + autoStartOnBoot is enabled
  try {
    if (process.platform === 'win32' || process.platform === 'darwin') {
      const enableAutoStart = Boolean(saved.role === 'LAN_HOST' && saved.autoStartOnBoot);
      app.setLoginItemSettings({
        openAtLogin: enableAutoStart,
        args: enableAutoStart ? ['--hidden'] : [],
      });
    }
  } catch (err) {
    console.warn('[Electron] Unable to update OS login auto-start setting:', err);
  }

  if (saved.role === 'LAN_HOST' && saved.minimizeToTray) {
    ensureHostTray();
  }

  return {
    success: true,
    config: saved,
    localIps: getLocalLanIps(),
  };
});

ipcMain.handle('app:test-lan-host', async (_event, hostIp: string, port?: number) => {
  return testLanHostConnection(hostIp, port || 4200);
});

function createPreUpdateSafetyBackup(dataDir: string): string | null {
  try {
    const dbFile = path.join(dataDir, 'invoice_manager.sqlite3');
    if (fs.existsSync(dbFile)) {
      const backupDir = path.join(dataDir, 'backups');
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const dest = path.join(backupDir, `pre_update_safety_backup_${stamp}.sqlite3`);
      fs.copyFileSync(dbFile, dest);
      console.log('[Electron Updater] Created pre-update database backup:', dest);
      return dest;
    }
  } catch (err) {
    console.warn('[Electron Updater] Warning creating safety backup:', err);
  }
  return null;
}

function findTargetAsarPath(): string {
  if (app.isPackaged && process.resourcesPath) {
    return path.join(process.resourcesPath, 'app.asar');
  }
  const candidate = path.join(process.cwd(), 'version 2.0', 'win-unpacked', 'resources', 'app.asar');
  if (fs.existsSync(candidate)) return candidate;
  return path.join(process.resourcesPath || path.join(process.cwd(), 'resources'), 'app.asar');
}

function downloadFile(fileUrl: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(destPath);
    const parsed = new URL(fileUrl);
    const client = parsed.protocol === 'https:' ? require('https') : require('http');
    client.get(fileUrl, (response: any) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        file.close();
        return downloadFile(response.headers.location, destPath).then(resolve).catch(reject);
      }
      if (response.statusCode !== 200) {
        file.close();
        try { fs.unlinkSync(destPath); } catch {}
        return reject(new Error(`Server returned HTTP ${response.statusCode}`));
      }
      response.pipe(file);
      file.on('finish', () => {
        file.close();
        resolve();
      });
    }).on('error', (err: any) => {
      file.close();
      try { fs.unlinkSync(destPath); } catch {}
      reject(err);
    });
  });
}

function replaceAsarFile(sourceAsar: string, targetAsar: string): void {
  const targetDir = path.dirname(targetAsar);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  const stagedPath = targetAsar + '.staged';
  fs.copyFileSync(sourceAsar, stagedPath);

  const oldPath = targetAsar + '.old';
  if (fs.existsSync(oldPath)) {
    try { fs.unlinkSync(oldPath); } catch {}
  }

  if (fs.existsSync(targetAsar)) {
    try {
      fs.renameSync(targetAsar, oldPath);
    } catch {
      // If rename fails because file is locked, copy directly
      fs.copyFileSync(stagedPath, targetAsar);
      try { fs.unlinkSync(stagedPath); } catch {}
      return;
    }
  }
  fs.renameSync(stagedPath, targetAsar);
  try { fs.unlinkSync(oldPath); } catch {}
}

ipcMain.handle('app:get-app-version', async () => {
  return {
    version: app.getVersion() || '2.0.0',
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    dataDir: resolvedDataDir,
  };
});

ipcMain.handle('app:install-offline-update', async (_event, opts?: { filePath?: string }) => {
  try {
    let chosenPath = opts?.filePath;
    if (!chosenPath) {
      const res = await dialog.showOpenDialog({
        title: 'Select Enterprise Management Update Package',
        filters: [
          { name: 'Update Package (*.asar, *.zip)', extensions: ['asar', 'zip'] },
          { name: 'All Files', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
        return { cancelled: true };
      }
      chosenPath = res.filePaths[0];
    }

    if (!fs.existsSync(chosenPath)) {
      return { success: false, error: 'Selected update file does not exist.' };
    }

    const stat = fs.statSync(chosenPath);
    if (stat.size < 1024 * 1024) {
      return { success: false, error: 'Update file is too small or invalid (must be a valid .asar package).' };
    }

    // 1. Safety backup of existing SQLite database
    const backupPath = createPreUpdateSafetyBackup(resolvedDataDir);
    console.log('[Electron Updater] Pre-update safety backup completed:', backupPath);

    // 2. Find target app.asar location
    const targetAsar = findTargetAsarPath();
    console.log('[Electron Updater] Target ASAR path:', targetAsar);

    // 3. Replace app.asar
    replaceAsarFile(chosenPath, targetAsar);
    console.log('[Electron Updater] ASAR replacement successful.');

    // 4. Schedule relaunch
    setTimeout(() => {
      isQuitting = true;
      app.relaunch();
      app.exit(0);
    }, 1500);

    return {
      success: true,
      message: 'Update installed successfully! Relaunching Enterprise Management in 2 seconds...',
      backupPath,
    };
  } catch (err: any) {
    console.error('[Electron Updater] Failed to install update:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('app:export-update-package', async () => {
  try {
    const releaseUpdateDir = path.join(process.cwd(), 'release', 'Enterprise-Invoice-Update');
    const targetAsar = findTargetAsarPath();

    if (!fs.existsSync(releaseUpdateDir)) {
      fs.mkdirSync(releaseUpdateDir, { recursive: true });
    }

    if (fs.existsSync(targetAsar)) {
      fs.copyFileSync(targetAsar, path.join(releaseUpdateDir, 'app.asar'));
    }

    await shell.openPath(releaseUpdateDir);
    return { success: true, path: releaseUpdateDir };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('app:update-from-lan', async () => {
  try {
    if (!activeLanConfig.hostIp) {
      return { success: false, error: 'Main Office PC IP address is not configured. Please check LAN settings.' };
    }
    const updateUrl = `http://${activeLanConfig.hostIp}:${activeLanConfig.port}/api/system/update-bundle`;
    const tempDir = path.join(resolvedDataDir, 'temp');
    if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
    const tempFile = path.join(tempDir, `lan_update_${Date.now()}.asar`);

    console.log(`[Electron Updater] Downloading update from LAN: ${updateUrl}`);
    await downloadFile(updateUrl, tempFile);

    const stat = fs.statSync(tempFile);
    if (stat.size < 5 * 1024 * 1024) {
      try { fs.unlinkSync(tempFile); } catch {}
      return { success: false, error: 'Downloaded update package from Main PC is invalid or incomplete.' };
    }

    // Safety backup of database
    const backupPath = createPreUpdateSafetyBackup(resolvedDataDir);

    // Target asar
    const targetAsar = findTargetAsarPath();
    replaceAsarFile(tempFile, targetAsar);
    try { fs.unlinkSync(tempFile); } catch {}

    setTimeout(() => {
      isQuitting = true;
      app.relaunch();
      app.exit(0);
    }, 1500);

    return {
      success: true,
      message: 'Update downloaded from Main Office PC and installed successfully! Relaunching in 2 seconds...',
      backupPath,
    };
  } catch (err: any) {
    return { success: false, error: 'Failed to update from Main Office PC: ' + err.message };
  }
});

ipcMain.handle('app:factory-reset', async () => {
  try {
    console.log('[Electron] Executing Desktop Factory Reset & Storage Clear...');
    if (mainWindow && mainWindow.webContents && mainWindow.webContents.session) {
      await mainWindow.webContents.session.clearStorageData().catch(() => {});
      await mainWindow.webContents.session.clearCache().catch(() => {});
    }
    const cleanLanConfig: LanDesktopConfig = {
      role: 'STANDALONE',
      hostIp: '',
      port: 4200,
      deviceId: 'pc-main-workstation',
      deviceName: 'Main Workstation',
      staffName: '',
      minimizeToTray: true,
      autoStartOnBoot: false,
    };
    saveLanConfig(resolvedDataDir, cleanLanConfig);
    return { success: true };
  } catch (err: any) {
    console.error('[Electron] Factory reset error:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('app:relaunch', async () => {
  isQuitting = true;
  app.relaunch();
  app.exit(0);
  return true;
});

ipcMain.handle('app:select-folder', async (_event, defaultPath?: string) => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Folder for Saving Documents',
    defaultPath: defaultPath || undefined,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return null;
  }
  return res.filePaths[0];
});

ipcMain.handle('app:save-file-locally', async (_event, params: { folderPath: string; filename: string; fileBase64: string }) => {
  try {
    const { folderPath, filename, fileBase64 } = params;
    if (!folderPath || !filename || !fileBase64) {
      return { success: false, error: 'Missing required parameters (folderPath, filename, fileBase64)' };
    }
    const trimmedFolder = String(folderPath).trim();
    if (
      /[\x00-\x1f]/.test(trimmedFolder) ||
      trimmedFolder.startsWith('\\\\') ||
      trimmedFolder.startsWith('//') ||
      trimmedFolder.split(/[\\/]+/).some((seg) => seg === '..') ||
      !path.isAbsolute(trimmedFolder)
    ) {
      return { success: false, error: 'Invalid or unsafe folder path.' };
    }
    const resolvedFolder = path.resolve(trimmedFolder);
    const parsedRoot = path.parse(resolvedFolder).root;
    if (resolvedFolder === parsedRoot) {
      return { success: false, error: 'Cannot save directly to a bare drive root.' };
    }
    const lowerPath = resolvedFolder.replace(/\//g, '\\').toLowerCase().replace(/^[a-z]:/, '');
    const forbiddenSubpaths = [
      '\\windows',
      '\\program files',
      '\\program files (x86)',
      '\\programdata',
      '\\system32',
      '\\syswow64',
      '\\start menu\\programs\\startup',
      '\\appdata\\roaming\\microsoft\\windows',
      '\\$recycle.bin',
    ];
    if (forbiddenSubpaths.some((bad) => lowerPath === bad || lowerPath.startsWith(bad + '\\') || lowerPath.includes(bad + '\\'))) {
      return { success: false, error: 'Target folder points to a protected system directory and is not permitted.' };
    }

    if (!fs.existsSync(resolvedFolder)) {
      fs.mkdirSync(resolvedFolder, { recursive: true });
    }
    const realFolder = fs.realpathSync(resolvedFolder);
    const baseName = path.basename(String(filename)).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/\.{2,}/g, '_').replace(/^[._-]+|[._-]+$/g, '');
    const safeBase = baseName || 'document';
    const cleanName = safeBase.endsWith('.pdf') ? safeBase : `${safeBase}.pdf`;
    const fullPath = path.resolve(realFolder, cleanName);
    if (!fullPath.startsWith(realFolder + path.sep)) {
      return { success: false, error: 'Resolved file path escaped target directory.' };
    }
    const buffer = Buffer.from(fileBase64, 'base64');
    fs.writeFileSync(fullPath, buffer);
    return { success: true, savedPath: fullPath };
  } catch (err: any) {
    console.error('[Electron] Error saving file locally:', err);
    return { success: false, error: err.message };
  }
});

app.on('before-quit', async (event) => {
  if (isQuitting) return;
  isQuitting = true;
  if (stopServer) {
    try {
      console.log('[Electron] Shutting down embedded Express server...');
      await stopServer();
      console.log('[Electron] Server stopped cleanly.');
    } catch (err) {
      console.warn('[Electron] Error during server shutdown:', err);
    }
  }
});

app.on('window-all-closed', async () => {
  if (activeLanConfig.role === 'LAN_HOST' && activeLanConfig.minimizeToTray && !isQuitting) {
    return; // Keep running silently in system tray for office staff PCs
  }
  if (process.platform !== 'darwin') {
    if (stopServer) {
      try {
        await stopServer();
      } catch {
        // ignore
      }
    }
    app.quit();
  }
});
