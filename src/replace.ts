import type { EditorTab } from './editor-tab';
import type { ReplacementPlan, ReplacementChange, ReplacementRequest } from './replace-engine';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let documents: () => EditorTab[];
let active: () => EditorTab;
let activate: (tab: EditorTab) => Promise<void>;
let edit: (task: () => Promise<void>) => Promise<void>;
let worker: Worker | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
let plans: ReplacementPlan[] = [];
let entries: { plan: ReplacementPlan; change: ReplacementChange }[] = [];
let selected = -1;
let applying = false;
let fingerprint = '';
const message = (value: string) => { element('replace-count').textContent = value; };

function request(): ReplacementRequest {
  return {
    mode: element<HTMLSelectElement>('replace-mode').value as ReplacementRequest['mode'],
    query: element<HTMLInputElement>('replace-query').value,
    replacement: element<HTMLInputElement>('replace-value').value,
    regex: element<HTMLInputElement>('replace-regex').checked,
    caseSensitive: element<HTMLInputElement>('replace-case').checked,
    expression: element<HTMLInputElement>('replace-expression').value,
    extended: element<HTMLInputElement>('replace-extended').checked,
  };
}

function conditions() { return JSON.stringify([request(), element<HTMLSelectElement>('replace-scope').value, element<HTMLSelectElement>('replace-direction').value]); }

export function stopReplacement() {
  generation++;
  worker?.terminate(); worker = undefined;
  clearTimeout(timer);
}

function invalidate(text = '条件や文書を変更しました。「候補を確認」を押してください。') {
  stopReplacement(); plans = []; entries = []; selected = -1;
  element('replace-results').replaceChildren();
  element<HTMLButtonElement>('replace-one').disabled = true;
  element<HTMLButtonElement>('replace-all').disabled = true;
  message(text);
}

export function refreshReplacement() {
  if (applying || element('replace-panel').hidden) return;
  const scope = element<HTMLSelectElement>('replace-scope').value;
  if (plans.length && (scope === 'current' ? plans[0].id !== active().info.id : plans.length !== documents().length)) { invalidate(); return; }
  if (worker || plans.some((plan) => !documents().some((tab) => tab.info.id === plan.id && tab.matchesReplacement(plan)))) invalidate();
}

function validate() {
  if (!entries.length || fingerprint !== conditions()) throw new Error('置換候補をもう一度確認してください。');
  for (const plan of plans) {
    const tab = documents().find((tab) => tab.info.id === plan.id);
    if (!tab || !tab.matchesReplacement(plan) || tab.isComposing) throw new Error('文書が変更されました。置換候補をもう一度確認してください。');
  }
}

async function select(index: number) {
  try {
    validate(); selected = index;
    const { plan, change } = entries[index];
    const tab = documents().find((tab) => tab.info.id === plan.id)!;
    await activate(tab);
    if (plan.surface !== 'rich') await tab.switchMode('source');
    validate();
    tab.selectSearchResult(change.from, change.to, plan.text);
    element('replace-results').querySelectorAll('button').forEach((row, rowIndex) => row.classList.toggle('selected', rowIndex === selected));
    element<HTMLButtonElement>('replace-one').disabled = false;
  } catch (error) { invalidate(error instanceof Error ? error.message : String(error)); }
}

function display() {
  const reverse = element<HTMLSelectElement>('replace-direction').value === 'backward';
  entries = plans.flatMap((plan) => plan.changes.map((change) => ({ plan, change })));
  if (reverse) entries.reverse();
  const container = element('replace-results'); container.replaceChildren();
  const preview = (value: string) => value ? [...value].slice(0, 100).join('').replace(/\n/g, '↵').replace(/\t/g, '⇥') + ([...value].length > 100 ? '…' : '') : '（空文字）';
  // All candidates are retained for replacement; the UI renders a bounded preview.
  for (const [index, { plan, change }] of entries.slice(0, 300).entries()) {
    const row = document.createElement('button'); row.className = 'replace-result';
    const metadata = document.createElement('span'); metadata.className = 'replace-result-meta';
    metadata.textContent = `${plan.name} (${change.line}行・${plan.surface === 'rich' ? '整形' : 'ソース'})  ${preview(change.before)} → ${preview(change.insert)}`;
    const context = document.createElement('span'); context.className = 'replace-context';
    const match = document.createElement('mark'); match.textContent = change.before ? preview(change.before) : '（0文字一致）';
    const visible = (value: string) => value.replace(/\n/g, ' ↵ ').replace(/\t/g, ' ⇥ ');
    context.append(document.createTextNode(visible(change.contextBefore)), match, document.createTextNode(visible(change.contextAfter)));
    row.append(metadata, context);
    row.title = context.textContent || '';
    row.addEventListener('click', () => void select(index)); container.append(row);
  }
  element<HTMLButtonElement>('replace-one').disabled = true;
  element<HTMLButtonElement>('replace-all').disabled = !entries.length;
  message(`${entries.length} 件の候補 / ${plans.filter((plan) => plan.changes.length).length} 文書${entries.length > 300 ? '（一覧は先頭300件。すべて置換は全候補が対象）' : ''}`);
}

