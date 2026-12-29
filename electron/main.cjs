const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, session } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { readDocument, saveDocument, publicDocument, fingerprint } = require('./files.cjs');
const { loadSettings, saveSettings } = require('./settings.cjs');
const { Worker } = require('node:worker_threads');
const { printDocument } = require('./printing.cjs');

const appRoot = app.getAppPath();
const dataRoot = path.join(app.isPackaged ? path.dirname(process.execPath) : appRoot, 'data');
require('node:fs').mkdirSync(dataRoot, { recursive: true });
app.setPath('userData', dataRoot);
const sessionRoot = path.join(dataRoot, 'session');
require('node:fs').mkdirSync(sessionRoot, { recursive: true });
app.setPath('sessionData', sessionRoot);
app.setAppLogsPath(path.join(dataRoot, 'logs'));

const sample = `# 書くことから、はじめよう\n\nMarkdownを、読みやすい姿のまま。\nこの文章をクリックして、自由に書き換えてみてください。\n\n## 今日のメモ\n\n- **大切なこと**を、わかりやすく\n- *思いついたこと*を、その場で\n- [ ] 日本語で文章を書いてみる\n- [x] Markdownを開いてみる\n\n> 考えをまとめるための、小さな作業机。\n\n## 表も、そのまま編集\n\n| やりたいこと | 状態 |\n| --- | --- |\n| Markdownを読む | できました |\n| 文章を書き換える | 試してみよう |\n\nコードも残せます。\n\n\`\`\`js\nconst message = 'こんにちは、Markdown';\nconsole.log(message);\n\`\`\`\n`;

function blankDocument(kind = 'markdown', text = '') {
  return { path: null, name: kind === 'markdown' ? '無題.md' : '無題.txt', kind, text, bom: false, eol: '\n', hash: null };
}

const documents = new Map();
const pathKey = (filePath) => process.platform === 'win32' ? filePath.toLowerCase() : filePath;

function findDocument(filePath) {
  return [...documents.values()].find((document) => document.path && pathKey(document.path) === pathKey(filePath));
}

function registerDocument(document) {
  const existing = document.path && findDocument(document.path);
  if (existing) return existing;
  const registered = { ...document, id: randomUUID() };
  documents.set(registered.id, registered);
  return registered;
}

function getDocument(id) {
  const document = documents.get(id);
  if (!document) throw new Error('文書が閉じられています。');
  return document;
}
let window;
let allowClose = false;
let operationInProgress = false;
let folderSearch;
let searchDirectory;
let searchableFiles = new Set();

