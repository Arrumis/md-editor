import { EditorView } from '@codemirror/view';

// 不具合調査用のキー入力の記録。Ctrl+Alt+Shift+K で開始・終了し、記録はコピーして渡してもらう。
// 入力アプリ（IME）ごとのキーや変換の届き方と、そのときのVimの状態を残す。
let lines: string[] | undefined;
let panel: HTMLElement | undefined;
let started = 0;

function editorOf(target: EventTarget | null) {
  const element = target instanceof Element ? target.closest('.cm-editor') : null;
  return element instanceof HTMLElement ? EditorView.findFromDOM(element) : null;
}

function describeState(target: EventTarget | null) {
  const view = editorOf(target) ?? editorOf(document.activeElement);
  if (!view) return 'editor=none';
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  const mode = view.dom.querySelector('.vim-mode-label')?.textContent ?? '';
  const inputState = (view as unknown as { inputState?: { composing?: number } }).inputState;
  return `mode=${mode} line=${line.number} col=${head - line.from} length=${view.state.doc.length} composing=${view.composing}/${inputState?.composing}`;
}

function write(text: string) {
  if (!lines) return;
  lines.push(`${String(Math.round(performance.now() - started)).padStart(7)}ms ${text}`);
  if (lines.length > 2000) lines.shift();
  const count = panel?.querySelector('.key-log-count');
  if (count) count.textContent = `${lines.length}件`;
}

function where(target: EventTarget | null) {
  if (!(target instanceof Element)) return '';
  return target.closest('.cm-vim-panel') ? ' [command]' : target.closest('.cm-content') ? '' : ` [${target.tagName.toLowerCase()}]`;
}

function record(event: Event) {
  if (!lines) return;
  if (event instanceof KeyboardEvent) {
    write(`${event.type.padEnd(17)} key=${JSON.stringify(event.key)} code=${event.code} keyCode=${event.keyCode} shift=${event.shiftKey} composing=${event.isComposing}${where(event.target)}`);
    if (event.type === 'keydown') setTimeout(() => write(`  after keydown    ${describeState(event.target)}`), 0);
  } else if (event instanceof CompositionEvent) {
    write(`${event.type.padEnd(17)} data=${JSON.stringify(event.data)}${where(event.target)}`);
  } else if (event instanceof InputEvent) {
    write(`${event.type.padEnd(17)} inputType=${event.inputType} data=${JSON.stringify(event.data)} composing=${event.isComposing}${where(event.target)}`);
    if (event.type === 'input') setTimeout(() => write(`  after input      ${describeState(event.target)}`), 0);
  }
}

function start() {
  lines = []; started = performance.now();
  write(`start ${navigator.userAgent} ${describeState(document.activeElement)}`);
  panel = document.createElement('div');
  panel.className = 'key-log-panel';
  panel.setAttribute('role', 'status');
  panel.innerHTML = 'キー入力を記録中 <span class="key-log-count">1件</span><button type="button">コピーして終了</button>';
  panel.querySelector('button')!.addEventListener('click', () => void stop());
  panel.addEventListener('mousedown', (event) => event.preventDefault());
  document.body.append(panel);
}

async function stop() {
  if (!lines) return;
  const text = lines.join('\n');
  lines = undefined;
  try { await window.desktop.copyText(text); } catch { /* コピーできないときも記録は終える */ }
  panel?.remove(); panel = undefined;
}

export function installKeyLog() {
  for (const type of ['keydown', 'keyup', 'compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input']) {
    window.addEventListener(type, record, true);
  }
  window.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey && event.altKey && event.shiftKey && event.code === 'KeyK')) return;
    event.preventDefault(); event.stopPropagation();
    if (lines) void stop(); else start();
  }, true);
}
