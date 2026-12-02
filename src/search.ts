import type { EditorTab } from './editor-tab';
import { unwrap } from './editor-tab';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let documents: () => EditorTab[];
let active: () => EditorTab;
let activate: (tab: EditorTab) => Promise<void>;
let openFile: (filePath: string) => Promise<EditorTab>;
let worker: Worker | undefined;
let timeout: ReturnType<typeof setTimeout> | undefined;
let refresh: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
let results: SearchResult[] = [];
let snapshots = new Map<string, string>();
let selected = -1;
let searchingFolder = false;
let folderSelected = false;

function message(text: string) { element('search-count').textContent = text; }

async function select(index: number) {
  if (!results.length) return;
  selected = (index + results.length) % results.length;
  const result = results[selected];
  try {
    let tab;
    let text;
    if (result.filePath) {
      tab = await openFile(result.filePath);
      await tab.switchMode('source');
      text = tab.currentText();
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      const version = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      if (version !== result.version) throw new Error('ファイルの内容が変わりました。フォルダ内検索をやり直してください。');
    } else {
      tab = documents().find((tab) => tab.info.id === result.documentId);
      if (!tab) throw new Error('この文書は閉じられています。');
      text = snapshots.get(tab.info.id)!;
      await activate(tab);
    }
    tab.selectSearchResult(result.from, result.to, text);
    element('search-results').querySelectorAll('.search-result').forEach((row, index) => row.classList.toggle('selected', index === selected));
    message(`${selected + 1} / ${results.length}${results.length >= 2000 ? ' 件以上' : ' 件'}`);
  } catch (error) { message(error instanceof Error ? error.message : String(error)); }
}

function display(matches: SearchResult[]) {
  results = matches;
  selected = -1;
  const container = element('search-results');
  container.replaceChildren();
  for (const [index, match] of matches.entries()) {
    const row = document.createElement('button');
    row.className = 'search-result';
    row.title = match.filePath || match.name;
    row.textContent = `${match.name} (${match.line}, ${match.column})  ${match.preview}`;
    row.addEventListener('click', () => void select(index));
    container.append(row);
  }
  message(matches.length >= 2000 ? '2000件以上。表示を2000件に制限しています。' : `${matches.length} 件`);
}

export function stopSearch() {
  generation++;
  worker?.terminate();
  worker = undefined;
  clearTimeout(timeout);
  clearTimeout(refresh);
  if (searchingFolder) void window.desktop.cancelSearch();
  searchingFolder = false;
}

async function runSearch() {
  stopSearch();
  display([]);
  const query = element<HTMLInputElement>('search-query').value;
  if (!query) { display([]); return; }
  const options = {
    regex: element<HTMLInputElement>('search-regex').checked,
    caseSensitive: element<HTMLInputElement>('search-case').checked,
    wholeWord: element<HTMLInputElement>('search-word').checked,
  };
  const scope = element<HTMLSelectElement>('search-scope').value;
  const token = generation;
  if (scope === 'folder') {
    if (!folderSelected) { message('フォルダを選択してください。'); return; }
    searchingFolder = true;
    message('フォルダを検索中…');
    try {
      const result = unwrap(await window.desktop.searchFolder({ query, options, pattern: element<HTMLInputElement>('search-pattern').value, recursive: element<HTMLInputElement>('search-recursive').checked }));
      if (token !== generation) return;
      display(result.results);
      message(result.canceled ? '検索を停止しました。' : `${result.results.length} 件 / ${result.files} ファイル${result.skipped ? `（${result.skipped} 件を読み飛ばしました）` : ''}${result.truncated ? '・上限に達しました' : ''}`);
    } catch (error) { if (token === generation) message(error instanceof Error ? error.message : String(error)); }
    finally { if (token === generation) searchingFolder = false; }
    return;
  }
  const selectedDocuments = scope === 'all' ? documents() : [active()];
  for (const tab of selectedDocuments) await tab.initialize();
  if (token !== generation) return;
  const source = selectedDocuments.map((tab) => tab.searchSnapshot());
  snapshots = new Map(source.map((document) => [document.id, document.text]));
  message('検索中…');
  worker = new Worker(new URL('./search-worker.ts', import.meta.url), { type: 'module' });
  timeout = setTimeout(() => { stopSearch(); message('正規表現の処理に時間がかかっています。検索条件を変更してください。'); }, 2500);
  worker.onmessage = (event) => {
    if (token !== generation) return;
    worker?.terminate();
    worker = undefined;
    clearTimeout(timeout);
    if (event.data.error) message(event.data.error);
    else display(event.data.results);
  };
  worker.onerror = () => { stopSearch(); message('検索処理を実行できませんでした。'); };
  worker.postMessage({ query, options, documents: source });
}

export function refreshSearch() {
  if (element('search-panel').hidden || element<HTMLSelectElement>('search-scope').value === 'folder') return;
  clearTimeout(refresh);
  refresh = setTimeout(() => void runSearch(), 180);
}

export function openSearch(folder = false) {
  element('search-panel').hidden = false;
  if (folder) element<HTMLSelectElement>('search-scope').value = 'folder';
  element('search-folder-options').hidden = element<HTMLSelectElement>('search-scope').value !== 'folder';
  element<HTMLInputElement>('search-query').focus();
  element<HTMLInputElement>('search-query').select();
  void runSearch();
}

export function navigateSearch(direction: number) {
  if (element('search-panel').hidden) { openSearch(); return; }
  void select(selected + direction);
}

export function initializeSearch(callbacks: {
  documents: () => EditorTab[]; active: () => EditorTab;
  activate: (tab: EditorTab) => Promise<void>; openFile: (filePath: string) => Promise<EditorTab>;
}) {
  ({ documents, active, activate, openFile } = callbacks);
  element('search-close').addEventListener('click', () => { stopSearch(); element('search-panel').hidden = true; });
  element('search-run').addEventListener('click', () => void runSearch());
  element('search-stop').addEventListener('click', () => { stopSearch(); message('検索を停止しました。'); });
  element('search-next').addEventListener('click', () => navigateSearch(1));
  element('search-previous').addEventListener('click', () => navigateSearch(-1));
  element('search-query').addEventListener('input', () => {
    if (element<HTMLSelectElement>('search-scope').value !== 'folder') refreshSearch();
  });
  element('search-query').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); if (results.length) navigateSearch(event.shiftKey ? -1 : 1); else void runSearch(); }
    if (event.key === 'Escape') { stopSearch(); element('search-panel').hidden = true; }
  });
  for (const id of ['search-regex', 'search-case', 'search-word', 'search-scope']) element(id).addEventListener('change', () => {
    element('search-folder-options').hidden = element<HTMLSelectElement>('search-scope').value !== 'folder';
    void runSearch();
  });
  element('search-folder').addEventListener('click', async () => {
    stopSearch();
    try {
      const path = unwrap(await window.desktop.chooseSearchFolder());
      if (!path) return;
      folderSelected = true;
      element('search-folder-name').textContent = path;
      void runSearch();
    } catch (error) { message(String(error)); }
  });
}
