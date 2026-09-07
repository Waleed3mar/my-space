const { app, BrowserWindow, Menu, ipcMain } = require('electron');
const path = require('path');
const { spawn } = require('child_process');

// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.
let mainWindow;
let pythonProcess;

ipcMain.on('window:close', (event) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender);
  if (targetWindow && !targetWindow.isDestroyed()) targetWindow.close();
});

function createWindow() {
  // Create the browser window.
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    frame: false,
    backgroundColor: '#0a0a0a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  // Load the React app.
  // In dev, we load localhost. In prod, we'd load the file.
  const startUrl = process.env.ELECTRON_START_URL || 'http://localhost:5173';
  mainWindow.loadURL(startUrl);

  // Remove default window menu (File, Edit, View, Help)
  Menu.setApplicationMenu(null);

  // Open the DevTools.
  mainWindow.webContents.openDevTools();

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
      console.log('Using venv Python:', venvPython);
      pythonCmd = venvPython;
  } else {
      console.log('Using global Python');
  }

  console.log('Starting Python backend from:', backendPath);

  pythonProcess = spawn(pythonCmd, ['app.py'], {
    cwd: backendPath,
    stdio: 'inherit'
  });

  pythonProcess.on('error', (err) => {
    console.error('Failed to start Python process:', err);
  });
  
  pythonProcess.on('close', (code) => {
      console.log(`Python process exited with code ${code}`);
  });
}

function killPythonBackend() {
    if (pythonProcess) {
        console.log('Killing Python backend...');
        pythonProcess.kill();
        pythonProcess = null;
    }
}

app.on('ready', () => {
    startPythonBackend();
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
