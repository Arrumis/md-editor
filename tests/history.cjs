const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

(async () => {
  const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({ ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }), env: environment, timeout: 30000 });
  try {
    const page = await application.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    await page.clock.install({ time: Date.now() });
    for (const mode of ['source', 'rich']) {
      await page.locator('#new').click(); await page.locator('#open:enabled').waitFor();
      if (mode === 'source') await page.locator('#source-mode').click();
      const editor = page.locator(mode === 'source' ? '#source-editor .cm-content' : '#rich-editor .ProseMirror');
      await editor.click();
      for (let count = 0; count < 110; count++) {
        await page.clock.fastForward(400);
        await page.keyboard.insertText('x');
      }
      assert.equal(await editor.textContent(), 'x'.repeat(110));
      const target = path.resolve('test-results', `履歴-${mode}.md`);
      await application.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, target);
      await page.locator('#save').click(); await page.locator('#open:enabled').waitFor();
      assert.match(await fs.readFile(target, 'utf8'), /x{110}/);
      await page.locator(mode === 'source' ? '#rich-mode' : '#source-mode').click();
      await page.locator(mode === 'source' ? '#source-mode' : '#rich-mode').click();
      for (let count = 0; count < 100; count++) await page.locator('#undo').click();
      assert.equal(await editor.textContent(), 'x'.repeat(10), `${mode}: 100 undo operations`);
      for (let count = 0; count < 100; count++) await page.locator('#redo').click();
      assert.equal(await editor.textContent(), 'x'.repeat(110), `${mode}: 100 redo operations`);
      console.log(`PASS: ${mode} stores 110 edit groups, preserves them through Save and mode switches, and supports 100 undo/redo operations`);
    }
    assert.deepEqual(errors, []);
  } finally { await application.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
