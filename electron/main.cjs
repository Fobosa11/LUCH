const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const startupLog = path.join(os.tmpdir(), 'LUCH-startup.log');

function logStartup(message) {
  try {
    fs.appendFileSync(startupLog, `${new Date().toISOString()} ${message}\n`, 'utf8');
  } catch {
    /* ignore */
  }
}

process.on('uncaughtException', (error) => logStartup(`uncaughtException: ${error.stack || error}`));
process.on('unhandledRejection', (error) => logStartup(`unhandledRejection: ${error?.stack || error}`));
logStartup(`start version=${app.getVersion()} exe=${process.execPath} argv=${process.argv.slice(1).join(' ')}`);
app.disableHardwareAcceleration();

/**
 * Портативная сборка хранит данные рядом с EXE. Если писать нельзя —
 * используем LocalAppData, AppData и временную папку.
 */
function prepareUserData() {
  if (process.argv.some((arg) => arg.startsWith('--user-data-dir='))) return;
  const candidates = [];
  if (process.env.PORTABLE_EXECUTABLE_DIR) candidates.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'LUCH-data'));
  try {
    candidates.push(path.join(path.dirname(app.getPath('exe')), 'LUCH-data'));
  } catch {
    /* ignore */
  }
  if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, 'LUCH'));
  if (process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'LUCH'));
  candidates.push(path.join(os.tmpdir(), 'LUCH-data'));

  for (const directory of candidates) {
    try {
      fs.mkdirSync(directory, { recursive: true });
      fs.accessSync(directory, fs.constants.W_OK);
      app.setPath('userData', directory);
      console.log(`LUCH userData: ${directory}`);
      return;
    } catch {
      /* следующий вариант */
    }
  }
}

prepareUserData();
app.setAppUserModelId('ru.luch.studio');

const isSmoke = process.argv.some((arg) => arg.startsWith('--smoke-test'));
const smokeArg = process.argv.find((arg) => arg.startsWith('--smoke-test='));
const smokePath = smokeArg ? smokeArg.slice('--smoke-test='.length) : path.join(os.tmpdir(), 'luch-smoke.png');
const smokeDemo = process.argv.includes('--smoke-demo');

let mainWindow = null;
let pendingLaunchFile = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      const file = argv.find((arg) => /\.(luch|svg|dxf|png|jpe?g|webp)$/i.test(arg) && !arg.startsWith('--'));
      if (file) mainWindow.webContents.send('menu:action', { type: 'open-path', path: file });
    }
  });
}

function sendMenu(type) {
  mainWindow?.webContents.send('menu:action', { type });
}

function buildMenu() {
  // Своё меню внутри интерфейса; системное скрываем.
  Menu.setApplicationMenu(null);
}

