const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow = null;

function getSavesDir() {
  const dir = path.join(app.getPath('userData'), 'festivals');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getCustomVoiceDir() {
  const dir = path.join(app.getPath('userData'), 'egne-stemmer');
  fs.mkdirSync(dir, { recursive: true });
  const readme = path.join(dir, 'LAES_MIG.txt');
  if (!fs.existsSync(readme)) {
    fs.writeFileSync(
      readme,
      [
        'FESTIVAL BYGGER — EGNE STEMMEKLIP (FAR-STEMME)',
        '==============================================',
        'Hvis du vil indtale dine egne sjove stemmeklip til din søn,',
        'kan du lægge .mp3 eller .wav filer her med samme navn som i spillet, f.eks.:',
        '  welcome.mp3, stage_placed.mp3, power_on.mp3, fireworks.mp3,',
        '  sweeper.mp3, soundcheck_ok.mp3, showtime.mp3, bulldozer.mp3',
        '',
        'Spillet bruger automatisk dine filer herfra, hvis de findes!'
      ].join('\n'),
      'utf8'
    );
  }
  return dir;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'Festival Bygger — PC Edition',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    backgroundColor: '#12263a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  mainWindow.maximize();

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  getSavesDir();
  getCustomVoiceDir();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// IPC: Save / Load Festival Slots on Disk
ipcMain.handle('festival:list-saves', async () => {
  const dir = getSavesDir();
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  return files.map(f => {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      return {
        id: f.replace(/\.json$/, ''),
        name: data.name || f.replace(/\.json$/, ''),
        updatedAt: data.updatedAt || null,
        buildingCount: Array.isArray(data.buildings) ? data.buildings.length : 0
      };
    } catch {
      return null;
    }
  }).filter(Boolean).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
});

ipcMain.handle('festival:save', async (_evt, { id, payload }) => {
  const safeId = String(id || 'min-festival').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const filePath = path.join(getSavesDir(), `${safeId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
  return { ok: true, id: safeId };
});

ipcMain.handle('festival:load', async (_evt, id) => {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.join(getSavesDir(), `${safeId}.json`);
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
});

ipcMain.handle('festival:delete-save', async (_evt, id) => {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.join(getSavesDir(), `${safeId}.json`);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  return { ok: true };
});

ipcMain.handle('festival:custom-voice-url', async (_evt, key) => {
  const safeKey = String(key || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const dir = getCustomVoiceDir();
  for (const ext of ['.mp3', '.wav', '.ogg', '.m4a']) {
    const candidate = path.join(dir, `${safeKey}${ext}`);
    if (fs.existsSync(candidate)) {
      return `file://${candidate.replace(/\\/g, '/')}`;
    }
  }
  return null;
});

ipcMain.handle('festival:open-voice-folder', async () => {
  const dir = getCustomVoiceDir();
  await shell.openPath(dir);
  return { ok: true, path: dir };
});

ipcMain.handle('festival:toggle-fullscreen', async () => {
  if (!mainWindow) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});
