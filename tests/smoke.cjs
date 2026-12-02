const { _electron: electron } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  await fs.mkdir('test-results', { recursive: true });
  const errors = [];
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({
    ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }),
    env: environment, timeout: 30000,
  });
  application.process().stderr.on('data', (chunk) => process.stderr.write(chunk));
  try {
    if (process.argv[2]) {
      const userData = await application.evaluate(({ app }) => app.getPath('userData'));
      assert.equal(userData, path.join(path.dirname(path.resolve(process.argv[2])), 'data'));
    }
    const page = await application.firstWindow();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    await page.locator('#open:enabled').waitFor();
    assert.equal(await page.locator('.toolbar').evaluate((element) => element.getBoundingClientRect().height), 26);
    for (const button of await page.locator('.toolbar button').all()) {
      assert.ok(await button.getAttribute('aria-label'));
      assert.ok(await button.getAttribute('data-tooltip'));
      // 表示モードの切り替えは文字付きのため幅を固定しない
      if (await button.evaluate((element) => !!element.closest('.mode-switch'))) continue;
      assert.equal(await button.evaluate((element) => element.getBoundingClientRect().width), 25);
    }
    assert.equal(await page.locator('#rich-mode .mode-label').textContent(), '整形');
    // アイコンにマウスを重ねると説明が出て、離すと消える
    await page.locator('#save').hover();
    await page.locator('#tooltip').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#tooltip').textContent(), '保存（Ctrl+S）');
    await page.mouse.move(600, 400);
    await page.locator('#tooltip').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#source-mode .mode-label').textContent(), 'ソース');
    console.log('Startup', await page.locator('#notice').textContent());
    assert.equal(await page.locator('#rich-editor').isVisible(), true);
    await page.locator('.ProseMirror h1').waitFor();
    await page.screenshot({ path: 'test-results/prototype.png' });
    assert.equal(await page.locator('#dirty-dot').getAttribute('class'), 'dot');

    // Native dialogs are substituted only inside this test process.
    const target = path.resolve('test-results', '日本語 空白 📝.md');
    await application.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
      dialog.showMessageBox = async () => ({ response: 2 });
    }, target);
    await page.locator('#save').click();
    await page.locator('#open:enabled').waitFor();
    const original = await fs.readFile(target, 'utf8');
    assert.match(original, /# 書くことから/);
    assert.match(await page.locator('#state').textContent(), /保存済み/);
    assert.equal(await page.locator('#japanese-input').innerText(), 'あ');
    assert.equal(await page.locator('#source-mode svg').count(), 1);

    // Switching modes alone must not dirty the document.
    await page.locator('#source-mode').click();
    await page.locator('#source-editor').waitFor({ state: 'visible' });
    await page.locator('#rich-mode').click();
    await page.locator('#rich-editor').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#dirty-dot').getAttribute('class'), 'dot');

    const editor = page.locator('.ProseMirror').first();
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('日本語の追記を保存します。');
    await page.waitForFunction(() => document.querySelector('#dirty-dot').classList.contains('unsaved'));
    await application.evaluate(({ Menu }) => Menu.getApplicationMenu().items[1].submenu.items[0].click());
    await page.waitForFunction(() => !document.querySelector('.ProseMirror').textContent.includes('日本語の追記を保存します。'));
    await application.evaluate(({ Menu }) => Menu.getApplicationMenu().items[1].submenu.items[1].click());
    await page.waitForFunction(() => document.querySelector('.ProseMirror').textContent.includes('日本語の追記を保存します。'));
    await page.locator('#save').click();
    await page.waitForFunction(() => !document.querySelector('#dirty-dot').classList.contains('unsaved'));
    assert.match(await fs.readFile(target, 'utf8'), /日本語の追記を保存します。/);

    // An external edit must be detected by the normal Save entry point.
    await fs.writeFile(target, '# 外部から変更\n');
    await editor.click();
    await page.keyboard.insertText('追加');
    await page.locator('#save').click();
    await page.waitForFunction(() => document.querySelector('#notice').classList.contains('error'));
    assert.match(await page.locator('#notice').textContent(), /外部で変更/);
    assert.equal(await fs.readFile(target, 'utf8'), '# 外部から変更\n');

    // Cancel preserves the document, then discard permits opening another one.
    await application.evaluate(({ Menu }) => Menu.getApplicationMenu().items[0].submenu.items.find((item) => item.label === 'タブを閉じる').click());
    await page.locator('#open:enabled').waitFor();
    assert.equal(await page.locator('#filename').textContent(), '日本語 空白 📝.md');
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    await page.locator('#new-text').click();
    await page.waitForFunction(() => document.querySelector('#filename').textContent === '無題.txt');
    assert.equal(await page.locator('#source-editor').isVisible(), true);
    await page.locator('#source-editor .cm-content[contenteditable=true]').fill('# これは普通のテキストです');
    assert.equal(await page.locator('#rich-mode').isDisabled(), true);

    // Unsupported HTML stays intact in source mode.
    const unsupported = path.resolve('test-results', 'unsupported.md');
    await fs.writeFile(unsupported, '# HTMLを含む文書\n\n<section>残す内容</section>\n');
    await application.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] });
    }, unsupported);
    await page.locator('#open').click();
    await page.waitForFunction(() => document.querySelector('#filename').textContent === 'unsupported.md');
    assert.equal(await page.locator('#source-editor').isVisible(), true);
    assert.match(await page.locator('#source-editor .cm-content').textContent(), /<section>残す内容<\/section>/);

    // Opening and saving through the UI must preserve original BOM and mixed EOL bytes.
    const untouched = path.resolve('test-results', '未編集.MD');
    const untouchedBytes = Buffer.from('\uFEFF# 元の見出し\r\n\r\n- 最初の項目\n');
    await fs.writeFile(untouched, untouchedBytes);
    await application.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] });
    }, untouched);
    await page.locator('#open').click();
    await page.waitForFunction(() => document.querySelector('#filename').textContent === '未編集.MD');
    await page.locator('#save').click();
    await page.locator('#open:enabled').waitFor();
    assert.deepEqual(await fs.readFile(untouched), untouchedBytes);

    // Resolve a local image relative to the document, without changing its Markdown path.
    const imageFile = path.resolve('test-results', '画像.png');
    await fs.writeFile(imageFile, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII=', 'base64'));
    const imageDocument = path.resolve('test-results', '画像付き.md');
    await fs.writeFile(imageDocument, '# 画像\n\n![画像](画像.png)\n');
    await application.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] });
    }, imageDocument);
    await page.locator('#open').click();
    await page.waitForFunction(() => document.querySelector('#filename').textContent === '画像付き.md');
    await page.waitForFunction(() => [...document.querySelectorAll('#rich-editor img')].some((img) => img.complete && img.naturalWidth > 0));
    assert.deepEqual(errors, []);
    console.log('PASS: startup, hover labels, save, mode switch, Japanese edit, undo/redo, external conflict, cancel/discard, txt, HTML fallback, BOM/mixed EOL, relative image');
  } finally {
    await application.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
