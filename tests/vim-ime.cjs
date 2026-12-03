const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

// 日本語入力がオンのまま（keyが"Process"）ノーマルモードのキーを押しても、
// 入力アプリが「い」「ｉ」「i」のどれを返しても同じコマンドとして扱われることを確かめる。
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
    const cdp = await page.context().newCDPSession(page);
    const content = () => page.locator('#source-editor .cm-content').innerText();
    const mode = () => page.locator('#source-editor .vim-mode-label').innerText();
    const settle = () => page.waitForTimeout(80);
    // 日本語入力のキー：keydownはProcess、文字は変換（composition）か確定（insertText）で届く
    const imeKey = async (code, { text, compose = true, shift = false } = {}) => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code, windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229, modifiers: shift ? 8 : 0 });
      if (text !== undefined) {
        if (compose) await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
        else await cdp.send('Input.insertText', { text });
      }
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Process', code, windowsVirtualKeyCode: 229, modifiers: shift ? 8 : 0 });
      await settle();
    };
    const commit = async (text) => { await imeKey('KeyN'); await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); await cdp.send('Input.insertText', { text }); await settle(); };

    await page.keyboard.type('ione'); await page.keyboard.press('Enter'); await page.keyboard.type('two'); await page.keyboard.press('Escape');
    await page.keyboard.type('gg0');
    assert.equal(await content(), 'one\ntwo');

    // MS-IMEのように「い」の変換が始まる場合
    await imeKey('KeyI', { text: 'い' });
    assert.equal(await mode(), '--INSERT--');
    await commit('日本');
    await page.keyboard.press('Escape');
    assert.equal(await content(), '日本one\ntwo');
    console.log('PASS: i with a kana composition enters insert mode without inserting the kana');

    // 入力アプリが半角の i をそのまま確定して送る場合
    await page.keyboard.type('0');
    await imeKey('KeyA', { text: 'a', compose: false });
    assert.equal(await mode(), '--INSERT--');
    await page.keyboard.type('!'); await page.keyboard.press('Escape');
    assert.equal(await content(), '日!本one\ntwo');
    // 文字がまったく届かない場合
    await imeKey('KeyI');
    assert.equal(await mode(), '--INSERT--');
    await page.keyboard.press('Escape');
    console.log('PASS: i/a work whether the input app sends ASCII immediately or nothing at all');

    // 全角英字の変換と移動コマンド、大文字（Shift）
    await imeKey('KeyJ', { text: 'ｊ' });
    await imeKey('KeyX', { text: 'ｘ' });
    assert.equal(await content(), '日!本one\nwo');
    assert.equal(await mode(), '--NORMAL--');
    await imeKey('KeyA', { text: 'Ａ', shift: true });
    assert.equal(await mode(), '--INSERT--');
    await page.keyboard.type('?'); await page.keyboard.press('Escape');
    assert.equal(await content(), '日!本one\nwo?');
    console.log('PASS: j/x/A work with full-width compositions and leave the text intact');

    // コロン：変換中のまま・半角で即確定・何も届かない、のどれでも空のコマンド欄が開く
    const jis = await page.evaluate(async () => (await navigator.keyboard.getLayoutMap()).get('Quote') === ':');
    const colon = jis ? { code: 'Quote', shift: false } : { code: 'Semicolon', shift: true };
    const commandInput = page.locator('#source-editor .cm-vim-panel input');
    for (const [label, options] of [['composing', { text: '：' }], ['direct', { text: ':', compose: false }], ['silent', {}]]) {
      await imeKey(colon.code, { ...options, shift: colon.shift });
      await commandInput.waitFor();
      assert.equal(await commandInput.inputValue(), '', `${label}: command line starts empty`);
      assert.equal(await page.evaluate(() => document.activeElement?.closest('.cm-vim-panel') != null), true, `${label}: focus is in the command line`);
      await page.keyboard.type('1'); await page.keyboard.press('Enter'); await settle();
      assert.equal(await content(), '日!本one\nwo?', `${label}: no text was inserted`);
      assert.equal(await mode(), '--NORMAL--');
    }
    // 開いた欄に入力アプリが変換中の文字を遅れて確定しても取り除く
    await imeKey(colon.code, { shift: colon.shift });
    await commandInput.waitFor();
    await commandInput.evaluate((input) => { input.value = '：'; input.dispatchEvent(new Event('input')); });
    assert.equal(await commandInput.inputValue(), '');
    await page.keyboard.type('2'); await page.keyboard.press('Enter'); await settle();
    await page.keyboard.type('0x');
    assert.equal(await content(), '日!本one\no?');
    console.log('PASS: colon opens an empty command line whether the input app composes, commits or sends nothing');

    // f・r の直後の変換は、確定した文字を対象として使い、本文には残さない
    await page.keyboard.type('gg0'); await page.keyboard.type('f');
    await imeKey('KeyH', { text: 'ほ' });
    await cdp.send('Input.imeSetComposition', { text: '本', selectionStart: 1, selectionEnd: 1 });
    await cdp.send('Input.insertText', { text: '本' }); await page.waitForTimeout(150);
    assert.equal(await content(), '日!本one\no?');
    await page.keyboard.type('x');
    assert.equal(await content(), '日!one\no?');
    await page.keyboard.type('u'); await settle();
    assert.equal(await content(), '日!本one\no?', 'undo restores only the deleted character');
    await page.keyboard.type('x');
    await page.keyboard.type('r');
    await imeKey('KeyZ', { text: 'ｚ' });
    await cdp.send('Input.insertText', { text: 'ｚ' }); await page.waitForTimeout(150);
    assert.equal(await content(), '日!zne\no?');
    assert.equal(await mode(), '--NORMAL--');
    console.log('PASS: f and r take the committed IME character without leaving it in the text');

    // レジスタ指定（"a）とマーク（ma / 'a）も日本語入力のまま使える
    const quote = jis ? { code: 'Digit2', shift: true } : { code: 'Quote', shift: true };
    await page.keyboard.type('gg');
    await imeKey(quote.code, { text: '”', shift: quote.shift });
    await imeKey('KeyA', { text: 'あ' }); await imeKey('KeyY', { text: 'ｙ' }); await imeKey('KeyY', { text: 'ｙ' });
    await imeKey('KeyM', { text: 'ｍ' }); await imeKey('KeyB', { text: 'ｂ' });
    await page.keyboard.type('G');
    await imeKey(quote.code, { text: '”', shift: quote.shift });
    await imeKey('KeyA', { text: 'あ' }); await imeKey('KeyP', { text: 'ｐ' });
    assert.equal(await content(), '日!zne\no?\n日!zne');
    const apostrophe = jis ? { code: 'Digit7', shift: true } : { code: 'Quote', shift: false };
    await imeKey(apostrophe.code, { text: '’', shift: apostrophe.shift }); await imeKey('KeyB', { text: 'ｂ' });
    await imeKey('KeyX', { text: 'ｘ' });
    assert.equal(await content(), '!zne\no?\n日!zne');
    console.log('PASS: registers and marks work with the IME on');

    // 全角で打ったコマンドは半角に直して実行する
    await imeKey(colon.code, { text: '：', shift: colon.shift });
    await commandInput.waitFor();
    await page.keyboard.insertText('３'); await page.keyboard.press('Enter'); await settle();
    await page.keyboard.type('0x');
    assert.equal(await content(), '!zne\no?\n!zne');
    console.log('PASS: a full-width Ex command is run as half-width');

    // / で検索した後の n・N（Meltypeは n で「ん」の変換を始め、次のキーまで変換を続ける）
    const line = () => page.evaluate(() => { const v = document.querySelector('#source-editor .cm-activeLine'); return [...v.parentElement.children].indexOf(v); });
    await page.keyboard.type('ggdG'); await page.keyboard.type('i'); await page.keyboard.insertText('foo\nbar\nfoo\nbaz\nfoo'); await page.keyboard.press('Escape');
    await page.keyboard.type('gg0');
    await imeKey('Slash', { text: '・' });
    await commandInput.waitFor();
    await page.keyboard.insertText('foo'); await page.keyboard.press('Enter'); await settle();
    assert.equal(await line(), 2);
    await imeKey('KeyN', { text: 'ん' }); assert.equal(await line(), 4);
    await imeKey('KeyN', { text: 'Ｎ', shift: true }); assert.equal(await line(), 2);
    // 変換が開いたままの状態でも n が効く
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: '', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.imeSetComposition', { text: 'んn', selectionStart: 2, selectionEnd: 2 });
    await settle();
    await imeKey('KeyN', { text: 'んnn' });
    assert.equal(await line(), 4);
    assert.equal(await content(), 'foo\nbar\nfoo\nbaz\nfoo');
    assert.equal(await mode(), '--NORMAL--');
    console.log('PASS: n/N after / search work with the IME on, even while a conversion stays open');

    // 不具合調査用のキー入力記録（試験後にクリップボードを元へ戻す）
    const savedClipboard = await application.evaluate(({ clipboard }) => clipboard.readText());
    await page.keyboard.press('Control+Alt+Shift+KeyK');
    await page.locator('.key-log-panel').waitFor();
    await imeKey('KeyN', { text: 'ん' });
    await page.locator('.key-log-panel button').click();
    await page.locator('.key-log-panel').waitFor({ state: 'detached' });
    const log = await application.evaluate(({ clipboard }) => clipboard.readText());
    await application.evaluate(({ clipboard }, text) => clipboard.writeText(text), savedClipboard);
    assert.match(log, /keydown\s+key="Process" code=KeyN/);
    assert.match(log, /after keydown\s+mode=--NORMAL-- line=/);
    console.log('PASS: Ctrl+Alt+Shift+K records key events and copies them');
  } finally {
    if (originalSettings) {
      const page = await application.firstWindow(); await page.evaluate((settings) => window.desktop.writeSettings(settings), originalSettings);
    }
    await application.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