async function preview() {
  invalidate('置換候補を確認中…');
  const token = generation; fingerprint = conditions();
  try {
    const tabs = element<HTMLSelectElement>('replace-scope').value === 'all' ? [...documents()] : [active()];
    for (const tab of tabs) await tab.initialize();
    if (token !== generation) return;
    const source = tabs.map((tab) => tab.replacementSnapshot(request().mode === 'text' && tab.mode === 'rich' ? 'rich' : 'source'));
    worker = new Worker(new URL('./replace-worker.ts', import.meta.url), { type: 'module' });
    timer = setTimeout(() => invalidate('正規表現の処理に時間がかかっています。条件を変更してください。文書は変更していません。'), 2500);
    worker.onmessage = (event) => {
      if (token !== generation) return;
      stopReplacement();
      if (event.data.error) { invalidate(event.data.error); return; }
      plans = event.data.plans;
      try {
        if (plans.some((plan) => !documents().some((tab) => tab.info.id === plan.id && tab.matchesReplacement(plan)))) { invalidate(); return; }
        for (const plan of plans) documents().find((tab) => tab.info.id === plan.id)!.validateReplacement(plan);
        display();
      } catch (error) { invalidate(error instanceof Error ? error.message : String(error)); }
    };
    worker.onerror = () => invalidate('置換候補を確認できませんでした。');
    worker.postMessage({ documents: source, request: request() });
  } catch (error) { invalidate(error instanceof Error ? error.message : String(error)); }
}

async function apply(all: boolean) {
  try {
    validate();
    if (!all && selected < 0) throw new Error('候補をクリックして置換箇所を選択してください。');
    const chosen = all ? [...entries] : [entries[selected]];
    await edit(async () => {
      validate(); applying = true;
      try {
        const affected = plans.filter((plan) => chosen.some((entry) => entry.plan === plan));
        for (const plan of affected) if (plan.surface !== 'rich') await documents().find((tab) => tab.info.id === plan.id)!.switchMode('source');
        validate();
        for (const plan of affected) documents().find((tab) => tab.info.id === plan.id)!.validateReplacement(plan, chosen.filter((entry) => entry.plan === plan).map((entry) => entry.change));
        // Every offset refers to the same immutable snapshot. CodeMirror applies
        // the ascending changes together, so changing lengths cannot shift later matches.
        for (const plan of affected) {
          const changes = chosen.filter((entry) => entry.plan === plan).map((entry) => entry.change).sort((a, b) => a.from - b.from);
          documents().find((tab) => tab.info.id === plan.id)!.replaceContent(plan, changes);
        }
      } finally { applying = false; }
    });
    invalidate(`${chosen.length} 件を置換しました。Ctrl+Zで文書ごとに元に戻せます。次の置換は「候補を確認」を押してください。`);
  } catch (error) { invalidate(error instanceof Error ? error.message : String(error)); }
}

export function openReplacement() {
  element('search-panel').hidden = true;
  element('replace-panel').hidden = false;
  (element<HTMLSelectElement>('replace-mode').value === 'sed' ? element('replace-expression') : element('replace-query')).focus();
}

export function initializeReplacement(callbacks: {
  documents: () => EditorTab[]; active: () => EditorTab;
  activate: (tab: EditorTab) => Promise<void>; edit: (task: () => Promise<void>) => Promise<void>;
}) {
  ({ documents, active, activate, edit } = callbacks);
  element('replace-preview').addEventListener('click', () => void preview());
  element('replace-one').addEventListener('click', () => void apply(false));
  element('replace-all').addEventListener('click', () => void apply(true));
  element('replace-stop').addEventListener('click', () => invalidate('置換を停止しました。文書は変更していません。'));
  element('replace-close').addEventListener('click', () => { stopReplacement(); element('replace-panel').hidden = true; });
  element('replace-panel').addEventListener('input', (event) => { if ((event.target as HTMLElement).tagName === 'INPUT') invalidate(); });
  for (const id of ['replace-mode', 'replace-scope', 'replace-direction', 'replace-regex', 'replace-case', 'replace-extended']) element(id).addEventListener('change', () => {
    invalidate(); const sed = element<HTMLSelectElement>('replace-mode').value === 'sed';
    element('replace-text-controls').hidden = sed; element('replace-sed-controls').hidden = !sed;
  });
  element('replace-panel').addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { stopReplacement(); element('replace-panel').hidden = true; }
    else if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') { event.preventDefault(); void preview(); }
  });
}
