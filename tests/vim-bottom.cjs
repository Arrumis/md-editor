const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

// Vimモードで最終行（および文書途中の画面下端の行）へ移動したとき、
// 下部の --NORMAL-- 表示に行が隠れないことを確かめる。
(async () => {
  const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({ ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }), env: environment, timeout: 30000 });
  let originalSettings;
  try {
    const page = await application.firstWindow();
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    await page.locator('#open:enabled').waitFor();
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    originalSettings = (await page.evaluate(() => window.desktop.readSettings())).value;
    const idle = () => page.locator('#open:enabled').waitFor();
    const setVim = async (enabled) => {
      await page.locator('#settings').click();
      await page.locator('#setting-vim').setChecked(enabled);
      await page.locator('#setting-autosave').uncheck();
      await page.locator('#settings-save').click();
      await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
      await idle();
    };
    await setVim(false);
    await page.locator('#new-tab').click(); await idle();
    await setVim(true);
    const text = Array.from({ length: 120 }, (_, i) => `line ${i + 1}`).join('\n');
    await page.keyboard.press('i');
    await page.keyboard.insertText(text);
    await page.keyboard.press('Escape');
    const check = async (label) => {
      await page.waitForTimeout(150);
      const r = await page.evaluate(() => {
        const line = document.querySelector('#source-editor .cm-activeLine').getBoundingClientRect();
        const panel = document.querySelector('#source-editor .cm-panels-bottom').getBoundingClientRect();
        return { lineBottom: line.bottom, panelTop: panel.top };
      });
      if (r.lineBottom > r.panelTop + 0.5) await page.screenshot({ path: 'test-results/vim-bottom-fail.png' });
      assert.ok(r.lineBottom <= r.panelTop + 0.5, `${label}: line bottom ${r.lineBottom} > panel top ${r.panelTop}`);
    };
    const results = [];
    const probe = async (label) => {
      await page.waitForTimeout(60);
      const r = await page.evaluate(() => {
        const line = document.querySelector('#source-editor .cm-activeLine').getBoundingClientRect();
        const panel = document.querySelector('#source-editor .cm-panels-bottom').getBoundingClientRect();
        const ruler = document.querySelector('#source-editor .cm-panels-top').getBoundingClientRect();
        return [Math.round(line.bottom - panel.top), Math.round(ruler.bottom - line.top)];
      });
      if (r[0] > 0) results.push(`${label} bottom:${r[0]}`);
      if (r[1] > 0) results.push(`${label} top:${r[1]}`);
    };
    for (const height of [900, 600]) {
      await page.setViewportSize({ width: 1000, height });
      await page.keyboard.type('gg');
      for (let i = 0; i < 119; i++) { await page.keyboard.press('j'); await probe(`h${height} j${i}`); }
      await page.keyboard.type('gg'); await page.keyboard.press('Control+d'); await probe(`h${height} C-d`);
      await page.keyboard.type('gg'); await page.keyboard.type('G'); await probe(`h${height} G`);
      await page.keyboard.type('A');
      for (let i = 0; i < 5; i++) { await page.keyboard.press('Enter'); await page.keyboard.type('x'); await probe(`h${height} enter${i}`); }
      await page.keyboard.press('Escape'); await probe(`h${height} esc`);
      await page.keyboard.type('5dd');
      await page.keyboard.type('G');
      for (let i = 0; i < 119; i++) { await page.keyboard.press('k'); await probe(`h${height} k${i}`); }
    }
    if (results.length) await page.screenshot({ path: 'test-results/vim-bottom-fail.png' });
    assert.deepEqual(results, []);
    console.log('PASS: the cursor line stays between the ruler and the Vim mode indicator');
  } finally {
    if (originalSettings) {
      const page = await application.firstWindow(); await page.evaluate((settings) => window.desktop.writeSettings(settings), originalSettings);
    }
    await application.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
