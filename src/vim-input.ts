import { Prec, Transaction } from '@codemirror/state';
import { EditorView, ViewPlugin, showPanel } from '@codemirror/view';
import { getCM, vim } from '@replit/codemirror-vim';

type VimPlugin = { useNextTextInput?: boolean; compositionText?: string; handleKey(event: { key: string; preventDefault(): void; stopPropagation(): void }, view?: EditorView): boolean };
type VimState = { insertMode?: boolean; expectLiteralNext?: boolean };

// 全角の記号・英数字やかなを、Vimのコマンドとして読める半角へ戻す
const imeSymbols: Record<string, string> = { '　': ' ', '・': '/', 'ー': '-', '「': '[', '」': ']', '。': '.', '、': ',', '￥': '\\', '〜': '~' };
function halfWidth(text: string) {
  if (text.length !== 1) return undefined;
  const code = text.charCodeAt(0);
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0);
  return imeSymbols[text];
}

// 記号キーの位置は配列で違う。JIS配列かどうかはキーボード配列の情報から判断する
type Layout = 'jis' | 'us';
let layout: Layout | undefined;
const keyboard = (navigator as Navigator & { keyboard?: { getLayoutMap?(): Promise<Map<string, string>> } }).keyboard;
void keyboard?.getLayoutMap?.().then((map) => { layout = map.get('Quote') === ':' || map.has('IntlYen') ? 'jis' : map.get('Quote') === "'" ? 'us' : undefined; }).catch(() => {});
// [Shiftなし, Shiftあり]
const symbolKeys: Record<Layout, Record<string, [string, string]>> = {
  jis: {
    Digit1: ['1', '!'], Digit2: ['2', '"'], Digit3: ['3', '#'], Digit4: ['4', '$'], Digit5: ['5', '%'], Digit6: ['6', '&'], Digit7: ['7', "'"], Digit8: ['8', '('], Digit9: ['9', ')'], Digit0: ['0', ''],
    Minus: ['-', '='], Equal: ['^', '~'], IntlYen: ['\\', '|'], BracketLeft: ['@', '`'], BracketRight: ['[', '{'], Semicolon: [';', '+'], Quote: [':', '*'],
    Backslash: [']', '}'], Comma: [',', '<'], Period: ['.', '>'], Slash: ['/', '?'], IntlRo: ['\\', '_'],
  },
  us: {
    Digit1: ['1', '!'], Digit2: ['2', '@'], Digit3: ['3', '#'], Digit4: ['4', '$'], Digit5: ['5', '%'], Digit6: ['6', '^'], Digit7: ['7', '&'], Digit8: ['8', '*'], Digit9: ['9', '('], Digit0: ['0', ')'],
    Minus: ['-', '_'], Equal: ['=', '+'], BracketLeft: ['[', '{'], BracketRight: [']', '}'], Backslash: ['\\', '|'], Semicolon: [';', ':'], Quote: ["'", '"'],
    Backquote: ['`', '~'], Comma: [',', '<'], Period: ['.', '>'], Slash: ['/', '?'],
  },
};

// 日本語入力がオンのときのキーは key が "Process" になり、入力アプリによって
// 「い」「ｉ」「i」のどれが届くか、いつ届くかが変わる。キーの位置から文字を読み取り、
// 入力アプリに関係なく同じコマンドとして扱う。
function physicalKey(event: KeyboardEvent) {
  if (event.ctrlKey || event.altKey || event.metaKey) return undefined;
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1];
  if (letter) return event.shiftKey !== event.getModifierState('CapsLock') ? letter : letter.toLowerCase();
  const numpad = /^Numpad([0-9])$/.exec(event.code)?.[1];
  if (numpad) return numpad;
  const digit = /^Digit([0-9])$/.exec(event.code)?.[1];
  if (digit && !event.shiftKey) return digit;
  return (layout && symbolKeys[layout][event.code]?.[event.shiftKey ? 1 : 0]) || undefined;
}

function imeKeyEvent(event: KeyboardEvent) {
  return event.key === 'Process' || event.key === 'Unidentified' || event.keyCode === 229 || event.isComposing;
}

