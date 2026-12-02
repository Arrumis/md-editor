const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const DEFAULT_SETTINGS = {
  fullWidthMarkdown: true,
  vimMode: false,
  lastTabAction: 'new',
  autoSaveEnabled: false,
  autoSaveMinutes: 3,
  autoSaveBytes: 2048,
  backupEnabled: true,
  wrapMode: 'window',
  wrapColumns: 40,
  bodyWidth: 'reading',
};

function validateSettings(value) {
  const result = { ...DEFAULT_SETTINGS, ...value };
  for (const key of ['fullWidthMarkdown', 'vimMode', 'autoSaveEnabled', 'backupEnabled']) {
    if (typeof result[key] !== 'boolean') throw new Error('設定値が不正です。');
  }
  if (!Number.isFinite(result.autoSaveMinutes) || result.autoSaveMinutes < 0 || result.autoSaveMinutes > 1440
    || !Number.isInteger(result.autoSaveBytes) || result.autoSaveBytes < 0 || result.autoSaveBytes > 10 * 1024 * 1024
    || !Number.isInteger(result.wrapColumns) || result.wrapColumns < 10 || result.wrapColumns > 500
    || !['window', 'columns', 'none'].includes(result.wrapMode)
    || !['new', 'exit'].includes(result.lastTabAction)
    || !['reading', 'full'].includes(result.bodyWidth)) throw new Error('設定値の範囲を確認してください。');
  if (result.autoSaveEnabled && result.autoSaveMinutes === 0 && result.autoSaveBytes === 0) throw new Error('自動保存の時間または変更バイト数を指定してください。');
  return Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map((key) => [key, result[key]]));
}

async function loadSettings(directory) {
  try { return validateSettings(JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8'))); }
  catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError || error.message.startsWith('設定値')) return { ...DEFAULT_SETTINGS };
    throw error;
  }
}

async function saveSettings(directory, value) {
  const validated = validateSettings(value);
  const temporary = path.join(directory, `settings.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify(validated, null, 2), { flag: 'wx' });
    await fs.rename(temporary, path.join(directory, 'settings.json'));
  } finally { await fs.rm(temporary, { force: true }); }
  return validated;
}

module.exports = { DEFAULT_SETTINGS, validateSettings, loadSettings, saveSettings };
