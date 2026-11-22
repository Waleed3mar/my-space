const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, spawnSync, execFile } = require('child_process');
const http = require('http');
const os = require('os');
const { fileURLToPath } = require('url');

// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.
let mainWindow;
let pythonProcess;
let usbTunnelTimer;
let usbTunnelSweepRunning = false;
let usbSweepSkips = 0;
let rendererCloseApproved = false;
let rendererCloseRequestInFlight = false;
let usbTransportProbePromise = null;
let usbTransportSnapshot = {
  updatedAt: 0,
  usbTunnelReady: false,
  usbDeviceConnected: false,
  usbError: '',
};

const BACKEND_HOST = '127.0.0.1';
const BACKEND_PORT = Number(process.env.MY_SPACE_API_PORT || 18472);
const FRONTEND_PORT = Number(process.env.MY_SPACE_FRONTEND_PORT || 18473);
const BACKEND_STATUS_PATH = '/api/status';
const USB_LOCAL_PORT = 18472;
const TRUSTED_RENDERER_FILE_ROOT = path.resolve(__dirname, '..', 'frontend', 'dist');

const TRUSTED_RENDERER_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function isTrustedRendererUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol === 'file:') {
      const candidatePath = path.resolve(fileURLToPath(parsed));
      const relative = path.relative(TRUSTED_RENDERER_FILE_ROOT, candidatePath);
      return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    if (!TRUSTED_RENDERER_HOSTS.has(parsed.hostname)) return false;
    const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
    return port === FRONTEND_PORT;
  } catch {
    return false;
  }
}

function assertTrustedRenderer(event) {
  const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || '';
  if (!isTrustedRendererUrl(senderUrl)) {
    throw new Error('Rejected privileged IPC from an untrusted renderer');
  }
}

function normalizeExternalUrl(rawUrl) {
  const parsed = new URL(String(rawUrl || ''));
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http(s) links can be opened externally');
  }
  return parsed.toString();
}

function resolveAdbExecutable() {
  const executable = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const candidates = [
    process.env.MY_SPACE_ADB,
    process.env.ANDROID_SDK_ROOT && path.join(process.env.ANDROID_SDK_ROOT, 'platform-tools', executable),
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platform-tools', executable),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', executable),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return executable;
}

const ADB_EXECUTABLE = resolveAdbExecutable();

const APP_ICON_PATHS = {
  transparent: path.join(__dirname, 'assets', 'transpIco.png'),
  black: path.join(__dirname, 'assets', 'blackicon.png'),
};

const getWindowFromEvent = (event) => BrowserWindow.fromWebContents(event.sender);

ipcMain.handle('window:minimize', (event) => {
  assertTrustedRenderer(event);
  getWindowFromEvent(event)?.minimize();
});

ipcMain.handle('window:toggle-maximize', (event) => {
  assertTrustedRenderer(event);
  const target = getWindowFromEvent(event);
  if (!target) return false;
  if (target.isMaximized()) target.unmaximize();
  else target.maximize();
  return target.isMaximized();
});

ipcMain.handle('window:is-maximized', (event) => {
  assertTrustedRenderer(event);
  return getWindowFromEvent(event)?.isMaximized() ?? false;
});

ipcMain.handle('window:close', (event) => {
  assertTrustedRenderer(event);
  getWindowFromEvent(event)?.close();
});

ipcMain.handle('window:close-response', (event, allowClose) => {
  assertTrustedRenderer(event);
  const target = getWindowFromEvent(event);
  rendererCloseRequestInFlight = false;
  if (!target || target.isDestroyed() || !allowClose) return Boolean(allowClose);
  rendererCloseApproved = true;
  target.close();
  return true;
});

ipcMain.handle('app:set-icon', (event, requestedVariant) => {
  assertTrustedRenderer(event);
  const target = getWindowFromEvent(event);
  if (!target) return false;
  const variant = requestedVariant === 'black' ? 'black' : 'transparent';
  target.setIcon(APP_ICON_PATHS[variant]);
  return true;
});