// コマンド入力欄へフォーカスを移すキー。変換を取り消してから開かないと、変換中の文字が欄へ持ち込まれる
const promptKeys = new Set([':', '/', '?']);
const promptEcho: Record<string, string[]> = { ':': [':', '：'], '/': ['/', '／', '・'], '?': ['?', '？'] };

// 編集領域を付け直して、ノーマルモードで始まった変換を取り消す（codemirror-vimと同じ方法）
// コマンド入力欄などへフォーカスが移ったときは、付け直すと欄が閉じてしまうので触らない
function endComposition(view: EditorView) {
  if (!view.hasFocus) return;
  const parent = view.scrollDOM.parentElement;
  if (!parent) return;
  const sibling = view.scrollDOM.nextSibling;
  view.scrollDOM.remove();
  parent.insertBefore(view.scrollDOM, sibling);
  view.focus();
  view.contentDOM.dispatchEvent(new CustomEvent('compositionend'));
}

function imeNormalMode() {
  // 物理キーで処理した後、入力アプリから遅れて届く変換文字を捨てる（次のキーを押すまで）
  let swallowing = false;
  // コマンド入力欄を開くキーは、変換を取り消してから送るまで保留する
  let pending: { key: string; code: string } | undefined;
  // f・t・r などの直後に始まった変換。確定した文字を対象の文字として渡し、本文からは消す
  let literal: { from: number } | undefined;
  const waitingLiteral = (view: EditorView) => {
    const state = getCM(view)?.state.vim as VimState | undefined;
    return !!state && !state.insertMode && !!state.expectLiteralNext;
  };
  const finishLiteral = (view: EditorView, committed?: string) => {
    if (!literal) return;
    const { from } = literal; literal = undefined;
    const to = Math.max(from, view.state.selection.main.head);
    const text = committed ?? view.state.sliceDoc(from, to);
    if (to > from) view.dispatch({ changes: { from, to }, annotations: Transaction.addToHistory.of(false) });
    const plugin = getCM(view)?.state.vimPlugin as VimPlugin | undefined;
    if (plugin) plugin.compositionText = '';
    const character = text ? [...text][0] : '';
    if (character && waitingLiteral(view)) send(view, halfWidth(character) ?? character);
  };
  const normalMode = (view: EditorView) => {
    const cm = getCM(view);
    const state = cm?.state.vim as VimState | undefined;
    return cm && state && !state.insertMode && !state.expectLiteralNext ? cm : undefined;
  };
  const send = (view: EditorView, key: string) => {
    const cm = getCM(view)!;
    const plugin = cm.state.vimPlugin as VimPlugin;
    plugin.useNextTextInput = false;
    plugin.handleKey({ key, preventDefault() {}, stopPropagation() {} }, view);
    if (!promptKeys.has(key)) return;
    // 取り消し後も入力アプリが変換中の文字を欄へ確定してきたら、先頭の1文字を取り除く
    const input = (cm.state.dialog as HTMLElement | undefined)?.querySelector('input');
    if (!input) return;
    const opened = Date.now();
    const clean = () => {
      if (Date.now() - opened > 1500) { input.removeEventListener('input', clean); return; }
      const echo = promptEcho[key].find((text) => input.value.startsWith(text));
      if (!echo) return;
      input.value = input.value.slice(echo.length);
      input.removeEventListener('input', clean);
    };
    input.addEventListener('input', clean);
  };
  // 変換を取り消してから保留中のキーを送る
  const flush = (view: EditorView) => {
    if (!pending) return;
    const { key } = pending; pending = undefined;
    if (view.composing) endComposition(view);
    swallowing = true;
    send(view, key);
  };
  // 入力アプリ（Meltypeなど）は複数のキーにまたがって変換を続けることがあり、その間CodeMirrorは
  // キー操作を無視する。ノーマルモードのキーは、CodeMirrorより先に編集領域で直接受け取る。
  const keydown = (event: KeyboardEvent, view: EditorView) => {
    flush(view);
    swallowing = false;
    if (!imeKeyEvent(event)) return;
    const key = physicalKey(event);
    if (!key || !normalMode(view)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    swallowing = true;
    if (promptKeys.has(key)) { pending = { key, code: event.code }; return; }
    send(view, key);
    if (view.composing) endComposition(view);
  };
  // 文字が届かないまま指を離したときも、ここで保留中のキーを送る
  const keyup = (event: KeyboardEvent, view: EditorView) => { if (pending && event.code === pending.code) flush(view); };
  const directKeys = ViewPlugin.define((view) => {
    const onKeyDown = (event: KeyboardEvent) => keydown(event, view);
    const onKeyUp = (event: KeyboardEvent) => keyup(event, view);
    view.contentDOM.addEventListener('keydown', onKeyDown, true);
    view.contentDOM.addEventListener('keyup', onKeyUp, true);
    return { destroy() { view.contentDOM.removeEventListener('keydown', onKeyDown, true); view.contentDOM.removeEventListener('keyup', onKeyUp, true); } };
  });
  return Prec.highest([
    directKeys,
    EditorView.domEventHandlers({
      compositionstart(_event, view) {
        if (!swallowing && waitingLiteral(view)) literal = { from: view.state.selection.main.from };
        return false;
      },
      compositionend(_event, view) {
        if (literal) setTimeout(() => finishLiteral(view), 30);
        return false;
      },
    }),
    EditorView.inputHandler.of((view, _from, _to, text) => {
      if (pending) { flush(view); return true; }
      if (literal) {
        if (view.composing) return false;
        // 変換の確定：途中の文字を消して、確定した文字を渡す
        finishLiteral(view, text);
        return true;
      }
      if (swallowing) {
        if (view.composing) endComposition(view);
        return true;
      }
      if (!normalMode(view)) return false;
      // ノーマルモードでは変換中の文字を本文に入れない。配列が分からないときの記号は、
      // 届いた全角文字を半角に戻してコマンドにする
      const key = halfWidth(text);
      const plugin = getCM(view)?.state.vimPlugin as VimPlugin | undefined;
      if (key && plugin?.useNextTextInput) {
        if (view.composing) endComposition(view);
        swallowing = true;
        send(view, key);
        return true;
      }
      // 入力アプリから直接届いた1文字はVim拡張がコマンドとして読む
      if (!view.composing && text.length === 1 && plugin?.useNextTextInput) return false;
      if (view.composing) endComposition(view);
      return true;
    }),
  ]);
}

// 「：ｗｑ」のように全角で打ったコマンドは、日本語を含まなければ半角に直してから実行する
function normalizeCommandLine(dialog: HTMLElement) {
  const input = dialog.querySelector('input');
  if (!input || dialog.dataset.imeNormalize) return;
  dialog.dataset.imeNormalize = 'true';
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || input.previousSibling?.textContent !== ':') return;
    if (!/^[ -~！-～　]*$/.test(input.value)) return;
    input.value = input.value.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, ' ');
  }, true);
}

