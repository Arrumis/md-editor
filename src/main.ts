import { EditorTab, unwrap } from './editor-tab';
import { initializeGuide, toggleGuide } from './guide';
import { initializeTooltips } from './tooltip';
import { installKeyLog } from './key-log';
import { inputPreferences } from './japanese-markdown';
import { currentSettings, initializeSettings, openSettings } from './settings';
import { initializeSearch, openSearch, refreshSearch, navigateSearch, stopSearch } from './search';
import { initializeReplacement, openReplacement, refreshReplacement, stopReplacement } from './replace';
import { Vim } from '@replit/codemirror-vim';
import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/classic.css';
import './style.css';

installKeyLog();

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const tabs: EditorTab[] = [];
let active: EditorTab;
let busy = true;
let autoSaveError = '';
const focusEditorActions = new Set(['activate', 'close-tab', 'vim-quit', 'vim-discard', 'vim-write-quit', 'next-tab', 'previous-tab', 'open', 'new-markdown', 'new-text', 'rich', 'source', 'vim-toggle', 'wrap-window', 'wrap-columns', 'wrap-none']);

function renderTabs() {
  const container = element('tabs');
  for (const tab of tabs) {
    let wrapper = container.querySelector<HTMLElement>(`[data-id="${tab.info.id}"]`);
    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.className = 'tab';
      wrapper.dataset.id = tab.info.id;
      const select = document.createElement('button');
      select.className = 'tab-select';
      select.id = `tab-${tab.info.id}`;
      select.setAttribute('role', 'tab');
      select.setAttribute('aria-controls', tab.panel.id);
      const dot = document.createElement('span');
      dot.className = 'dot';
      const name = document.createElement('span');
      name.className = 'tab-name';
      select.append(dot, name);
      select.addEventListener('click', () => void command('activate', tab));
      const close = document.createElement('button');
      close.className = 'tab-close';
      close.dataset.tooltip = 'タブを閉じる（Ctrl+W）';
      close.textContent = '×';
      close.addEventListener('click', () => void command('close-tab', tab));
      wrapper.append(select, close);
      container.insertBefore(wrapper, element('new-tab'));
    }
    wrapper.classList.toggle('active', tab === active);
    wrapper.querySelector('.tab-name')!.textContent = tab.info.name;
    wrapper.querySelector('.dot')!.classList.toggle('unsaved', tab.dirty);
    const select = wrapper.querySelector<HTMLButtonElement>('.tab-select')!;
    select.title = tab.info.path || tab.info.name;
    select.setAttribute('aria-label', `${tab.info.name}${tab.dirty ? '（未保存）' : ''}`);
    select.setAttribute('aria-selected', String(tab === active));
    select.tabIndex = tab === active ? 0 : -1;
    select.disabled = busy;
    const close = wrapper.querySelector<HTMLButtonElement>('.tab-close')!;
    close.setAttribute('aria-label', `${tab.info.name}を閉じる`);
    close.disabled = busy;
  }
  for (const wrapper of container.querySelectorAll<HTMLElement>('.tab')) {
    if (!tabs.some((tab) => tab.info.id === wrapper.dataset.id)) wrapper.remove();
  }
  element<HTMLButtonElement>('new-tab').disabled = busy;
}

