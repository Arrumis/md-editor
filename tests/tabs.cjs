const { _electron: electron } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  await fs.mkdir('test-results', { recursive: true });
  const directory = await fs.mkdtemp(path.resolve('test-results', 'tabs-'));
  const first = path.join(directory, 'メモ.md');
  const second = path.join(directory, '作業.txt');
  const renamed = path.join(directory, '作業の保存.txt');
  await fs.writeFile(first, '# 最初のファイル\n\n最初の内容\n');
  await fs.writeFile(second, 'テキストの内容\n');
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({
    ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }),
    env: environment, timeout: 30000,
  });
  const errors = [];
  const menu = async (label) => application.evaluate(({ Menu }, label) => {
    for (const item of Menu.getApplicationMenu().items) {
      const command = item.submenu?.items.find((item) => item.label === label);
      if (command) { command.click(); return; }
    }
    throw new Error('Menu item missing: ' + label);
  }, label);
  try {
    const page = await application.firstWindow();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    const waitIdle = () => page.locator('#open:enabled').waitFor();
    const selectTab = async (filePath) => { await page.locator('#tabs').getByTitle(filePath, { exact: true }).click(); await waitIdle(); };
    const openFiles = async (paths) => {
      await application.evaluate(({ dialog }, paths) => {
        dialog.showOpenDialog = async (_window, options) => {
          if (!options.properties.includes('multiSelections')) throw new Error('Multiple selection disabled');
          return { canceled: false, filePaths: paths };
        };
      }, paths);
      await page.locator('#open').click();
      await waitIdle();
    };
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 2 }); });
    await page.locator('#new-tab').click();
    await waitIdle();
    assert.equal(await page.getByRole('tab').count(), 2);
    assert.equal(await page.locator('#rich-editor').isVisible(), true);
    assert.equal(await page.evaluate(() => document.querySelector('#tabs').lastElementChild.id), 'new-tab');
    await page.locator('.tab.active .tab-close').click();
    await waitIdle();
    assert.equal(await page.getByRole('tab').count(), 1);
    await openFiles([first, second]);
    assert.equal(await page.getByRole('tab').count(), 3);
    assert.equal(await page.locator('#filename').textContent(), '作業.txt');
    await page.locator('#source-editor .cm-content').fill('テキストを変更');
    await selectTab(first);
    assert.equal(await page.locator('#rich-editor').isVisible(), true);
    await page.locator('#rich-editor .ProseMirror').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('Markdownを追記');
    await page.waitForFunction(() => document.querySelector('#dirty-dot').classList.contains('unsaved'));
    await selectTab(second);
    assert.equal(await page.locator('#source-editor .cm-content').textContent(), 'テキストを変更');
    await page.locator('#undo').click();
    assert.match(await page.locator('#source-editor .cm-content').textContent(), /テキストの内容/);
    await page.locator('#redo').click();
    assert.equal(await page.locator('#source-editor .cm-content').textContent(), 'テキストを変更');
    await selectTab(first);
    assert.match(await page.locator('#rich-editor').textContent(), /Markdownを追記/);
    await page.locator('#undo').click();
    await page.waitForFunction(() => !document.querySelector('#rich-editor').textContent.includes('Markdownを追記'));
    await page.locator('#redo').click();
    await page.waitForFunction(() => document.querySelector('#rich-editor').textContent.includes('Markdownを追記'));
    await page.locator('#save').click();
    await waitIdle();
    assert.match(await fs.readFile(first, 'utf8'), /Markdownを追記/);
    assert.equal(await fs.readFile(second, 'utf8'), 'テキストの内容\n');

    // Saving another tab onto an already open file must not corrupt its snapshot.
    await selectTab(second);
    await application.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, first);
    await page.locator('#save-as').click();
    await waitIdle();
    assert.match(await page.locator('#notice').textContent(), /別のタブ/);
    assert.match(await fs.readFile(first, 'utf8'), /Markdownを追記/);
    await application.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, renamed);
    await page.locator('#save-as').click();
    await waitIdle();
    assert.equal(await page.locator('#filename').textContent(), '作業の保存.txt');
    assert.equal(await fs.readFile(renamed, 'utf8'), 'テキストを変更');

    await selectTab(first);
    await page.locator('#source-mode').click();
    await waitIdle();
    await page.locator('#source-editor .cm-content').fill('# タブに残しておく変更\n');
    await openFiles([first]);
    assert.equal(await page.getByRole('tab').count(), 3);
    assert.match(await page.locator('#source-editor').textContent(), /タブに残しておく変更/);

    const otherDirectory = path.join(directory, '別の場所');
    await fs.mkdir(otherDirectory);
    const sameName = path.join(otherDirectory, 'メモ.md');
    await fs.writeFile(sameName, '# 同じ名前の別ファイル\n');
    await openFiles([sameName]);
    assert.equal(await page.getByRole('tab').count(), 4);
    assert.match(await page.locator('#rich-editor').textContent(), /同じ名前の別ファイル/);

    // Closing an inactive dirty tab asks about that document and supports cancellation.
    await page.locator('#tabs').getByTitle(first, { exact: true }).locator('..').getByRole('button', { name: 'メモ.mdを閉じる', exact: true }).click();
    await waitIdle();
    assert.equal(await page.getByRole('tab').count(), 4);
    assert.match(await page.locator('#source-editor').textContent(), /タブに残しておく変更/);
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    await menu('タブを閉じる');
    await page.waitForFunction(() => document.querySelectorAll('[role=tab]').length === 3);
    await waitIdle();
    assert.equal(await page.getByRole('tab').count(), 3);
    await selectTab(renamed);
    assert.equal(await page.locator('#source-editor .cm-content').textContent(), 'テキストを変更');

    // Source mode survives tab changes.
    await selectTab(sameName);
    await page.locator('#source-mode').click();
    await selectTab(renamed);
    await selectTab(sameName);
    assert.equal(await page.locator('#source-editor').isVisible(), true);

    await page.locator('#guide-toggle').click();
    assert.equal(await page.locator('#markdown-guide').isVisible(), true);
    assert.equal(await page.locator('.guide-example').count(), 11);
    assert.match(await page.locator('#guide-content').textContent(), /\*\*太字\*\*/);
    await page.getByRole('tab', { name: '無題.md', exact: true }).click();
    await waitIdle();
    await page.screenshot({ path: 'test-results/tabs-guide.png' });
    await selectTab(sameName);
    await page.locator('#guide-close').click();
    assert.equal(await page.locator('#markdown-guide').isVisible(), false);
    await menu('Markdownの書き方');
    await page.locator('#markdown-guide').waitFor({ state: 'visible' });
    await page.locator('#guide-close').press('Escape');
    assert.equal(await page.locator('#markdown-guide').isVisible(), false);

    await menu('次のタブ');
    await page.waitForFunction(() => document.querySelector('#filename').textContent === '無題.md');
    await waitIdle();
    assert.equal(await page.locator('#filename').textContent(), '無題.md');
    await menu('前のタブ');
    await page.waitForFunction(() => document.querySelector('#filename').textContent === 'メモ.md');
    await waitIdle();
    assert.equal(await page.locator('#filename').textContent(), 'メモ.md');
    await menu('検索…');
    await page.locator('#search-panel').waitFor({ state: 'visible' });

    // Window-close cancellation must keep all tabs, including earlier discarded ones.
    await page.locator('#source-editor .cm-content').fill('# 二つ目の変更\n');
    await selectTab(renamed);
    await page.locator('#source-editor .cm-content').fill('一つ目の変更');
    await application.evaluate(({ dialog }) => {
      globalThis.confirmMessages = [];
      const choices = [1, 2];
      dialog.showMessageBox = async (_window, options) => {
        globalThis.confirmMessages.push(options.message);
        return { response: choices.shift() ?? 2 };
      };
    });
    await menu('終了');
    await page.waitForFunction(() => document.querySelector('#filename').textContent === 'メモ.md');
    await waitIdle();
    assert.equal(await page.getByRole('tab').count(), 3);
    assert.equal(await page.locator('.tab .unsaved').count(), 2);
    const messages = await application.evaluate(() => globalThis.confirmMessages);
    assert.equal(messages.length, 2);
    assert.match(messages[0], /作業の保存.txt/);
    assert.match(messages[1], /メモ.md/);

    // Closing the final document replaces it with a usable blank tab.
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    for (let count = 3; count > 1; count--) {
      await menu('タブを閉じる');
      await page.waitForFunction((expected) => document.querySelectorAll('[role=tab]').length === expected, count - 1);
      await waitIdle();
      assert.equal(await page.getByRole('tab').count(), count - 1);
    }
    await menu('タブを閉じる');
    await page.waitForFunction(() => document.querySelector('#filename').textContent === '無題.md');
    await waitIdle();
    assert.equal(await page.getByRole('tab').count(), 1);
    assert.equal(await page.locator('#filename').textContent(), '無題.md');
    const invalid = path.join(directory, 'UTF8以外.txt');
    await fs.writeFile(invalid, Buffer.from([0x82, 0xa0]));
    await openFiles([first, invalid]);
    assert.equal(await page.getByRole('tab').count(), 1);
    assert.equal((await page.evaluate(() => window.desktop.initial())).value.length, 1);
    assert.match(await page.locator('#notice').textContent(), /UTF-8/);

    // Canceling Save As while closing a dirty last tab must preserve its contents.
    await page.locator('#source-mode').click();
    await waitIdle();
    await page.locator('#source-editor .cm-content').fill('キャンセルで残す内容');
    await application.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 });
      dialog.showSaveDialog = async () => ({ canceled: true });
    });
    await page.getByRole('button', { name: '無題.mdを閉じる', exact: true }).click();
    await waitIdle();
    assert.equal(await page.getByRole('tab').count(), 1);
    assert.match(await page.locator('#source-editor').textContent(), /キャンセルで残す内容/);
    assert.deepEqual(errors, []);
    console.log('PASS: multiple open, tab buffers, independent undo/redo and saves, duplicate paths, same filenames, close/cancel, window exit cancellation, last tab, guide, menus');
  } finally {
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); }).catch(() => {});
    await application.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