// Let the Vim extension own the command input and its key handling. The mode
// label has a separate panel so opening ':' never replaces the mode indicator.
export function vimInput() {
  return [imeNormalMode(), vim(), showPanel.of((view) => {
    const dom = document.createElement('div'); dom.className = 'vim-mode-panel';
    const label = document.createElement('div'); label.className = 'vim-mode-label';
    label.setAttribute('aria-label', 'Vimの入力モード');
    const placeholder = document.createElement('div'); placeholder.className = 'vim-command-placeholder';
    placeholder.setAttribute('aria-hidden', 'true');
    dom.append(label, placeholder);
    const cm = getCM(view)!;
    const update = () => {
      const state = cm.state.vim;
      const mode = state?.insertMode ? 'INSERT' : state?.visualMode ? (state.visualLine ? 'VISUAL LINE' : state.visualBlock ? 'VISUAL BLOCK' : 'VISUAL') : 'NORMAL';
      label.textContent = `--${mode}--`;
      cm.state.dialog?.querySelector('input')?.setAttribute('aria-label', 'Vimコマンド');
      if (cm.state.dialog) normalizeCommandLine(cm.state.dialog);
    };
    cm.on('vim-mode-change', update); cm.on('dialog', update); update();
    return { dom, top: false, update, destroy() { cm.off('vim-mode-change', update); cm.off('dialog', update); } };
  })];
}
