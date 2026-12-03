const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

(async () => {
  await fs.mkdir('test-results', { recursive: true });
  const directory = await fs.mkdtemp(path.resolve('test-results', 'features-'));
  const markdown = path.join(directory, '検索.md');
  const textFile = path.join(directory, '本文.txt');
  await fs.writeFile(markdown, '# 検索の文書\n\n猫と犬。猫と鳥。\n\nApple apple\n');
  await fs.writeFile(textFile, '別タブの猫\n');
  const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({ ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }), env: environment, timeout: 30000 });
  let originalSettings;
  try {
    const page = await application.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    originalSettings = (await page.evaluate(() => window.desktop.readSettings())).value;
    await application.evaluate(({ dialog }, paths) => {
      dialog.showMessageBox = async () => ({ response: 1 });
      dialog.showOpenDialog = async (_window, options) => ({ canceled: false, filePaths: options.properties.includes('openDirectory') ? [paths[0]] : paths.slice(1) });
    }, [directory, markdown, textFile]);
    const idle = () => page.locator('#open:enabled').waitFor();
    const menu = async (label) => application.evaluate(({ Menu }, label) => {
      for (const top of Menu.getApplicationMenu().items) { const item = top.submenu?.items.find((item) => item.label === label); if (item) { item.click(); return; } }
      throw new Error(label);
    }, label);
    const settings = async ({ auto = false, minutes = 3, bytes = 2048, wrap = 'window', columns = 40 } = {}) => {
      await page.locator('#settings').click();
      await page.locator('#setting-autosave').setChecked(auto);
      await page.locator('#setting-minutes').fill(String(minutes));
      await page.locator('#setting-bytes').fill(String(bytes));
      await page.locator('#setting-backup').check();
      await page.locator('#setting-wrap').selectOption(wrap);
      await page.locator('#setting-columns').fill(String(columns));
      await page.locator('#settings-save').click();
      await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
    };
    await page.locator('#open').click(); await idle();
    await page.locator('#search').click();
    await page.locator('#search-query').fill('猫');
    await page.waitForFunction(() => document.querySelectorAll('.search-result').length === 1);
    await page.locator('#search-scope').selectOption('all');
    await page.waitForFunction(() => document.querySelectorAll('.search-result').length === 3);
    await page.locator('.search-result').filter({ hasText: '検索.md' }).first().click(); await idle();
    assert.equal(await page.locator('#rich-editor').isVisible(), true);
    assert.equal(await page.evaluate(() => window.getSelection().toString()), '猫');
    await page.locator('#search-query').click();
    await page.locator('#search-query').press('End');
    await page.keyboard.insertText('犬');
    await menu('元に戻す');
    await page.waitForFunction(() => document.querySelector('#search-query').value === '猫');
    assert.equal(await page.locator('#dirty-dot').evaluate((element) => element.classList.contains('unsaved')), false);
    await page.locator('#search-query').fill('apple');
    await page.waitForFunction(() => document.querySelectorAll('.search-result').length === 2);
    await page.locator('#search-case').check();
    await page.waitForFunction(() => document.querySelectorAll('.search-result').length === 1);
    await page.locator('#search-case').uncheck();
    await page.locator('#search-regex').check();
    await page.locator('#search-query').fill('猫|犬');
    await page.waitForFunction(() => document.querySelectorAll('.search-result').length === 4);
    await page.locator('#search-query').fill('[');
    await page.waitForFunction(() => document.querySelector('#search-count').textContent.includes('正規表現'));
    await page.locator('#search-regex').uncheck();
    await page.locator('#search-query').fill('猫');
    await page.locator('#search-scope').selectOption('folder');
    await page.locator('#search-folder').click();
    await page.waitForFunction(() => document.querySelector('#search-count').textContent.includes('2 ファイル'));
    assert.equal(await page.locator('.search-result').count(), 3);
    await page.locator('.search-result').filter({ hasText: '検索.md' }).first().click(); await idle();
    assert.equal(await page.locator('#source-editor').isVisible(), true);
    assert.equal(await page.evaluate(() => window.getSelection().toString()), '猫');
    await page.locator('#search-close').click();
    console.log('PASS: current text, all tabs, rich selection, regex, case sensitivity, folder grep and jumping to results');

    // Export an actual PDF. The printer route is substituted to avoid submitting a print job.
    await page.getByRole('tab', { name: '無題.md', exact: true }).click(); await idle();
    const pdfPath = path.resolve('test-results', '印刷確認.pdf');
    await application.evaluate(({ dialog }, pdfPath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: pdfPath }); }, pdfPath);
    await menu('PDFに出力…');
    await page.waitForFunction(() => document.querySelector('#notice').textContent.includes('PDFに出力しました'));
    const pdf = await fs.readFile(pdfPath);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdf.length > 10000);
    await application.evaluate(({ app }) => {
      app.once('web-contents-created', (_event, contents) => { contents.print = (options, callback) => { globalThis.printOptions = options; callback(true); }; });
    });
    await menu('印刷…');
    await page.waitForFunction(() => document.querySelector('#notice').textContent.includes('プリンターへ'));
    assert.equal((await application.evaluate(() => globalThis.printOptions)).silent, false);
    console.log('PASS: actual PDF export and printer-dialog entry point');

    await page.locator('#tabs').getByTitle(textFile, { exact: true }).click(); await idle();
    // 1行目に収まる文字数を数える（折り返し位置の確認）
    const firstLineChars = (selector) => page.locator(selector).first().evaluate((element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT); const range = document.createRange();
      let first; let count = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (let index = 0; index < node.length; index++, count++) {
          range.setStart(node, index); range.setEnd(node, index + 1);
          const top = range.getBoundingClientRect().top;
          if (first === undefined) first = top; else if (Math.abs(top - first) > 3) return count;
        }
      }
      return count;
    });
    await page.locator('#source-editor .cm-content').fill('長い日本語の文章、ひらがなとカタカナ。'.repeat(30));
    await settings({ wrap: 'columns', columns: 20 });
    assert.equal(await firstLineChars('#source-editor .cm-line'), 20);
    await settings({ wrap: 'none' });
    assert.ok(await page.locator('#source-editor .cm-scroller').evaluate((element) => element.scrollWidth > element.clientWidth));
    await settings({ wrap: 'window' });
    assert.ok(await page.locator('#source-editor .cm-content').evaluate((element) => element.getBoundingClientRect().width > 700));
    await page.locator('.tab-name', { hasText: /^無題\.md$/ }).click(); await idle();
    await page.locator('#rich-mode').click(); await idle();
    // 整形表示：ウィンドウ幅ならウィンドウいっぱい、指定文字数ならかなや句読点を含めて指定字数で折り返す
    await page.locator('#rich-editor .ProseMirror > p').last().click();
    await page.keyboard.insertText('長い日本語の文章、ひらがなとカタカナ。'.repeat(30));
    const richWidth = () => page.locator('#rich-editor .ProseMirror').evaluate((element) => element.getBoundingClientRect().width);
    const windowWidth = await page.evaluate(() => document.querySelector('.workspace').clientWidth);
    assert.ok(await richWidth() > windowWidth - 40, `rich width ${await richWidth()} / ${windowWidth}`);
    await settings({ wrap: 'columns', columns: 30 });
    assert.equal(await firstLineChars('#rich-editor .ProseMirror p:has-text("長い日本語")'), 30);
    await settings();
    assert.ok(await richWidth() > windowWidth - 40);
    // ツールバーの折り返しボタンは1回で設定を切り替え、整形表示のまま保つ
    const panelWrap = () => page.locator('.editor-panel:not([hidden])').getAttribute('data-wrap');
    await page.locator('#wrap-none').click(); await idle();
    assert.equal(await panelWrap(), 'none');
    assert.equal(await page.locator('#wrap-none').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#wrap-window').getAttribute('aria-pressed'), 'false');
    await page.locator('#wrap-columns').click(); await idle();
    assert.equal(await panelWrap(), 'columns');
    await page.locator('#settings').click();
    assert.equal(await page.locator('#setting-wrap').inputValue(), 'columns');
    await page.locator('#settings-cancel').click();
    await page.locator('#wrap-window').click(); await idle();
    assert.equal(await panelWrap(), 'window');
    // Vimボタンは1回で有効・無効を切り替え、有効にした時はソース表示へ移る
    await page.locator('#vim-toggle').click(); await idle();
    assert.equal(await page.locator('#vim-toggle').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#source-editor').isVisible(), true);
    const consoleTheme = () => page.evaluate(() => document.body.dataset.vimConsole);
    assert.equal(await consoleTheme(), 'true');
    assert.equal(await page.locator('.workspace').evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(28, 30, 27)');
    await page.locator('#rich-mode').click(); await idle();
    assert.equal(await consoleTheme(), 'false');
    await page.locator('#wrap-none').click(); await idle();
    assert.equal(await page.locator('#rich-editor').isVisible(), true);
    await page.locator('#wrap-window').click(); await idle();
    await page.locator('#vim-toggle').click(); await idle();
    assert.equal(await page.locator('#vim-toggle').getAttribute('aria-pressed'), 'false');
    // ソース表示でVimを解除すると整形表示へ戻る
    await page.locator('#vim-toggle').click(); await idle();
    assert.equal(await page.locator('#source-editor').isVisible(), true);
    await page.locator('#vim-toggle').click(); await idle();
    assert.equal(await page.locator('#rich-editor').isVisible(), true);
    assert.equal(await consoleTheme(), 'false');
    // ソース表示の1行目の上に、全角換算の文字数ルーラーを表示する（整形表示では出さない）
    assert.equal(await page.locator('#rich-editor .column-ruler').count(), 0);
    await page.locator('#tabs').getByTitle(textFile, { exact: true }).click(); await idle();
    await page.locator('#source-editor .cm-content').fill('一二三四五六七八九十\n');
    assert.equal(await page.locator('#source-editor .column-ruler').isVisible(), true);
    const rulerGap = await page.evaluate(() => {
      const mark = document.querySelector('#source-editor .column-ruler-mark');
      const range = document.createRange(); range.selectNodeContents(document.querySelector('#source-editor .cm-line'));
      return Math.abs(mark.getBoundingClientRect().left - range.getBoundingClientRect().right);
    });
    assert.ok(rulerGap <= 1, `ruler offset ${rulerGap}px`);
    assert.equal(await page.locator('#source-editor .column-ruler-label').first().textContent(), '10');
    await page.locator('#source-editor .cm-content').fill('別タブの猫\n');
    await settings({ auto: true, minutes: 0, bytes: 1 });
    await page.locator('#source-editor .cm-content').fill('別タブの犬\n');
    await page.waitForFunction(() => !document.querySelector('#dirty-dot').classList.contains('unsaved'));
    assert.equal(await fs.readFile(textFile, 'utf8'), '別タブの犬\n');
    assert.equal(await fs.readFile(textFile + '.bak', 'utf8'), '別タブの猫\n');
    console.log('PASS: window-width/exact-column/no-wrap in source and rich views, toolbar wrap/Vim toggles, Vim console colors, source ruler and changed-byte autosave with backup');

    // Typing while an automatic save is in flight must remain editable and dirty.
    await application.evaluate((_electron, target) => {
      const fileSystem = process.getBuiltinModule('fs/promises');
      const original = fileSystem.rename;
      globalThis.restoreRename = () => { fileSystem.rename = original; };
      fileSystem.rename = async (from, to) => {
        if (to === target) await new Promise((resolve) => setTimeout(resolve, 300));
        return original(from, to);
      };
    }, textFile);
    await page.locator('#source-editor .cm-content').fill('自動保存中の本文');
    await page.waitForFunction(() => document.querySelector('#open').disabled);
    assert.equal(await page.locator('#source-editor .cm-content').getAttribute('contenteditable'), 'true');
    await page.keyboard.insertText('追記');
    await idle();
    assert.equal(await page.locator('#source-editor .cm-content').textContent(), '自動保存中の本文追記');
    assert.equal(await fs.readFile(textFile, 'utf8'), '自動保存中の本文');
    assert.equal(await page.locator('#dirty-dot').evaluate((element) => element.classList.contains('unsaved')), true);
    await application.evaluate(() => globalThis.restoreRename());
    await page.waitForFunction(() => !document.querySelector('#dirty-dot').classList.contains('unsaved'));
    assert.equal(await fs.readFile(textFile, 'utf8'), '自動保存中の本文追記');
    console.log('PASS: additional typing during autosave stays intact and is saved on the next pass');

    await settings({ auto: true, minutes: 0.5, bytes: 0 });
    await page.clock.install({ time: Date.now() });
    await page.locator('#source-editor .cm-content').fill('時間で自動保存する文章\n');
    await page.clock.fastForward(31000);
    await page.waitForFunction(() => !document.querySelector('#dirty-dot').classList.contains('unsaved'));
    assert.equal(await fs.readFile(textFile, 'utf8'), '時間で自動保存する文章\n');
    await settings({ auto: true, minutes: 0, bytes: 1 });
    await fs.writeFile(textFile, '外部の更新\n');
    await page.locator('#source-editor .cm-content').fill('こちらは編集中\n');
    await page.clock.fastForward(2500);
    await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('失敗'));
    assert.equal(await fs.readFile(textFile, 'utf8'), '外部の更新\n');
    assert.match(await page.locator('#source-editor').textContent(), /こちらは編集中/);
    await settings();
    assert.deepEqual(errors, []);
    console.log('PASS: time autosave and external-conflict protection');
  } finally {
    if (originalSettings) {
      const page = await application.firstWindow();
      await page.evaluate((settings) => window.desktop.writeSettings(settings), originalSettings).catch(() => {});
    }
    await application.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
