// Run against a dedicated portable copy with the default settings.
const { _electron: electron } = require('playwright');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

(async () => {
  assert.ok(process.argv[2], 'Specify an extracted test copy of MD Editor.exe');
  const executablePath = path.resolve(process.argv[2]);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  await fs.mkdir('test-results', { recursive: true });
  const dir = await fs.mkdtemp(path.resolve('test-results', 'multi-'));
  const files = ['最初の 文書.md', '二つ目.md', '別画面.markdown', '再確認.md'].map(name => path.join(dir, name));
  await Promise.all(files.map(file => fs.writeFile(file, '# ' + path.basename(file))));
  const apps = new Set();
  const selected = async (page, file, count) => {
    await page.getByRole('tab', { selected: true, name: path.basename(file), exact: true }).waitFor();
    await page.locator('#open:enabled').waitFor();
    assert.equal(await page.getByRole('tab').count(), count);
  };
  const launch = async file => {
    const app = await electron.launch({ executablePath, args: [file], env, timeout: 20000 });
    apps.add(app);
    app.on('close', () => apps.delete(app));
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    await selected(page, file, 1);
    return { app, page };
  };
  const external = async (page, file, count) => {
    const child = spawn(executablePath, [file], { env, stdio: 'ignore', windowsHide: true, timeout: 12000 });
    const [code] = await once(child, 'exit');
    assert.equal(code, 0, 'Secondary launch should hand off and exit');
    await selected(page, file, count);
  };
  const configure = async (page, expected, value) => {
    await page.click('#settings');
    const checkbox = page.locator('#setting-multiple');
    assert.equal(await checkbox.isChecked(), expected);
    await checkbox.setChecked(value);
    await page.click('#settings-save');
    await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
    await page.locator('#open:enabled').waitFor();
  };
  try {
    const first = await launch(files[0]);
    await external(first.page, files[1], 2);
    await external(first.page, files[0], 2);
    console.log('PASS: default handoff and reselect existing tab');
    await configure(first.page, false, true);
    const second = await launch(files[2]);
    assert.notEqual(first.app.process().pid, second.app.process().pid);
    await selected(first.page, files[0], 2);
    await second.page.click('#settings');
    assert.equal(await second.page.isChecked('#setting-multiple'), true);
    await second.page.click('#settings-cancel');
    await second.app.close();
    console.log('PASS: enabled setting persists and creates an independent window');
    await configure(first.page, true, false);
    await external(first.page, files[3], 3);
    console.log('PASS: turning off multiple instances restores tab handoff');
  } finally {
    for (const app of apps) await app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