ipcMain.handle('app:select-folder', async (event) => {
  assertTrustedRenderer(event);
  const target = getWindowFromEvent(event);
  const result = await dialog.showOpenDialog(target || mainWindow, {
    title: 'Choose a My Space media folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? '' : (result.filePaths[0] || '');
});

ipcMain.handle('app:open-external', async (event, rawUrl) => {
  assertTrustedRenderer(event);
  const target = normalizeExternalUrl(rawUrl);
  await shell.openExternal(target);
  return true;
});

function getLanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.'))
    .map((entry) => entry.address)
    .filter((value, index, values) => values.indexOf(value) === index);
}

ipcMain.handle('sync:get-desktop-transport', async (event) => {
  assertTrustedRenderer(event);
  const transport = await probeUsbTransport({ maxAgeMs: 5000 });
  return {
    apiPort: BACKEND_PORT,
    frontendPort: FRONTEND_PORT,
    ...transport,
    lanAddresses: getLanAddresses(),
  };
});

ipcMain.handle('sync:retry-usb-tunnel', async (event) => {
  assertTrustedRenderer(event);
  const transport = await probeUsbTransport({ maxAgeMs: 0, ensureTunnel: true });
  return { ready: transport.usbTunnelReady, ...transport };
});

function createWindow() {
  // Create the browser window.
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'My Space',
    frame: false,
    transparent: false,
    backgroundColor: '#050505',
    autoHideMenuBar: true,
    icon: APP_ICON_PATHS.transparent,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  // Load the React app.
  // In dev, we load localhost. In prod, we'd load the file.
  const startUrl = process.env.ELECTRON_START_URL || `http://localhost:${FRONTEND_PORT}`;
  if (!isTrustedRendererUrl(startUrl)) {
    throw new Error(`Refusing to load untrusted renderer URL: ${startUrl}`);
  }
  mainWindow.loadURL(startUrl);

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isTrustedRendererUrl(targetUrl)) return;
    event.preventDefault();
    try {
      void shell.openExternal(normalizeExternalUrl(targetUrl));
    } catch {
      // Ignore unsupported schemes rather than navigating the privileged renderer.
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isTrustedRendererUrl(url)) return { action: 'allow' };
    try {
      void shell.openExternal(normalizeExternalUrl(url));
    } catch {
      // Unsupported schemes stay blocked inside Electron.
    }
    return { action: 'deny' };
  });

  // Remove default window menu (File, Edit, View, Help)
  Menu.setApplicationMenu(null);

  // DevTools materially change renderer/compositor timings, so keep them opt-in.
  // Set MY_SPACE_OPEN_DEVTOOLS=1 when debugging the desktop shell.
  if (process.env.MY_SPACE_OPEN_DEVTOOLS === '1') {
    mainWindow.webContents.openDevTools();
  }

  const publishMaximizedState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('window:maximized-state', mainWindow.isMaximized());
  };
  mainWindow.on('maximize', publishMaximizedState);
  mainWindow.on('unmaximize', publishMaximizedState);

  mainWindow.on('close', (event) => {
    if (rendererCloseApproved) {
      rendererCloseApproved = false;
      return;
    }
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    event.preventDefault();
    if (rendererCloseRequestInFlight) return;
    rendererCloseRequestInFlight = true;
    mainWindow.webContents.send('window:before-close');
  });

  mainWindow.on('closed', function () {
    rendererCloseApproved = false;
    rendererCloseRequestInFlight = false;
    mainWindow = null;
  });
}

function startPythonBackend() {
  const isWin = process.platform === 'win32';
  const backendPath = path.join(__dirname, '..', 'backend');
  
  // Try to find the venv python explicitly
  const venvPython = path.join(backendPath, 'venv', isWin ? 'Scripts' : 'bin', isWin ? 'python.exe' : 'python');
  
  let pythonCmd = 'python';
  if (fs.existsSync(venvPython)) {
      const probe = spawnSync(venvPython, ['-c', 'import fastapi, uvicorn, yaml, lxml, requests'], {
        cwd: backendPath,
        stdio: 'ignore'
      });
      if (probe.status === 0) {
        console.log('Using venv Python:', venvPython);
        pythonCmd = venvPython;
      } else {
        console.warn('Backend venv is incomplete; falling back to global Python:', venvPython);
      }
  } else {
      console.log('Using global Python');
  }

  console.log('Starting Python backend from:', backendPath);

  pythonProcess = spawn(pythonCmd, ['app.py'], {
    cwd: backendPath,
    stdio: 'inherit',
    env: {
      ...process.env,
      MY_SPACE_NODE_EXECUTABLE: process.execPath,
      MY_SPACE_NODE_IS_ELECTRON: '1',
      MY_SPACE_ADB: ADB_EXECUTABLE,
    }
  });

  pythonProcess.on('error', (err) => {
    console.error('Failed to start Python process:', err);
  });
  
  pythonProcess.on('close', (code) => {
      console.log(`Python process exited with code ${code}`);
      pythonProcess = null;
  });
}

function isBackendReady(timeoutMs = 800) {
  return new Promise((resolve) => {
    const request = http.get({
      host: BACKEND_HOST,
      port: BACKEND_PORT,
      path: BACKEND_STATUS_PATH,
      timeout: timeoutMs,
    }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => {
        if (response.statusCode !== 200) {
          resolve(false);
          return;
        }
        try {
          const payload = JSON.parse(body);
          resolve(payload?.status === 'alive' && payload?.message === 'Python Engine is Ready');
        } catch {
          resolve(false);
        }
      });
    });

    request.on('timeout', () => {
      request.destroy();
      resolve(false);
    });
    request.on('error', () => resolve(false));
  });
}

async function waitForBackend(timeoutMs = 15000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await isBackendReady()) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