function updateStatus() {
  if (!active) return;
  const { info, mode } = active;
  const dirty = active.dirty;
  document.title = `${dirty ? '● ' : ''}${info.name} — MD Editor`;
  element('filename').textContent = info.name;
  const folder = info.path ? info.path.replace(/[\\/][^\\/]*$/, '') : '';
  element('file-location').textContent = folder;
  element('file-location').title = info.path || '';
  element('dirty-dot').classList.toggle('unsaved', dirty);
  element('state').textContent = dirty ? '未保存の変更あり' : info.path ? '保存済み' : '新しい文書';
  element('count').textContent = `${[...active.currentText()].length.toLocaleString()} 文字`;
  element('encoding').textContent = `UTF-8${info.bom ? ' BOM' : ''} · ${info.eol === '\r\n' ? 'CRLF' : 'LF'}`;
  element('mode-label').textContent = (info.kind === 'text' ? 'テキスト' : mode === 'rich' ? 'Markdown' : 'Markdown ソース') + (currentSettings.vimMode && mode === 'source' ? ' · Vim' : '');
  element('autosave-state').textContent = autoSaveError || `自動保存 ${currentSettings.autoSaveEnabled ? 'ON' : 'OFF'}`;
  element('autosave-state').classList.toggle('error-text', !!autoSaveError);
  element<HTMLButtonElement>('rich-mode').disabled = busy || info.kind === 'text';
  element<HTMLButtonElement>('japanese-input').disabled = busy || info.kind === 'text';
  element('japanese-input').setAttribute('aria-pressed', String(inputPreferences.fullWidthMarkdown));
  const inputLabel = `全角入力補助 ${inputPreferences.fullWidthMarkdown ? 'ON' : 'OFF'}`;
  element('japanese-input').setAttribute('aria-label', inputLabel);
  element('japanese-input').dataset.tooltip = `${inputLabel}（全角の＃や＊のままMarkdownを書ける）`;
  const vimLabel = `Vim風のキー操作 ${currentSettings.vimMode ? 'ON' : 'OFF'}`;
  element('vim-toggle').setAttribute('aria-pressed', String(currentSettings.vimMode));
  // Vimが働く画面（ソース表示・txt）では、ひと目でわかるようにコンソール風の配色にする
  document.body.dataset.vimConsole = String(currentSettings.vimMode && mode === 'source');
  element('vim-toggle').setAttribute('aria-label', vimLabel);
  element('vim-toggle').dataset.tooltip = `${vimLabel}（ソース表示・txt）`;
  for (const wrap of ['window', 'columns', 'none'] as const) element(`wrap-${wrap}`).setAttribute('aria-pressed', String(currentSettings.wrapMode === wrap));
  element('wrap-columns').dataset.tooltip = `指定文字数で折り返す（${currentSettings.wrapColumns}字・文字数は設定で変更）`;
  element('rich-mode').setAttribute('aria-pressed', String(mode === 'rich'));
  element('source-mode').setAttribute('aria-pressed', String(mode === 'source'));
  const sourceLabel = info.kind === 'text' ? 'テキスト表示' : 'ソース表示';
  const sourceTooltip = info.kind === 'text' ? 'テキスト表示' : 'ソース表示（Markdownの記号をそのまま編集）';
  element('source-mode').setAttribute('aria-label', sourceLabel);
  element('source-mode').dataset.tooltip = sourceTooltip;
  element('source-mode').querySelector('.mode-label')!.textContent = info.kind === 'text' ? 'テキスト' : 'ソース';
  const notice = element('notice');
  notice.textContent = active.notice;
  notice.hidden = !active.notice;
  notice.classList.toggle('error', active.noticeIsError);
  renderTabs();
}

function addTab(info: DocumentInfo) {
  const existing = tabs.find((tab) => tab.info.id === info.id);
  if (existing) return existing;
  const tab = new EditorTab(info, (changed) => {
    if (changed === active) updateStatus();
    else renderTabs();
    refreshSearch();
    refreshReplacement();
  });
  tabs.push(tab);
  element('editors').append(tab.panel);
  return tab;
}

async function activate(tab: EditorTab) {
  if (active !== tab) {
    if (active) {
      active.scrollTop = element('workspace').scrollTop;
      active.panel.hidden = true;
      active.richRoot.removeAttribute('id');
      active.sourceRoot.removeAttribute('id');
    }
    active = tab;
    active.panel.hidden = false;
    active.richRoot.id = 'rich-editor';
    active.sourceRoot.id = 'source-editor';
  }
  await active.initialize();
  active.setReadonly(busy);
  element('workspace').scrollTop = active.scrollTop;
  updateStatus();
  element('tabs').querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  refreshReplacement();
}

async function closeTab(tab: EditorTab, policy: 'confirm' | 'clean' | 'discard' = 'confirm') {
  await activate(tab);
  if (policy === 'clean' && tab.dirty) throw new Error('未保存の変更があります。:w で保存するか、:q! で破棄して閉じてください。');
  if (policy === 'confirm' && !await tab.canClose()) return;
  if (tabs.length === 1 && currentSettings.lastTabAction === 'exit') {
    unwrap(await window.desktop.close()); return;
  }
  const replacement = tabs.length === 1 ? addTab(unwrap(await window.desktop.newDocument('markdown'))) : undefined;
  unwrap(await window.desktop.closeDocument(tab.info.id));
  const index = tabs.indexOf(tab);
  tabs.splice(index, 1);
  await tab.destroy();
  refreshReplacement();
  await activate(replacement || tabs[Math.min(index, tabs.length - 1)]);
  refreshSearch();
}

async function closeWindow() {
  const previous = active;
  for (const tab of tabs) {
    if (!tab.dirty) continue;
    await activate(tab);
    if (!await tab.canClose()) return;
  }
  await activate(previous);
  unwrap(await window.desktop.close());
}

function setBusy(value: boolean, lockEditing = true) {
  busy = value;
  document.querySelectorAll<HTMLButtonElement>('.toolbar button').forEach((button) => button.disabled = value);
  active?.setReadonly(value && lockEditing);
  updateStatus();
}

