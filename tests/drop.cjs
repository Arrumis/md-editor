const { _electron: electron } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  await fs.mkdir('test-results', { recursive: true });
  const directory = await fs.mkdtemp(path.resolve('test-results', 'drop-'));
  const first = path.join(directory, '日本語 メモ.MD');
  const second = path.join(directory, '作業.txt');
  const third = path.join(directory, '確認.markdown');
  const other = path.join(directory, '対象外.png');
  await fs.writeFile(first, '# 見出し');
  await fs.writeFile(second, '保存済み');
  await fs.writeFile(third, '# 動作確認');
  await fs.writeFile(other, 'test');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({
    ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }), env,
  });
  try {
    const page = await application.firstWindow();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    const session = await page.context().newCDPSession(page);
    async function drop(files) {
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await session.send('Input.dispatchDragEvent', {
          type, x: 350, y: 160, data: { items: [], files, dragOperationsMask: 1 },
        });
      }
      await page.locator('#open:enabled').waitFor();
    }
    await drop([first]);
    await page.locator('#rich-editor h1').filter({ hasText: '見出し' }).waitFor();
    await drop([third, second]);
    const source = page.locator('#source-editor .cm-content');
    await source.fill('編集中');
    await drop([first]);
    await page.locator('#rich-editor h1').filter({ hasText: '見出し' }).waitFor();
    await drop([second]);
    assert.equal(await source.textContent(), '編集中');
    await drop([other]);
    assert.match(await page.locator('#notice').textContent(), /ドロップ/);
    assert.equal(await source.textContent(), '編集中');
    assert.equal(await page.getByRole('tab').count(), 4);
    assert.equal(await fs.readFile(second, 'utf8'), '保存済み');
    assert.deepEqual(errors, []);
    console.log('PASS: file drop, multi-select, existing unsaved tab, invalid extension');
  } finally {
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); }).catch(() => {});
    await application.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
