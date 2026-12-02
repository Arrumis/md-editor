const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

(async () => {
  await fs.mkdir('test-results', { recursive: true });
  const directory = await fs.mkdtemp(path.resolve('test-results', 'last-tab-'));
  const file = path.join(directory, '終了時の保存.md'); await fs.writeFile(file, '元の本文');
  const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
  const applications = []; let settingsPath; let originalSettings;
  const launch = async (filePath) => {
    const args = filePath ? [filePath] : [];
    const application = await electron.launch({ ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args } : { args: ['.', ...args] }), env: environment, timeout: 30000 });
    const record = { application, closed: false }; applications.push(record);
    application.on('close', () => { record.closed = true; });
    const page = await application.firstWindow(); await page.waitForFunction(() => document.body.dataset.ready === 'true');
    await page.locator('#open:enabled').waitFor();
    if (!settingsPath) {
      settingsPath = path.join(await application.evaluate(({ app }) => app.getPath('userData')), 'settings.json');
      try { originalSettings = await fs.readFile(settingsPath); await fs.writeFile(path.join(directory, 'original-settings.json'), originalSettings); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    await application.evaluate(({ dialog }) => {
      globalThis.confirmations = 0; globalThis.answer = 1;
      dialog.showMessageBox = async () => { globalThis.confirmations++; return { response: globalThis.answer }; };
      dialog.showSaveDialog = async () => ({ canceled: true });
    });
    const idle = () => page.locator('#open:enabled').waitFor();
    const typeEx = async (command) => { await page.keyboard.press('Escape'); await page.keyboard.type(command); await page.keyboard.press('Enter'); };
    return {
      application, page, idle, typeEx,
      ex: async (command) => { await typeEx(command); await idle(); },
      exitEx: async (command) => { const closed = application.waitForEvent('close'); await typeEx(command); await closed; assert.equal(application.windows().length, 0); },
      configure: async (action) => {
        await page.locator('#settings').click(); await page.locator('#setting-vim').check(); await page.locator('#setting-autosave').uncheck();
        await page.locator('#setting-last-tab').selectOption(action);
        await page.locator('#settings-save').click(); await page.locator('#settings-dialog').waitFor({ state: 'hidden' }); await idle();
      },
    };
  };
  try {
    let session = await launch(); await session.configure('new');
    await session.page.locator('#new-tab').click(); await session.idle();
    const oldId = await session.page.getByRole('tab', { selected: true }).getAttribute('id');
    await session.ex(':q!');
    assert.equal(await session.page.getByRole('tab').count(), 1);
    const lastId = await session.page.getByRole('tab', { selected: true }).getAttribute('id');
    await session.ex(':q');
    assert.equal(await session.page.getByRole('tab').count(), 1);
    assert.notEqual(await session.page.getByRole('tab', { selected: true }).getAttribute('id'), lastId);
    assert.equal(await session.page.locator(`[id="${oldId}"]`).count(), 0);
    assert.equal(await session.page.locator('#source-editor .cm-content').textContent(), '');
    assert.equal(await session.page.locator('#filename').textContent(), '無題.md');
    await session.page.locator('#settings').click(); await session.page.locator('#setting-last-tab').selectOption('exit');
    await session.page.locator('#settings-cancel').click();
    await session.page.locator('#settings').click();
    assert.equal(await session.page.locator('#setting-last-tab').inputValue(), 'new');
    await session.page.locator('#settings-cancel').click();
    await session.configure('exit');
    assert.equal(JSON.parse(await fs.readFile(settingsPath, 'utf8')).lastTabAction, 'exit');
    await session.page.locator('#new-tab').click(); await session.idle();
    await session.ex(':q!');
    assert.equal(await session.page.getByRole('tab').count(), 1);
    await session.exitEx(':q');
    console.log('PASS: blank Markdown option, cancel leaves setting unchanged, exit option applies only to the final tab, clean :q exits');

    session = await launch();
    await session.page.locator('#settings').click();
    assert.equal(await session.page.locator('#setting-last-tab').inputValue(), 'exit');
    await session.page.locator('#settings-save').click(); await session.page.locator('#settings-dialog').waitFor({ state: 'hidden' });
    await session.page.keyboard.type('i未保存の本文'); await session.page.keyboard.press('Escape');
    await session.ex(':q');
    assert.equal(session.application.windows().length, 1);
    assert.match(await session.page.locator('#notice').textContent(), /未保存/);
    await session.exitEx(':q!');
    console.log('PASS: setting persists across restart; dirty :q is blocked and :q! exits without saving');

    session = await launch(file);
    await session.page.keyboard.type('A追記'); await session.page.keyboard.press('Escape');
    await session.exitEx(':wq');
    assert.equal(await fs.readFile(file, 'utf8'), '元の本文追記');
    console.log('PASS: final-tab :wq saves the file successfully before exiting');

    session = await launch();
    await session.page.keyboard.type('i保存先をキャンセル'); await session.page.keyboard.press('Escape');
    await session.ex(':wq');
    assert.equal(session.application.windows().length, 1);
    assert.equal(await session.page.locator('#dirty-dot').evaluate((node) => node.classList.contains('unsaved')), true);
    assert.match(await session.page.locator('#source-editor .cm-content').textContent(), /保存先をキャンセル/);
    await session.exitEx(':q!');
    console.log('PASS: canceling Save in :wq retains the final dirty tab even when exit is selected');

    session = await launch(file);
    await session.page.keyboard.type('i破棄する変更'); await session.page.keyboard.press('Escape');
    await session.application.evaluate(() => { globalThis.answer = 2; });
    await session.page.locator('#tabs .tab-close').click(); await session.idle();
    assert.equal(session.application.windows().length, 1);
    await session.application.evaluate(() => { globalThis.answer = 1; });
    const closed = session.application.waitForEvent('close'); await session.page.locator('#tabs .tab-close').click(); await closed;
    assert.equal(await fs.readFile(file, 'utf8'), '元の本文追記');
    console.log('PASS: tab-close button shares the setting and respects unsaved confirmation/cancel before exiting');
  } finally {
    try {
      for (const { application, closed } of applications) {
        if (!closed) { await application.evaluate(() => { globalThis.answer = 1; }); await application.close(); }
      }
    } finally {
      if (settingsPath) {
        if (originalSettings) await fs.writeFile(settingsPath, originalSettings);
        else await fs.rm(settingsPath, { force: true });
      }
    }
  }
})().catch((error) => { console.error(error); process.exit(1); });