async function command(action: string, target = active, dropped?: File[]) {
  if (busy) return;
  setBusy(true, action !== 'autosave');
  try {
    if (action === 'activate') { await activate(target); refreshSearch(); }
    else if (action === 'close-tab') await closeTab(target);
    else if (action === 'vim-quit' || action === 'vim-discard') await closeTab(target, action === 'vim-discard' ? 'discard' : 'clean');
    else if (action === 'vim-write-quit') {
      if (await target.save()) { autoSaveError = ''; await closeTab(target, 'clean'); }
    }
    else if (action === 'close') await closeWindow();
    else if (action === 'next-tab' || action === 'previous-tab') {
      const direction = action === 'next-tab' ? 1 : -1;
      await activate(tabs[(tabs.indexOf(active) + direction + tabs.length) % tabs.length]);
    } else if (action === 'external-open') {
      for (;;) {
        const result = await window.desktop.nextLaunch();
        if (!result.ok) { active.notify(result.error, true); continue; }
        const opened = result.value;
        if (!opened) break;
        for (const info of opened) await activate(addTab(info));
      }
    } else if (action === 'open') {
      const opened = unwrap(await (dropped ? window.desktop.drop(dropped) : window.desktop.open()));
      const selected = opened.map(addTab);
      if (selected.length) await activate(selected[selected.length - 1]);
    } else if (action === 'new-markdown' || action === 'new-text') {
      await activate(addTab(unwrap(await window.desktop.newDocument(action === 'new-text' ? 'text' : 'markdown'))));
    } else if (action === 'save' || action === 'save-as') { await active.save(action === 'save-as'); autoSaveError = ''; }
    else if (action === 'autosave') await target.save(false, true);
    else if (action === 'rich' || action === 'source') await active.switchMode(action);
    else if (action === 'undo' || action === 'redo') {
      const focused = document.activeElement;
      if ((focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) && !focused.closest('.editor-panel')) document.execCommand(action);
      else active.history(action);
    }
    else if (action === 'search' || action === 'folder-search') { stopReplacement(); element('replace-panel').hidden = true; openSearch(action === 'folder-search'); }
    else if (action === 'replace') { stopSearch(); openReplacement(); }
    else if (action === 'search-next' || action === 'search-previous') { stopReplacement(); element('replace-panel').hidden = true; navigateSearch(action === 'search-next' ? 1 : -1); }
    else if (action === 'guide') toggleGuide();
    else if (action === 'vim-toggle') await applySettings({ ...currentSettings, vimMode: !currentSettings.vimMode });
    else if (action === 'wrap-window' || action === 'wrap-columns' || action === 'wrap-none') await applySettings({ ...currentSettings, wrapMode: action.slice(5) as AppSettings['wrapMode'] });
    else if (action === 'japanese-input') await applySettings({ ...currentSettings, fullWidthMarkdown: !inputPreferences.fullWidthMarkdown });
    else if (action === 'settings') {
      currentSettings.allowMultiple = unwrap(await window.desktop.readSettings()).allowMultiple;
      openSettings();
    }
    else if (action === 'print' || action === 'pdf') await active.print(action === 'pdf' ? 'pdf' : 'printer');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    target?.notify(message, true);
    if (action === 'autosave') { target.autoSaveBlocked = true; autoSaveError = `${target.info.name} の自動保存に失敗`; }
  } finally {
    setBusy(false);
    if (focusEditorActions.has(action) || action === 'external-open') active?.focus();
  }
}