async function ensurePythonBackend() {
  if (await isBackendReady()) {
    console.log(`Using existing My Space backend on port ${BACKEND_PORT}.`);
    return true;
  }

  if (process.env.MY_SPACE_SKIP_BACKEND === '1') {
    console.log('Backend process management is disabled; waiting for external backend...');
    return waitForBackend();
  }

  startPythonBackend();
  return waitForBackend();
}

function runAdb(args) {
  return new Promise((resolve) => {
    execFile(ADB_EXECUTABLE, args, {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 2000,
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024,
    }, (error, stdout) => resolve(error ? null : stdout));
  });
}

async function readUsbDeviceState() {
  const output = await runAdb(['devices']);
  if (output === null) {
    return {
      serials: [],
      error: 'ADB is unavailable or did not respond. Check Android platform-tools and USB debugging.',
    };
  }
  const serials = output.split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([serial, state]) => serial && state === 'device' && !serial.includes(':') && !serial.startsWith('emulator-'))
    .map(([serial]) => serial);
  return { serials, error: '' };
}

async function listUsbDeviceSerials() {
  return (await readUsbDeviceState()).serials;
}

async function hasUsbSyncTunnel(serial) {
  const output = await runAdb(['-s', serial, 'reverse', '--list']);
  return output !== null && output.split(/\r?\n/).some((line) => {
    const parts = line.trim().split(/\s+/);
    const local = parts.at(-2);
    const remote = parts.at(-1);
    return local === `tcp:${USB_LOCAL_PORT}` && remote === `tcp:${BACKEND_PORT}`;
  });
}

async function isUsbSyncTunnelReady() {
  const serials = await listUsbDeviceSerials();
  for (const serial of serials) {
    if (await hasUsbSyncTunnel(serial)) return true;
  }
  return false;
}

async function probeUsbTransport({ maxAgeMs = 5000, ensureTunnel = false } = {}) {
  const now = Date.now();
  if (!ensureTunnel && usbTransportSnapshot.updatedAt && now - usbTransportSnapshot.updatedAt <= maxAgeMs) {
    return { ...usbTransportSnapshot };
  }
  if (usbTransportProbePromise) {
    const pending = await usbTransportProbePromise;
    if (!ensureTunnel || pending.usbTunnelReady || pending.usbError) return pending;
    return probeUsbTransport({ maxAgeMs: 0, ensureTunnel: true });
  }

  usbTransportProbePromise = (async () => {
    const state = await readUsbDeviceState();
    let usbTunnelReady = false;

    if (!state.error) {
      for (const serial of state.serials) {
        if (await hasUsbSyncTunnel(serial)) {
          usbTunnelReady = true;
          continue;
        }
        if (ensureTunnel) {
          const output = await runAdb(['-s', serial, 'reverse', `tcp:${USB_LOCAL_PORT}`, `tcp:${BACKEND_PORT}`]);
          if (output !== null && await hasUsbSyncTunnel(serial)) usbTunnelReady = true;
        }
      }
    }

    usbTransportSnapshot = {
      updatedAt: Date.now(),
      usbTunnelReady,
      usbDeviceConnected: state.serials.length > 0,
      usbError: state.error,
    };
    return { ...usbTransportSnapshot };
  })().finally(() => {
    usbTransportProbePromise = null;
  });
  return usbTransportProbePromise;
}

async function setupUsbSyncTunnel({ quiet = false } = {}) {
  const state = await probeUsbTransport({ maxAgeMs: 0, ensureTunnel: true });
  const ready = state.usbTunnelReady;
  if (!quiet) {
    if (ready) console.log(`USB sync tunnel ready: ${USB_LOCAL_PORT} -> ${BACKEND_PORT}.`);
    else console.warn(state.usbError || 'USB sync tunnel unavailable. Connect an Android device with USB debugging enabled and retry.');
  }
  return ready;
}

async function maintainUsbSyncTunnels() {
  if (usbTunnelSweepRunning) return;
  // While ADB is unavailable, probe only on every 5th tick (~30 s) instead of every 6 s.
  if (usbTransportSnapshot.usbError && usbSweepSkips < 4) {
    usbSweepSkips += 1;
    return;
  }
  usbSweepSkips = 0;
  usbTunnelSweepRunning = true;
  try {
    await setupUsbSyncTunnel({ quiet: true });
  } finally {
    usbTunnelSweepRunning = false;
  }
}

function killPythonBackend() {
    if (pythonProcess) {
        console.log('Killing Python backend...');
        pythonProcess.kill();
        pythonProcess = null;
    }
}

app.whenReady().then(async () => {
  const backendReady = await ensurePythonBackend();
  void maintainUsbSyncTunnels();
  usbTunnelTimer = setInterval(() => void maintainUsbSyncTunnels(), 6000);
  if (!backendReady) {
    console.error('My Space backend did not become ready before the startup timeout.');
  }
  createWindow();
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', function () {
  if (mainWindow === null) {
    createWindow();
  }
});

app.on('will-quit', () => {
    if (usbTunnelTimer) clearInterval(usbTunnelTimer);
    killPythonBackend();
});
