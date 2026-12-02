const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

(async () => {
  await fs.mkdir('test-results', { recursive: true });
  const directory = await fs.mkdtemp(path.resolve('test-results', 'vim-quit-'));
  const file = path.join(directory, '保存と終了.md');
  const otherFile = path.join(directory, '別の文書.txt');
  const newFile = path.join(directory, '新規.md');
  const original = '\uFEFF# 日本語\r\n\r\n元の本文\r\n';
  await fs.writeFile(file, original); await fs.writeFile(otherFile, '別の本文');
  const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({ ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }), env: environment, timeout: 30000 });
  let originalSettings;
  try {
    const page = await application.firstWindow(); const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    originalSettings = (await page.evaluate(() => window.desktop.readSettings())).value;
    await application.evaluate(({ dialog }) => {
      globalThis.confirmCount = 0; globalThis.saveCount = 0; globalThis.saveTarget = null;
      dialog.showMessageBox = async () => { globalThis.confirmCount++; return { response: 1 }; };
      dialog.showSaveDialog = async () => { globalThis.saveCount++; return globalThis.saveTarget ? { canceled: false, filePath: globalThis.saveTarget } : { canceled: true }; };
    });
    await page.locator('#settings').click(); await page.locator('#setting-vim').check();
    await page.locator('#setting-autosave').uncheck(); await page.locator('#setting-backup').check();
    await page.locator('#settings-save').click(); await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
    const idle = () => page.locator('#open:enabled').waitFor();
    const ex = async (value) => { await page.keyboard.press('Escape'); await page.keyboard.type(value); await page.keyboard.press('Enter'); await idle(); };
    const activeId = () => page.getByRole('tab', { selected: true }).getAttribute('id');
    const text = async () => (await page.locator('#source-editor .cm-line').allTextContents()).join('\n');
    const open = async (...paths) => {
      await application.evaluate(({ dialog }, paths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths }); }, paths);
      await page.locator('#open').click(); await idle();
    };
    const select = async (target) => { await page.locator('#tabs').getByTitle(target, { exact: true }).click(); await idle(); };
    await open(file, otherFile);
    const cleanId = await activeId(); const initialCount = await page.getByRole('tab').count();
    await ex(':q');
    assert.equal(await page.locator(`[id="${cleanId}"]`).count(), 0);
    assert.equal(await page.getByRole('tab').count(), initialCount - 1);
    assert.equal(await fs.readFile(otherFile, 'utf8'), '別の本文');
    await open(otherFile); await page.keyboard.type('i残す'); await page.keyboard.press('Escape');
    const otherId = await activeId(); const otherText = await text();
    await select(file); await page.keyboard.type('ggA追記'); await page.keyboard.press('Escape');
    const dirtyId = await activeId(); const dirtyText = await text();
    await ex(':q');
    assert.equal(await activeId(), dirtyId); assert.equal(await text(), dirtyText);
    assert.match(await page.locator('#notice').textContent(), /未保存の変更/);
    assert.equal(await fs.readFile(file, 'utf8'), original);
    assert.equal(await application.evaluate(() => globalThis.confirmCount), 0);
    await ex(':q!');
    assert.equal(await page.locator(`[id="${dirtyId}"]`).count(), 0);
    assert.equal(await fs.readFile(file, 'utf8'), original);
    await assert.rejects(fs.stat(file + '.bak'), { code: 'ENOENT' });
    await select(otherFile); assert.equal(await activeId(), otherId); assert.equal(await text(), otherText);
    console.log('PASS: :q closes clean tabs, blocks dirty tabs without a dialog; :q! discards only the current buffer without touching file/backup/other tabs');

    await open(file); await page.keyboard.type('ggA保存する追記'); await page.keyboard.press('Escape');
    const savedText = await text(); const savedId = await activeId();
    await ex(':wq');
    assert.equal(await page.locator(`[id="${savedId}"]`).count(), 0);
    assert.equal(await fs.readFile(file, 'utf8'), '\uFEFF' + savedText.replace(/\n/g, '\r\n'));
    assert.equal(await fs.readFile(file + '.bak', 'utf8'), original);
    await select(otherFile); assert.equal(await text(), otherText);
    console.log('PASS: :wq waits for successful save, preserves BOM/CRLF and backup, then closes only its tab');

    await page.locator('#new-tab').click(); await idle(); await page.keyboard.type('i新規の文章'); await page.keyboard.press('Escape');
    const draftId = await activeId(); const draftText = await text();
    await ex(':wq');
    assert.equal(await activeId(), draftId); assert.equal(await text(), draftText);
    assert.equal(await page.locator('#dirty-dot').evaluate((node) => node.classList.contains('unsaved')), true);
    await application.evaluate((_electron, target) => { globalThis.saveTarget = target; }, path.join(directory, '存在しない親', '新規.md'));
    await ex(':wq');
    assert.equal(await activeId(), draftId); assert.equal(await text(), draftText);
    assert.equal(await page.locator('#notice').evaluate((node) => node.classList.contains('error')), true);
    await application.evaluate((_electron, target) => { globalThis.saveTarget = target; }, newFile);
    await ex(':wq');
    assert.equal(await page.locator(`[id="${draftId}"]`).count(), 0);
    assert.equal(await fs.readFile(newFile, 'utf8'), draftText);
    console.log('PASS: unnamed :wq supports selecting a path; cancel or write failure keeps the dirty tab and text intact');

    await open(file); const conflictId = await activeId();
    await page.keyboard.type('ggA手元の変更'); await page.keyboard.press('Escape');
    const conflictText = await text(); const backup = await fs.readFile(file + '.bak');
    await fs.writeFile(file, '外部の更新');
    await ex(':wq');
    assert.equal(await activeId(), conflictId); assert.equal(await text(), conflictText);
    assert.match(await page.locator('#notice').textContent(), /外部で変更/);
    assert.equal(await fs.readFile(file, 'utf8'), '外部の更新');
    assert.deepEqual(await fs.readFile(file + '.bak'), backup);
    const saveCount = await application.evaluate(() => globalThis.saveCount);
    for (const value of [':q!!', ':wq other.md', ':wq!']) {
      await ex(value); assert.equal(await activeId(), conflictId); assert.equal(await text(), conflictText);
    }
    assert.equal(await application.evaluate(() => globalThis.saveCount), saveCount);
    await ex(':quit!');
    assert.equal(await page.locator(`[id="${conflictId}"]`).count(), 0);
    assert.equal(await fs.readFile(file, 'utf8'), '外部の更新');
    console.log('PASS: external conflicts never close/overwrite; malformed quit/save arguments are rejected; :quit! alias works');

    while (await page.getByRole('tab').count() > 1) await ex(':q!');
    const lastId = await activeId(); await ex(':q!');
    assert.equal(await page.getByRole('tab').count(), 1);
    assert.notEqual(await activeId(), lastId); assert.equal(await text(), '');
    assert.equal(await application.windows().length, 1);
    assert.equal(await fs.readFile(otherFile, 'utf8'), '別の本文');
    assert.equal(await application.evaluate(() => globalThis.confirmCount), 0);
    assert.deepEqual(errors, []);
    console.log('PASS: closing the last tab leaves an empty tab, keeps the window open, and does not show confirmation for :q!');
  } finally {
    if (originalSettings) { const page = await application.firstWindow(); await page.evaluate((settings) => window.desktop.writeSettings(settings), originalSettings); }
    await application.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
