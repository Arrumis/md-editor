const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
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
    const showRich = async () => {
      await page.locator('#rich-mode').click();
      await idle();
      assert.equal(await page.locator('#rich-editor').isVisible(), true, await page.locator('#notice').textContent());
    };
    const showSource = async () => { await page.locator('#source-mode').click(); await idle(); };

    await newMarkdown();
    await page.locator('#rich-editor .ProseMirror').click();
    await page.keyboard.insertText('空行の前');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('空行の後');
    await showSource();
    const withEmptyLine = await page.locator('#source-editor .cm-content').innerText();
    assert.match(withEmptyLine, /<br\s*\/?>/);
    await showRich();
    assert.equal(await page.locator('#rich-editor .ProseMirror > p').count(), 3);
    await showSource();
    await page.locator('#source-editor .cm-content').fill(withEmptyLine + '\nソースで追記\n');
    await showRich();
    assert.match(await page.locator('#rich-editor').textContent(), /ソースで追記/);
    assert.equal(await page.locator('#rich-editor .ProseMirror > p').filter({ hasText: /^$/ }).count(), 1);
    console.log('PASS: repeated empty paragraphs, source round-trip and source editing');

    await newMarkdown();
    await showSource();
    await page.locator('#source-editor .cm-content').fill('```html\n<div>HTMLの例</div>\n```\n\n`<span>`という記法\n');
    await showRich();
    assert.match(await page.locator('#rich-editor').textContent(), /<div>HTMLの例<\/div>/);
    await showSource();
    await showRich();
    console.log('PASS: HTML examples inside fenced and inline code');

    // Markdown source hard breaks must remain one paragraph with a visible break.
    await newMarkdown();
    await showSource();
    await page.locator('#source-editor .cm-content').fill('1行目  \n2行目\n');
    await showRich();
    assert.equal(await page.locator('#rich-editor .ProseMirror > p').count(), 1);
    assert.equal(await page.locator('#rich-editor br[data-type=hardbreak]').count(), 1);
    await showSource();
    await showRich();
    assert.equal(await page.locator('#rich-editor br[data-type=hardbreak]').count(), 1);
    console.log('PASS: two-space hard break in source and mode round-trip');

    // Typing two spaces and Enter in the rich editor creates the same hard break.
    await newMarkdown();
    await page.locator('#rich-editor .ProseMirror').click();
    await page.keyboard.insertText('整形の1行目  ');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('整形の2行目');
    assert.equal(await page.locator('#rich-editor .ProseMirror > p').count(), 1);
    assert.equal(await page.locator('#rich-editor br[data-type=hardbreak]').count(), 1);
    await showSource();
    await showRich();
    assert.equal(await page.locator('#rich-editor br[data-type=hardbreak]').count(), 1);
    console.log('PASS: two spaces and Enter in rich editing');

    await newMarkdown();
    await page.locator('#rich-editor .ProseMirror').click();
    await page.keyboard.insertText('通常の段落 ');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('次の段落');
    assert.equal(await page.locator('#rich-editor .ProseMirror > p').count(), 2);

    await newMarkdown();
    await page.locator('#rich-editor .ProseMirror').click();
    await page.keyboard.insertText('Shiftで1行目');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('Shiftで2行目');
    assert.equal(await page.locator('#rich-editor br[data-type=hardbreak]').count(), 1);
    await showSource();
    await showRich();
    assert.equal(await page.locator('#rich-editor br[data-type=hardbreak]').count(), 1);

    // Actual HTML continues to use source editing and keeps every character.
    await showSource();
    const unsafe = '<section>残す内容</section>\n';
    await page.locator('#source-editor .cm-content').fill(unsafe);
    await page.locator('#rich-mode').click();
    await idle();
    assert.equal(await page.locator('#source-editor').isVisible(), true);
    assert.match(await page.locator('#source-editor').textContent(), /<section>残す内容<\/section>/);
    assert.deepEqual(errors, []);
    console.log('PASS: Shift+Enter and unsupported HTML protection');
  } finally {
    await application.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
