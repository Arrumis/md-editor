const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({ ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }), env: environment, timeout: 30000 });
  let originalSettings;
  try {
    const page = await application.firstWindow();
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    await page.locator('#open:enabled').waitFor();
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('.editor-panel')), true);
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
    // Deliberately do not click the editor: this is the user's reported workflow.
    await page.keyboard.type('iabc');
    assert.equal(await page.locator('#source-editor .cm-content').innerText(), 'abc');
    assert.equal(await page.locator('#source-editor .vim-mode-label').innerText(), '--INSERT--');
    console.log('PASS: enabling Vim and immediately pressing i allows typing without another click');

    const firstTab = await page.getByRole('tab', { selected: true }).getAttribute('id');
    await page.keyboard.press('Escape');
    await page.locator('#source-mode').click(); await idle();
    await page.keyboard.type('A!'); await page.keyboard.press('Escape');
    assert.equal(await page.locator('#source-editor .cm-content').innerText(), 'abc!');
    await page.locator('#new-tab').click(); await idle();
    await page.keyboard.type('Isecond'); await page.keyboard.press('Escape');
    assert.equal(await page.locator('#source-editor .cm-content').innerText(), 'second');
    await page.locator(`[id="${firstTab}"]`).click(); await idle();
    await page.keyboard.type('A?'); await page.keyboard.press('Escape');
    assert.equal(await page.locator('#source-editor .cm-content').innerText(), 'abc!?');
    console.log('PASS: uppercase I and immediate input after creating/switching tabs and choosing source mode');

    await page.keyboard.press('a');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: '日本語', selectionStart: 3, selectionEnd: 3 });
    await cdp.send('Input.insertText', { text: '日本語' });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#source-editor .cm-content').innerText(), 'abc!?日本語');
    await setVim(false);
    // Vimを解除すると整形表示へ戻る。ソースへ切り替えて通常の入力を確かめる
    assert.equal(await page.locator('#rich-editor').isVisible(), true);
    await page.locator('#source-mode').click(); await idle();
    await page.keyboard.press('Control+End'); await page.keyboard.type('i');
    assert.equal(await page.locator('#source-editor .cm-content').innerText(), 'abc!?日本語i');
    console.log('PASS: Japanese IME input and returning to regular typing after disabling Vim');
  } finally {
    if (originalSettings) {
      const page = await application.firstWindow(); await page.evaluate((settings) => window.desktop.writeSettings(settings), originalSettings);
    }
    await application.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