function handle(channel, callback) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('不正な操作です。');
    }
    try {
      return { ok: true, value: await callback(...args) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
}

async function exclusive(callback) {
  if (operationInProgress) throw new Error('処理が終わるまでお待ちください。');
  operationInProgress = true;
  try { return await callback(); }
  finally { operationInProgress = false; }
}

const fileArguments = process.argv.slice(app.isPackaged ? 1 : 2)
  .filter(arg => !arg.startsWith('-')).map(arg => path.resolve(arg));
const launches = [];
let listening = false;
function deliverLaunches() {
  if (!listening || !launches.length || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  window.webContents.send('editor:command', 'external-open');
}
app.on('second-instance', (_event, _argv, _cwd, data) => {
  if (!Array.isArray(data?.files) || !data.files.every(p => typeof p === 'string' && path.isAbsolute(p))) return;
  for (const file of data.files) launches.push([file]);
  if (!data.files.length) launches.push([]);
  deliverLaunches();
});

async function start() {
  let settings = await loadSettings(dataRoot);
  const primary = app.requestSingleInstanceLock(settings.allowMultiple ? {} : { files: fileArguments });
  if (!primary && !settings.allowMultiple) return app.quit();
  if (!primary) {
    // If the first window exits, another open window can receive future launches.
    const check = setInterval(() => {
      if (app.requestSingleInstanceLock({})) clearInterval(check);
    }, 2000);
    check.unref();
  }
  await app.whenReady();
  const rendererPath = path.join(appRoot, 'dist', 'index.html');
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !['file:', 'data:', 'blob:', 'devtools:'].includes(new URL(details.url).protocol) });
  });
  window = new BrowserWindow({
    title: 'MD Editor', width: 1180, height: 860, minWidth: 760, minHeight: 540,
    backgroundColor: '#f0f0f0', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('close', (event) => {
    if (!allowClose) {
      event.preventDefault();
      window.webContents.send('editor:command', 'close');
    }
  });

  const send = (command) => () => window.webContents.send('editor:command', command);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'ファイル(&F)', submenu: [
      { label: '新規Markdown', accelerator: 'CmdOrCtrl+N', click: send('new-markdown') },
      { label: '新規テキスト', click: send('new-text') },
      { label: '開く…', accelerator: 'CmdOrCtrl+O', click: send('open') },
      { type: 'separator' },
      { label: '保存', accelerator: 'CmdOrCtrl+S', click: send('save') },
      { label: '名前を付けて保存…', accelerator: 'CmdOrCtrl+Shift+S', click: send('save-as') },
      { label: 'タブを閉じる', accelerator: 'CmdOrCtrl+W', click: send('close-tab') },
      { type: 'separator' },
      { label: '印刷…', accelerator: 'CmdOrCtrl+P', click: send('print') },
      { label: 'PDFに出力…', click: send('pdf') },
      { type: 'separator' }, { label: '終了', click: send('close') },
    ] },
    { label: '編集(&E)', submenu: [{ label: '元に戻す', accelerator: 'CmdOrCtrl+Z', click: send('undo') }, { label: 'やり直す', accelerator: 'CmdOrCtrl+Y', click: send('redo') }, { type: 'separator' }, { role: 'cut', label: '切り取り' }, { role: 'copy', label: 'コピー' }, { role: 'paste', label: '貼り付け' }, { role: 'selectAll', label: 'すべて選択' }] },
    { label: '検索(&S)', submenu: [{ label: '検索…', accelerator: 'CmdOrCtrl+F', click: send('search') }, { label: '置換…', accelerator: 'CmdOrCtrl+H', click: send('replace') }, { label: '次を検索', accelerator: 'F3', click: send('search-next') }, { label: '前を検索', accelerator: 'Shift+F3', click: send('search-previous') }, { label: 'フォルダ内検索（grep）…', accelerator: 'CmdOrCtrl+Shift+F', click: send('folder-search') }] },
    { label: '表示(&V)', submenu: [{ label: '整形表示', click: send('rich') }, { label: 'ソース表示', click: send('source') }, { type: 'separator' }, { role: 'resetZoom', label: '実際のサイズ' }, { role: 'zoomIn', label: '拡大' }, { role: 'zoomOut', label: '縮小' }] },
    { label: 'ウィンドウ(&W)', submenu: [{ label: '次のタブ', accelerator: 'Ctrl+Tab', click: send('next-tab') }, { label: '前のタブ', accelerator: 'Ctrl+Shift+Tab', click: send('previous-tab') }] },
    { label: '設定(&O)', submenu: [{ label: '保存と表示の設定…', click: send('settings') }] },
    { label: 'ヘルプ(&H)', submenu: [{ label: 'Markdownの書き方', accelerator: 'F1', click: send('guide') }] },
  ]));

  handle('document:initial', () => [...documents.values()].map(publicDocument));
  handle('settings:read', async () => {
    settings.allowMultiple = (await loadSettings(dataRoot)).allowMultiple;
    return settings;
  });
  handle('settings:open-with', async (action) => {
    if (!app.isPackaged || process.platform !== 'win32') throw new Error('Windows用の配布版で利用できます。');
    if (action === 'defaults') {
      const state = await require('./open-with.cjs').openWith('register', process.execPath);
      if (!state.registered) throw new Error('MD Editor を登録できませんでした。');
      const { shell } = require('electron');
      try { await shell.openExternal('ms-settings:defaultapps?registeredAppUser=MD%20Editor'); }
      catch { await shell.openExternal('ms-settings:defaultapps'); }
      return state;
    }
    if (!['status', 'register', 'remove'].includes(action)) throw new Error('登録操作が不正です。');
    return require('./open-with.cjs').openWith(action, process.execPath);
  });
  // 不具合調査用のキー入力記録をコピーする（文字列のみ）
  handle('clipboard:write-text', (text) => { clipboard.writeText(String(text).slice(0, 1_000_000)); return null; });
  handle('document:print', (id, html, mode) => exclusive(() => printDocument(window, getDocument(id), html, mode)));
  handle('settings:write', (value) => exclusive(async () => {
    if (value.allowMultiple === settings.allowMultiple) value.allowMultiple = (await loadSettings(dataRoot)).allowMultiple;
    settings = await saveSettings(dataRoot, value);
    return settings;
  }));
  handle('search:choose-folder', async () => {
    const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
    if (result.canceled) return null;
    searchDirectory = await fs.realpath(result.filePaths[0]);
    return searchDirectory;
  });
  handle('search:folder', async (request) => {
    if (!searchDirectory) throw new Error('検索するフォルダを選択してください。');
    if (!request || typeof request.query !== 'string' || request.query.length > 512 || typeof request.pattern !== 'string' || request.pattern.length > 256) throw new Error('検索条件を確認してください。');
    folderSearch?.cancel();
    const worker = new Worker(path.join(__dirname, 'search-worker.mjs'), { workerData: { ...request, directory: searchDirectory } });
    return new Promise((resolve, reject) => {
      const finish = (result, error) => {
        if (folderSearch?.worker !== worker) return;
        clearTimeout(folderSearch.timer);
        folderSearch = undefined;
        void worker.terminate();
        if (error) reject(error);
        else { searchableFiles = new Set((result.results || []).map((match) => match.filePath)); resolve(result); }
      };
      const timer = setTimeout(() => finish(null, new Error('検索の制限時間を超えました。範囲を狭めるか、検索条件を変更してください。')), 20000);
      folderSearch = { worker, timer, cancel: () => finish({ results: [], canceled: true }) };
      worker.on('message', (result) => finish(result, result.error ? new Error(result.error) : null));
      worker.on('error', (error) => finish(null, error));
      worker.on('exit', (code) => { if (code) finish(null, new Error('検索処理を終了しました。')); });
    });
  });
  handle('search:cancel', () => folderSearch?.cancel());
  handle('search:open-file', (filePath) => exclusive(async () => {
    if (!searchableFiles.has(filePath)) throw new Error('検索結果からファイルを選択してください。');
    return publicDocument(registerDocument(await readDocument(filePath)));
  }));
  async function openSelection(paths) {
    // Read the whole selection before changing the open-document registry.
    const selected = await Promise.all(paths.map((filePath) => readDocument(filePath)));
    return selected.map((document) => publicDocument(registerDocument(document)));
  }
  ipcMain.on('launch:ready', event => {
    if (event.sender !== window.webContents) return;
    listening = true;
    deliverLaunches();
  });
  handle('document:next-launch', async () => {
    const paths = launches.shift();
    if (!paths) return null;
    const existing = paths.length && findDocument(paths[0]);
    return existing ? [publicDocument(existing)] : openSelection(paths);
  });
  handle('document:drop', (paths) => exclusive(async () => {
    if (!Array.isArray(paths) || !paths.length || !paths.every(p => typeof p === 'string' && path.isAbsolute(p) && /\.(md|markdown|txt)$/i.test(p))) {
      throw new Error('Markdown（.md、.markdown）またはテキスト（.txt）ファイルだけをドロップしてください。');
    }
    return openSelection(paths);
  }));
  handle('document:open', () => exclusive(async () => {
    const result = await dialog.showOpenDialog(window, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Markdownとテキスト', extensions: ['md', 'markdown', 'txt'] }, { name: 'すべてのファイル', extensions: ['*'] }] });
    if (result.canceled) return [];
    return openSelection(result.filePaths);
  }));
  handle('document:new', (kind) => exclusive(async () => {
    if (!['markdown', 'text'].includes(kind)) throw new Error('文書の種類が不正です。');
    return publicDocument(registerDocument(blankDocument(kind)));
  }));
  handle('document:save', (id, text, saveAs, automatic = false) => exclusive(async () => {
    const document = getDocument(id);
    if (typeof text !== 'string' || typeof saveAs !== 'boolean') throw new Error('保存内容が不正です。');
    let target = document.path;
    if (automatic && !target) return null;
    let expectedHash = document.hash;
    if (!target || saveAs) {
      const result = await dialog.showSaveDialog(window, { defaultPath: target || document.name, filters: [{ name: document.kind === 'markdown' ? 'Markdown' : 'テキスト', extensions: [document.kind === 'markdown' ? 'md' : 'txt'] }] });
      if (result.canceled) return null;
      target = result.filePath;
      try { target = await fs.realpath(target); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const existing = findDocument(target);
      if (existing && existing.id !== id) throw new Error('このファイルは別のタブで開いています。別の保存先を選択してください。');
      try { expectedHash = fingerprint(await fs.readFile(target)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; expectedHash = null; }
      if (document.path && pathKey(target) === pathKey(document.path)) expectedHash = document.hash;
    }
    const changed = text.replace(/\r\n?/g, '\n') !== document.text || !document.path || pathKey(target) !== pathKey(document.path);
    if (settings.backupEnabled && expectedHash !== null && changed && findDocument(`${target}.bak`)) throw new Error('バックアップ先を別のタブで開いているため、上書きを保留しました。');
    const saved = { ...await saveDocument(document, target, text, expectedHash, { backup: settings.backupEnabled }), id };
    documents.set(id, saved);
    return publicDocument(saved);
  }));
  handle('document:confirm', async (id) => {
    const document = getDocument(id);
    const result = await dialog.showMessageBox(window, { type: 'question', message: `「${document.name}」の変更を保存しますか？`, detail: document.path || '保存していない新しい文書です。', buttons: ['保存する', '破棄する', 'キャンセル'], defaultId: 0, cancelId: 2 });
    return ['save', 'discard', 'cancel'][result.response];
  });
  handle('document:close', (id) => exclusive(async () => { getDocument(id); documents.delete(id); }));
  handle('window:close', () => { allowClose = true; window.close(); });
  handle('document:image', async (id, source) => {
    const document = getDocument(id);
    if (typeof source !== 'string' || !document.path || /^[a-z][a-z\d+.-]*:/i.test(source) || path.isAbsolute(source)) return '';
    const imagePath = path.resolve(path.dirname(document.path), decodeURIComponent(source));
    const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }[path.extname(imagePath).toLowerCase()];
    if (!mime) return '';
    const info = await fs.stat(imagePath);
    if (info.size > 10 * 1024 * 1024) return '';
    return `data:${mime};base64,${(await fs.readFile(imagePath)).toString('base64')}`;
  });

  let startupError;
  for (const fileArgument of fileArguments) {
    try { registerDocument(await readDocument(fileArgument)); }
    catch (error) { startupError = error.message; }
  }
  if (!documents.size) registerDocument(blankDocument('markdown', sample));
  await window.loadURL(pathToFileURL(rendererPath).href);
  window.show();
  if (startupError) dialog.showErrorBox('ファイルを開けません', startupError);
}
start().catch((error) => { dialog.showErrorBox('起動できません', error.message); app.quit(); });

app.on('window-all-closed', () => { folderSearch?.cancel(); app.quit(); });
