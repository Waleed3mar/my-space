const { app, BrowserWindow, Menu, ipcMain } = require('electron');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const http = require('http');

// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.
let mainWindow;
let pythonProcess;

const BACKEND_HOST = '127.0.0.1';
const BACKEND_PORT = 18472;
const BACKEND_STATUS_PATH = '/api/status';

const APP_ICON_PATHS = {
  transparent: path.join(__dirname, 'assets', 'transpIco.png'),
  black: path.join(__dirname, 'assets', 'blackicon.png'),
};

const getWindowFromEvent = (event) => BrowserWindow.fromWebContents(event.sender);

ipcMain.handle('window:minimize', (event) => {
  getWindowFromEvent(event)?.minimize();
});

ipcMain.handle('window:toggle-maximize', (event) => {
  const target = getWindowFromEvent(event);
  if (!target) return false;
  if (target.isMaximized()) target.unmaximize();
  else target.maximize();
  return target.isMaximized();
});

ipcMain.handle('window:is-maximized', (event) => getWindowFromEvent(event)?.isMaximized() ?? false);

ipcMain.handle('window:close', (event) => {
  getWindowFromEvent(event)?.close();
});

ipcMain.handle('app:set-icon', (event, requestedVariant) => {
  const target = getWindowFromEvent(event);
  if (!target) return false;
  const variant = requestedVariant === 'black' ? 'black' : 'transparent';
  target.setIcon(APP_ICON_PATHS[variant]);
  return true;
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
  const startUrl = process.env.ELECTRON_START_URL || 'http://localhost:18473';
  mainWindow.loadURL(startUrl);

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

  mainWindow.on('closed', function () {
    mainWindow = null;
  });
}

function startPythonBackend() {
  const fs = require('fs');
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
      MY_SPACE_NODE_IS_ELECTRON: '1'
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

function killPythonBackend() {
    if (pythonProcess) {
        console.log('Killing Python backend...');
        pythonProcess.kill();
        pythonProcess = null;
    }
}

app.whenReady().then(async () => {
  const backendReady = await ensurePythonBackend();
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
    killPythonBackend();
});
