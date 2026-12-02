const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { readDocument, saveDocument } = require('../electron/files.cjs');
const { DEFAULT_SETTINGS, loadSettings, saveSettings, validateSettings } = require('../electron/settings.cjs');

test('バックアップを直前世代に更新し、未編集保存では世代を進めない', async () => {
  await fs.mkdir('test-results', { recursive: true });
  const directory = await fs.mkdtemp(path.resolve('test-results', 'backup-'));
  const target = path.join(directory, '本文.txt');
  await fs.writeFile(target, '\uFEFF最初の本文\r\n');
  let document = await readDocument(target);
  document = await saveDocument(document, target, '二番目\n', document.hash, { backup: true });
  assert.equal(await fs.readFile(target + '.bak', 'utf8'), '\uFEFF最初の本文\r\n');
  document = await saveDocument(document, target, '三番目\n', document.hash, { backup: true });
  assert.equal(await fs.readFile(target + '.bak', 'utf8'), '\uFEFF二番目\r\n');
  await saveDocument(document, target, document.text, document.hash, { backup: true });
  assert.equal(await fs.readFile(target + '.bak', 'utf8'), '\uFEFF二番目\r\n');
});

test('バックアップに失敗した場合は本文を上書きしない', async () => {
  const directory = await fs.mkdtemp(path.resolve('test-results', 'backup-failure-'));
  const target = path.join(directory, '本文.txt');
  await fs.writeFile(target, '元の本文');
  await fs.mkdir(target + '.bak');
  const document = await readDocument(target);
  await assert.rejects(saveDocument(document, target, '書き換え', document.hash, { backup: true }));
  assert.equal(await fs.readFile(target, 'utf8'), '元の本文');
});

test('保存設定を読み戻し、不正な自動保存設定を拒否する', async () => {
  const directory = await fs.mkdtemp(path.resolve('test-results', 'settings-'));
  assert.deepEqual(await loadSettings(directory), DEFAULT_SETTINGS);
  const settings = { ...DEFAULT_SETTINGS, autoSaveEnabled: true, autoSaveMinutes: 2, autoSaveBytes: 1024, wrapMode: 'columns', wrapColumns: 35 };
  await saveSettings(directory, settings);
  assert.deepEqual(await loadSettings(directory), settings);
  assert.throws(() => validateSettings({ autoSaveEnabled: true, autoSaveMinutes: 0, autoSaveBytes: 0 }));
});

test('最後のタブの設定は旧設定で空タブを既定にし、終了の選択を保存する', async () => {
  const directory = await fs.mkdtemp(path.resolve('test-results', 'last-tab-settings-'));
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ vimMode: true }));
  assert.equal((await loadSettings(directory)).lastTabAction, 'new');
  await saveSettings(directory, { ...DEFAULT_SETTINGS, lastTabAction: 'exit' });
  assert.equal((await loadSettings(directory)).lastTabAction, 'exit');
  assert.throws(() => validateSettings({ lastTabAction: 'invalid' }), /設定値/);
});

test('本文の幅は旧設定で読みやすい幅を既定にし、ウィンドウいっぱいの選択を保存する', async () => {
  const directory = await fs.mkdtemp(path.resolve('test-results', 'body-width-settings-'));
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ wrapMode: 'window' }));
  assert.equal((await loadSettings(directory)).bodyWidth, 'reading');
  await saveSettings(directory, { ...DEFAULT_SETTINGS, bodyWidth: 'full' });
  assert.equal((await loadSettings(directory)).bodyWidth, 'full');
  assert.throws(() => validateSettings({ bodyWidth: 'wide' }), /設定値/);
});

test('変更バイト数は削除と同じ長さの置換も数える', async () => {
  const { changedByteCount } = await import('../src/changed-bytes.ts');
  assert.equal(changedByteCount('ABCDEF', 'ABxyEF'), 2);
  assert.equal(changedByteCount('ABCDEF', 'ABEF'), 2);
  assert.equal(changedByteCount('AB', 'ABあ'), 3);
  assert.equal(changedByteCount('同じ', '同じ'), 0);
});

test('検索で正規表現、大文字小文字、単語、ゼロ文字一致を扱う', async () => {
  const { searchText } = await import('../shared/search.mjs');
  const options = { regex: false, caseSensitive: false, wholeWord: false };
  assert.equal(searchText('Apple apple APPLE', 'apple', options).length, 3);
  assert.equal(searchText('Apple apple APPLE', 'apple', { ...options, caseSensitive: true }).length, 1);
  assert.equal(searchText('cat scatter cat', 'cat', { ...options, wholeWord: true }).length, 2);
  assert.equal(searchText('猫\n猫猫\n犬', '猫+', { ...options, regex: true })[1].line, 2);
  assert.equal(searchText('aaa', '^|$', { ...options, regex: true }).length, 2);
  assert.equal(searchText('a[b]\\c', '[b]\\', options).length, 1);
  assert.throws(() => searchText('text', '[', { ...options, regex: true }), /正規表現/);
});