const buttons: Record<string, string> = {
  new: 'new-markdown', 'new-text': 'new-text', open: 'open', save: 'save', 'save-as': 'save-as',
  'new-tab': 'new-markdown',
  undo: 'undo', redo: 'redo', 'rich-mode': 'rich', 'source-mode': 'source',
  'japanese-input': 'japanese-input', 'vim-toggle': 'vim-toggle',
  'wrap-window': 'wrap-window', 'wrap-columns': 'wrap-columns', 'wrap-none': 'wrap-none',
  search: 'search', replace: 'replace', 'search-replace': 'replace', settings: 'settings',
};
for (const [id, action] of Object.entries(buttons)) element(id).addEventListener('click', () => void command(action));
element('tabs').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || busy) return;
  const target = event.target as HTMLElement;
  if (target.getAttribute('role') !== 'tab') return;
  event.preventDefault();
  const index = tabs.indexOf(active);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  void command('activate', tabs[next]).then(() => element('tabs').querySelector<HTMLElement>('[aria-selected=true]')?.focus());
});
// Capture before either editor can insert a file into the current document.
for (const type of ['dragenter', 'dragover', 'drop'] as const) {
  window.addEventListener(type, (event) => {
    const transfer = event.dataTransfer;
    if (!transfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const allowed = !busy && !active?.isComposing && !document.querySelector('dialog[open]');
    transfer.dropEffect = allowed ? 'copy' : 'none';
    if (allowed && type === 'drop') void command('open', active, Array.from(transfer.files));
  }, true);
}
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', (event) => event.preventDefault());

async function start() {
  initializeGuide();
  initializeTooltips();
  initializeSettings(applySettings, () => active?.focus());
  initializeReplacement({
    documents: () => tabs, active: () => active,
    activate: async (tab) => { if (busy) throw new Error('処理が終わるまでお待ちください。'); await command('activate', tab); },
    edit: async (task) => {
      if (busy) throw new Error('処理が終わるまでお待ちください。');
      setBusy(true);
      try { await task(); } finally { setBusy(false); }
    },
  });
  Vim.defineEx('write', 'w', () => { void command('save'); });
  Vim.defineEx('quit', 'q', (cm, params) => {
    const tab = tabs.find((tab) => tab.panel.contains(cm.cm6.dom));
    if (!tab) return;
    const argument = (params.argString || '').trim();
    if (params.line !== undefined || !['', '!'].includes(argument)) {
      tab.notify(':q または :q! を引数・行範囲なしで入力してください。', true); return;
    }
    void command(argument === '!' ? 'vim-discard' : 'vim-quit', tab);
  });
  Vim.defineEx('wq', 'wq', (cm, params) => {
    const tab = tabs.find((tab) => tab.panel.contains(cm.cm6.dom));
    if (!tab) return;
    if (params.line !== undefined || (params.argString || '').trim()) {
      tab.notify(':wq を引数・行範囲なしで入力してください。保存先は必要に応じて画面で指定します。', true); return;
    }
    void command('vim-write-quit', tab);
  });
  initializeSearch({
    documents: () => tabs, active: () => active,
    activate: async (tab) => { if (!busy) await command('activate', tab); },
    openFile: async (filePath) => {
      if (busy) throw new Error('処理が終わるまでお待ちください。');
      setBusy(true);
      try { const tab = addTab(unwrap(await window.desktop.openSearchFile(filePath))); await activate(tab); return tab; }
      finally { setBusy(false); }
    },
  });
  setBusy(true);
  try {
    Object.assign(currentSettings, unwrap(await window.desktop.readSettings()));
    inputPreferences.fullWidthMarkdown = currentSettings.fullWidthMarkdown;
    const opened = unwrap(await window.desktop.initial()).map(addTab);
    await activate(opened[0]);
    let pending = false;
    const receive = () => {
      if (busy || active?.isComposing || document.querySelector('dialog[open]')) {
        setTimeout(receive, 120);
        return;
      }
      pending = false;
      void command('external-open');
    };
    window.desktop.onCommand((action) => {
      if (action !== 'external-open') return void command(action);
      if (!pending) { pending = true; receive(); }
    });
    window.desktop.listenLaunches();
    document.body.dataset.ready = 'true';
    setInterval(() => void autoSave(), 1000);
  } catch (error) {
    element('notice').textContent = `起動できませんでした。${String(error)}`;
    element('notice').hidden = false;
  } finally {
    setBusy(false);
    active?.focus();
  }
}
window.addEventListener('unload', () => { stopSearch(); stopReplacement(); });

async function applySettings(value: AppSettings) {
  // Vimを有効にした時だけソース表示へ移る（折り返しの切り替えなどで整形表示を離れない）
  const vimTurnedOn = value.vimMode && !currentSettings.vimMode;
  // Vimを解除した時は整形表示へ戻る（txtや整形表示で保てない文書はソースのまま）
  const vimTurnedOff = !value.vimMode && currentSettings.vimMode;
  Object.assign(currentSettings, unwrap(await window.desktop.writeSettings(value)));
  inputPreferences.fullWidthMarkdown = currentSettings.fullWidthMarkdown;
  autoSaveError = '';
  for (const tab of tabs) { tab.applySettings(); tab.autoSaveBlocked = false; }
  if (vimTurnedOn) await active.switchMode('source');
  else if (vimTurnedOff) await active.switchMode('rich');
  updateStatus();
}

async function autoSave() {
  if (busy || active?.isComposing || (document.getElementById('settings-dialog') as HTMLDialogElement).open) return;
  for (const tab of tabs) {
    if (busy) break;
    if (tab.needsAutoSave(Date.now())) await command('autosave', tab);
  }
}
void start();