function registerFileHandlers() {
  ipcMain.handle('file:saveText', async (_event, payload = {}) => {
    const content = typeof payload.content === 'string' ? payload.content : '';
    const defaultName = String(payload.defaultName || 'LUCH-export.txt').replace(/[\\/:*?"<>|]/g, '-');
    const filters = Array.isArray(payload.filters) ? payload.filters : [{ name: 'Все файлы', extensions: ['*'] }];
    const result = await dialog.showSaveDialog(mainWindow, {
      title: payload.title || 'Сохранить файл',
      defaultPath: defaultName,
      filters,
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    fs.writeFileSync(result.filePath, content, 'utf8');
    return { canceled: false, path: result.filePath, name: path.basename(result.filePath) };
  });

  ipcMain.handle('file:openBinary', async (_event, payload = {}) => {
    const filters = Array.isArray(payload.filters) ? payload.filters : [{ name: 'Все файлы', extensions: ['*'] }];
    const result = await dialog.showOpenDialog(mainWindow, {
      title: payload.title || 'Импорт файла',
      filters,
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths?.length) return { canceled: true };
    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath);
    if (stat.size > 80 * 1024 * 1024) throw new Error('Файл больше 80 МБ');
    const extension = path.extname(filePath).toLowerCase();
    const mime =
      extension === '.pdf' ? 'application/pdf'
        : extension === '.png' ? 'image/png'
          : extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg'
            : extension === '.webp' ? 'image/webp'
              : extension === '.gif' ? 'image/gif'
                : extension === '.bmp' ? 'image/bmp'
                  : 'application/octet-stream';
    const dataUrl = `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
    return { canceled: false, path: filePath, name: path.basename(filePath), dataUrl, size: stat.size };
  });

  ipcMain.handle('file:openText', async (_event, payload = {}) => {
    const filters = Array.isArray(payload.filters) ? payload.filters : [{ name: 'Все файлы', extensions: ['*'] }];
    const result = await dialog.showOpenDialog(mainWindow, {
      title: payload.title || 'Открыть файл',
      filters,
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths?.length) return { canceled: true };
    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath);
    if (stat.size > 40 * 1024 * 1024) throw new Error('Файл больше 40 МБ');
    const content = fs.readFileSync(filePath, 'utf8');
    return { canceled: false, path: filePath, name: path.basename(filePath), content };
  });

  ipcMain.handle('file:openImage', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Открыть изображение',
      filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths?.length) return { canceled: true };
    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath);
    if (stat.size > 25 * 1024 * 1024) throw new Error('Изображение больше 25 МБ');
    const extension = path.extname(filePath).toLowerCase();
    const mime =
      extension === '.png'
        ? 'image/png'
        : extension === '.webp'
          ? 'image/webp'
          : extension === '.gif'
            ? 'image/gif'
            : 'image/jpeg';
    const dataUrl = `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
    return { canceled: false, path: filePath, name: path.basename(filePath), dataUrl };
  });

  ipcMain.handle('file:writeText', async (_event, payload = {}) => {
    const target = typeof payload.path === 'string' ? payload.path : '';
    const content = typeof payload.content === 'string' ? payload.content : '';
    if (!target) throw new Error('Не указан путь файла');
    if (!content) throw new Error('Пустой файл');
    fs.writeFileSync(target, content, 'utf8');
    return { canceled: false, path: target, name: path.basename(target) };
  });

  ipcMain.handle('file:readPath', async (_event, filePath) => {    if (typeof filePath !== 'string') return { canceled: true };
    const stat = fs.statSync(filePath);
    if (stat.size > 40 * 1024 * 1024) throw new Error('Файл больше 40 МБ');
    const extension = path.extname(filePath).toLowerCase();
    if (['.pdf', '.ai', '.svgz', '.bmp', '.tif', '.tiff'].includes(extension)) {
      const mime = extension === '.pdf' || extension === '.ai' ? 'application/pdf' : extension === '.svgz' ? 'application/gzip' : extension === '.bmp' ? 'image/bmp' : 'image/tiff';
      return {
        canceled: false,
        path: filePath,
        name: path.basename(filePath),
        kind: 'binary',
        dataUrl: `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`,
      };
    }
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(extension)) {
      const mime = extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : extension === '.gif' ? 'image/gif' : 'image/jpeg';
      return {
        canceled: false,
        path: filePath,
        name: path.basename(filePath),
        kind: 'image',
        dataUrl: `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`,
      };
    }
    return {
      canceled: false,
      path: filePath,
      name: path.basename(filePath),
      kind: 'text',
      content: fs.readFileSync(filePath, 'utf8'),
    };
  });
}

function registerSerialHandlers() {
  const ses = session.defaultSession;
  ses.setPermissionCheckHandler((_webContents, permission) => ['serial', 'media'].includes(permission));
  ses.setPermissionRequestHandler((_webContents, permission, callback) => callback(['serial', 'media'].includes(permission)));
  ses.setDevicePermissionHandler((details) => details.deviceType === 'serial');

  ses.on('select-serial-port', async (event, portList, _webContents, callback) => {
    event.preventDefault();
    if (!portList.length) {
      await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'Станок не найден',
        message: 'Не найдено ни одного последовательного порта.',
        detail: 'Подключите станок USB-кабелем и установите драйвер CH340/CP210x, затем повторите попытку.',
        buttons: ['Понятно'],
      });
      callback('');
      return;
    }
    const buttons = portList.map((port) => {
      const name = port.displayName || port.portName || 'Порт';
      const detail = port.portName && port.displayName && port.portName !== port.displayName ? ` (${port.portName})` : '';
      return `${name}${detail}`;
    });
    buttons.push('Отмена');
    const response = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: 'Выбор порта станка',
      message: 'К какому порту подключён лазерный станок?',
      detail: 'Обычно это USB-SERIAL CH340 (COM3, COM4 …) или Silicon Labs CP210x.',
      buttons,
      cancelId: portList.length,
      defaultId: 0,
      noLink: true,
    });
    const chosen = portList[response.response];
    callback(chosen ? chosen.portId : '');
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0a0c10',
    show: false,
    title: 'LUCH — лазерная студия',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  const htmlPath = path.join(__dirname, '..', 'dist', 'LUCH.html');
  mainWindow.loadFile(htmlPath);
  mainWindow.once('ready-to-show', () => mainWindow.show());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file:')) event.preventDefault();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingLaunchFile) {
      mainWindow.webContents.send('menu:action', { type: 'open-path', path: pendingLaunchFile });
      pendingLaunchFile = null;
    }
    if (isSmoke) {
      setTimeout(async () => {
        try {
          if (smokeDemo) {
            await mainWindow.webContents.executeJavaScript('window.__LUCH__ && window.__LUCH__.createDemo()');
            await new Promise((resolve) => setTimeout(resolve, 1200));
          }
          const info = await mainWindow.webContents.executeJavaScript(`(() => ({
            title: document.title,
            ready: Boolean(window.__LUCH__),
            electron: Boolean(window.luch?.isElectron),
            serial: 'serial' in navigator,
            objects: window.__LUCH__?.doc?.objects?.length ?? -1,
            layers: window.__LUCH__?.doc?.layers?.length ?? -1,
            canvas: { w: document.querySelector('#view')?.width, h: document.querySelector('#view')?.height },
            errors: window.__luchErrors || [],
          }))()`);
          const image = await mainWindow.webContents.capturePage();
          fs.writeFileSync(smokePath, image.toPNG());
          console.log('LUCH_SMOKE ' + JSON.stringify(info));
        } catch (error) {
          console.error('LUCH_SMOKE_ERROR', error);
        } finally {
          app.quit();
        }
      }, 1800);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  buildMenu();
  registerFileHandlers();
  registerSerialHandlers();
  pendingLaunchFile = process.argv.find((arg) => /\.(luch|svg|dxf|png|jpe?g|webp)$/i.test(arg) && !arg.startsWith('--'));
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});
