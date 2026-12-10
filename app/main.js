// RiverMind main process.
// Owns two windows: the control window (window picker) and the overlay
// (transparent, click-through, glued on top of the picked window).
// Window positions come from the Python sidecar over a local WebSocket.

const { app, BrowserWindow, ipcMain, desktopCapturer, systemPreferences } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const WebSocket = require('ws');

const SIDECAR_URL = 'ws://127.0.0.1:8765';
const SIDECAR_DIR = path.join(__dirname, '..', 'sidecar');
const SIDECAR_PYTHON = path.join(SIDECAR_DIR, '.venv', 'bin', 'python');

// Load secrets (ANTHROPIC_API_KEY) from .env in the project root. The file is
// git-ignored. The sidecar inherits these when Electron starts it.
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* no .env yet */ }

let controlWin = null;
let overlayWin = null;
let sidecarProc = null;
let socket = null;
let quitting = false;
let pendingWindowList = null; // resolver for the next "windows" reply

const status = { sidecar: 'starting', trackedId: null, message: '' };

function pushStatus(patch) {
  Object.assign(status, patch);
  if (controlWin && !controlWin.isDestroyed()) controlWin.webContents.send('status', status);
}

// ---------- sidecar ----------

function startSidecar() {
  if (!fs.existsSync(SIDECAR_PYTHON)) {
    pushStatus({ sidecar: 'missing', message: 'Python sidecar is not installed. Run: npm run setup' });
    return;
  }
  sidecarProc = spawn(SIDECAR_PYTHON, ['server.py'], { cwd: SIDECAR_DIR });
  sidecarProc.stdout.on('data', (d) => console.log(`[sidecar] ${d.toString().trim()}`));
  sidecarProc.stderr.on('data', (d) => console.error(`[sidecar] ${d.toString().trim()}`));
  sidecarProc.on('exit', (code) => {
    sidecarProc = null;
    if (!quitting) console.error(`[sidecar] exited with code ${code}`);
  });
}

function connect() {
  if (quitting) return;
  socket = new WebSocket(SIDECAR_URL);
  socket.on('open', () => {
    pushStatus({ sidecar: 'connected', message: '' });
    // Dev shortcut: RIVERMIND_TRACK=<window id> npm start skips the picker.
    const auto = Number(process.env.RIVERMIND_TRACK);
    if (auto) {
      send({ type: 'track', id: auto });
      pushStatus({ trackedId: auto });
    }
  });
  socket.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    onSidecarMessage(msg);
  });
  socket.on('error', () => {}); // "close" fires next and handles the retry
  socket.on('close', () => {
    socket = null;
    hideOverlay();
    if (status.sidecar === 'connected') pushStatus({ sidecar: 'starting', trackedId: null });
    setTimeout(connect, 500);
  });
}

function send(msg) {
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
}

function onSidecarMessage(msg) {
  if (msg.type === 'windows' && pendingWindowList) {
    pendingWindowList(msg.windows);
    pendingWindowList = null;
  } else if (msg.type === 'bounds' && msg.id === status.trackedId) {
    if (msg.onscreen) placeOverlay(msg);
    else hideOverlay(); // minimized, or on another desktop
  } else if (msg.type === 'gone' && msg.id === status.trackedId) {
    hideOverlay();
    pushStatus({ trackedId: null, message: 'That window was closed.' });
  }
}

// ---------- overlay ----------

function createOverlay() {
  overlayWin = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    focusable: false,
    skipTaskbar: true,
    fullscreenable: false,
    roundedCorners: false,
    type: 'panel', // lets it float over full-screen apps on macOS
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  overlayWin.setIgnoreMouseEvents(true); // clicks pass through to the video
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  // Deliberately NOT calling setContentProtection: the overlay must show up
  // in screen recordings. No hide-from-capture features in this app.
  overlayWin.loadFile(path.join(__dirname, 'overlay.html'));
}

function placeOverlay(b) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  overlayWin.setBounds({
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.round(b.w),
    height: Math.round(b.h),
  });
  if (!overlayWin.isVisible()) overlayWin.showInactive();
}

function hideOverlay() {
  if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) overlayWin.hide();
}

// ---------- control window ----------

function createControl() {
  controlWin = new BrowserWindow({
    width: 440,
    height: 640,
    minWidth: 360,
    minHeight: 400,
    title: 'RiverMind',
    backgroundColor: '#111113',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  controlWin.loadFile(path.join(__dirname, 'control.html'));
  controlWin.on('closed', () => { controlWin = null; app.quit(); });
}

// Thumbnails need the macOS Screen Recording permission. Without it we still
// list windows (app name and size), just without pictures or titles.
async function getThumbnails() {
  const timeout = new Promise((resolve) => setTimeout(() => resolve([]), 4000));
  const sources = desktopCapturer
    .getSources({ types: ['window'], thumbnailSize: { width: 320, height: 200 } })
    .catch(() => []);
  const map = new Map();
  for (const s of await Promise.race([sources, timeout])) {
    const m = /^window:(\d+):/.exec(s.id); // the number is the macOS window id
    if (m && !s.thumbnail.isEmpty()) map.set(Number(m[1]), { name: s.name, thumb: s.thumbnail.toDataURL() });
  }
  return map;
}

ipcMain.handle('list-windows', async () => {
  if (!socket || socket.readyState !== WebSocket.OPEN) return { windows: [], screenAccess: 'unknown' };
  const listed = new Promise((resolve) => {
    pendingWindowList = resolve;
    setTimeout(() => resolve([]), 3000);
  });
  send({ type: 'list_windows' });
  const [windows, thumbs] = await Promise.all([listed, getThumbnails()]);
  return {
    screenAccess: systemPreferences.getMediaAccessStatus('screen'),
    windows: windows
      .filter((w) => w.pid !== process.pid) // never offer our own windows
      .map((w) => {
        const t = thumbs.get(w.id);
        return { id: w.id, app: w.app, title: w.title || (t && t.name) || '', w: w.w, h: w.h, thumb: t ? t.thumb : null };
      }),
  };
});

ipcMain.handle('track', (_e, id) => {
  send({ type: 'track', id });
  pushStatus({ trackedId: id, message: '' });
});

ipcMain.handle('untrack', () => {
  send({ type: 'untrack' });
  hideOverlay();
  pushStatus({ trackedId: null, message: '' });
});

ipcMain.handle('get-status', () => status);

// ---------- app lifecycle ----------

app.whenReady().then(() => {
  createControl();
  createOverlay();
  startSidecar();
  connect();
});

app.on('window-all-closed', () => app.quit());

app.on('will-quit', () => {
  quitting = true;
  if (socket) socket.close();
  if (sidecarProc) sidecarProc.kill();
});
