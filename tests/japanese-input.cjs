const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

(async () => {
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({
    ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }),
    env: environment, timeout: 30000,
  });
  try {
    const page = await application.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    const idle = () => page.locator('#open:enabled').waitFor();
    const newMarkdown = async () => { await page.locator('#new').click(); await idle(); };
    await newMarkdown();
    await page.locator('#rich-editor .ProseMirror').click();
    await page.keyboard.insertText('＃　日本語の見出し');
    await page.locator('#rich-editor h1').waitFor();
    assert.equal(await page.locator('#rich-editor h1').textContent(), '日本語の見出し');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('＊＊強調する文章＊＊');
    await page.locator('#rich-editor strong').waitFor();
    assert.equal(await page.locator('#rich-editor strong').textContent(), '強調する文章');
    await page.keyboard.insertText('と＊＊二つ目の強調＊＊');
    assert.equal(await page.locator('#rich-editor strong').count(), 2);
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('全角スペースで改行　　');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('同じ段落の次の行');
    assert.equal(await page.locator('#rich-editor br[data-type=hardbreak]').count(), 1);
    console.log('PASS: full-width heading, bold text and paragraph break in rich editing');

    await newMarkdown();
    await page.locator('#source-mode').click();
    await page.locator('#source-editor .cm-content').fill('＃　ソースの見出し\n\n－　［　］　日本語の作業\n\n一行目　　\n二行目\n');
    await page.waitForFunction(() => document.querySelector('#source-editor').textContent.includes('# ソースの見出し'));
    await page.locator('#rich-mode').click();
    await idle();
    assert.equal(await page.locator('#rich-editor').isVisible(), true);
    assert.equal(await page.locator('#rich-editor h1').textContent(), 'ソースの見出し');
    assert.equal(await page.locator('#rich-editor li').count(), 1);
    assert.equal(await page.locator('#rich-editor br[data-type=hardbreak]').count(), 1);
    const target = path.resolve('test-results', '全角入力の保存.md');
    await application.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, target);
    await page.locator('#save').click(); await idle();
    const saved = await fs.readFile(target, 'utf8');
    assert.match(saved, /# ソースの見出し/);
    assert.match(saved, /- \[ \] 日本語の作業/);
    assert.doesNotMatch(saved, /＃|［|］/);
    console.log('PASS: source conversion and saving as standard Markdown');

    // Real browser composition events keep the preedit text intact until commit.
    await newMarkdown();
    await page.locator('#source-mode').click();
    await page.locator('#source-editor .cm-content').click();
    const cdp = await page.context().newCDPSession(page);
    const composition = '＃　変換中の日本語';
    await cdp.send('Input.imeSetComposition', { text: composition, selectionStart: composition.length, selectionEnd: composition.length });
    assert.match(await page.locator('#source-editor').textContent(), /＃　変換中/);
    await cdp.send('Input.insertText', { text: composition });
    await page.waitForFunction(() => document.querySelector('#source-editor').textContent.includes('# 変換中の日本語'));

    await newMarkdown();
    await page.locator('#rich-editor .ProseMirror').click();
    await cdp.send('Input.imeSetComposition', { text: composition, selectionStart: composition.length, selectionEnd: composition.length });
    assert.match(await page.locator('#rich-editor').textContent(), /＃　変換中/);
    await cdp.send('Input.insertText', { text: composition });
    await page.locator('#rich-editor h1').waitFor();
    assert.equal(await page.locator('#rich-editor h1').textContent(), '変換中の日本語');
    console.log('PASS: composing text is preserved and converted only after IME commit');

    await newMarkdown();
    await page.locator('#source-mode').click();
    await page.locator('#source-editor .cm-content').fill('　－　本文');
    await page.waitForFunction(() => document.querySelector('#source-editor').textContent.includes('  - 本文'));
    await page.keyboard.insertText('追記');
    assert.match(await page.locator('#source-editor').textContent(), /本文追記/);

    await newMarkdown();
    await page.locator('#source-mode').click();
    await page.locator('#source-editor .cm-content').fill('＃　Undoの確認');
    await page.waitForFunction(() => document.querySelector('#source-editor').textContent.includes('# Undoの確認'));
    await page.locator('#undo').click();
    await idle();
    assert.match(await page.locator('#source-editor').textContent(), /＃　Undoの確認/);
    await page.locator('#undo').click();
    await idle();
    assert.equal(await page.locator('#source-editor .cm-content').textContent(), '');
    await page.locator('#redo').click();
    await idle();
    await page.locator('#redo').click();
    await idle();
    assert.match(await page.locator('#source-editor').textContent(), /# Undoの確認/);

    await page.locator('#japanese-input').click();
    await newMarkdown();
    await page.locator('#source-mode').click();
    await page.locator('#source-editor .cm-content').fill('＃　補助をオフにした文章\n');
    assert.match(await page.locator('#source-editor').textContent(), /＃　補助をオフ/);
    await page.locator('#japanese-input').click();

    const originalFile = path.resolve('test-results', '元の全角記法.md');
    const originalBytes = Buffer.from('\uFEFF＃　元からある全角の文章\r\n');
    await fs.writeFile(originalFile, originalBytes);
    await application.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, originalFile);
    await page.locator('#open').click(); await idle();
    await page.locator('#save').click(); await idle();
    assert.deepEqual(await fs.readFile(originalFile), originalBytes);

    await newMarkdown();
    await page.locator('#rich-editor .ProseMirror').click();
    await page.keyboard.insertText('￥＊文字としての記号￥＊、価格￥１０００、C:￥資料￥＃文書');
    assert.match(await page.locator('#rich-editor').textContent(), /\*文字としての記号\*、価格￥１０００、C:￥資料￥＃文書/);
    assert.equal(await page.locator('#rich-editor em').count(), 0);

    await page.locator('#new-text').click(); await idle();
    await page.locator('#source-editor .cm-content').fill('＃　通常のテキスト\n＊＊全角のまま＊＊');
    assert.match(await page.locator('#source-editor').textContent(), /＃　通常のテキスト/);
    assert.equal(await page.locator('#japanese-input').isDisabled(), true);
    assert.deepEqual(errors, []);
    console.log('PASS: disabling assistance and ordinary txt preservation');
  } finally {
    await application.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
