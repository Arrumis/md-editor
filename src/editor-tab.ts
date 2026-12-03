import { Crepe } from '@milkdown/crepe';
import { replaceAll, callCommand } from '@milkdown/kit/utils';
import { undoCommand, redoCommand, historyProviderConfig } from '@milkdown/kit/plugin/history';
import { Compartment, EditorState } from '@codemirror/state';
import { editorViewCtx, parserCtx } from '@milkdown/kit/core';
import { DOMSerializer, Fragment } from '@milkdown/kit/prose/model';
import { closeHistory } from '@milkdown/kit/prose/history';
import DOMPurify from 'dompurify';
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, undo, redo } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { isolateHistory } from '@codemirror/commands';

// ソース表示は外側の .workspace がスクロールし、上下のパネル（ルーラー、Vimの --NORMAL-- 表示）は
// そこに貼り付いて本文に重なる。CodeMirror標準の余白計算はウィンドウ全体を基準にするため
// 下の状態バーの分だけ不足し、最終行がパネルの下に隠れる。パネルの実際の高さを余白として渡す。
const stickyPanelMargins = EditorView.scrollMargins.of((view) => {
  const height = (selector: string) => (view.dom.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0);
  const top = height(':scope > .cm-panels-top'), bottom = height(':scope > .cm-panels-bottom');
  return { top: top && top + 4, bottom: bottom && bottom + 4 };
});
import { vimInput } from './vim-input';
import { columnRuler } from './ruler';
import type { ReplacementChange, ReplacementPlan } from './replace-engine';
import { TextSelection } from '@milkdown/kit/prose/state';
import { markdown } from '@codemirror/lang-markdown';
import { semanticMarkdown, needsSourceEditing } from './markdown';
import { twoSpaceLineBreak } from './line-break';
import { japaneseSourceInput, japaneseRichInput } from './japanese-input';
import { currentSettings } from './settings';
import { changedByteCount } from './changed-bytes';

export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

export class EditorTab {
  readonly panel = document.createElement('section');
  readonly richRoot = document.createElement('div');
  readonly sourceRoot = document.createElement('div');
  mode: 'rich' | 'source' = 'source';
  notice = '';
  noticeIsError = false;
  scrollTop = 0;
  autoSaveBlocked = false;
  private lastSavedAt = Date.now();
  private lastEditedAt = Date.now();
  private readonly wrapConfiguration = new Compartment();
  private readonly languageConfiguration = new Compartment();
  private readonly vimConfiguration = new Compartment();
  private buffer: string;
  private savedText: string;
  private rich: Crepe | undefined;
  private source: EditorView | undefined;
  private richInput = '';
  private richBaseline = '';
  private richAllowed = true;
  private suppressChanges = false;
  private initialized = false;
  private disposed = false;

  constructor(public info: DocumentInfo, private changed: (tab: EditorTab) => void) {
    this.buffer = this.savedText = info.text;
    this.panel.id = `panel-${info.id}`;
    this.panel.className = 'editor-panel';
    this.panel.setAttribute('role', 'tabpanel');
    this.panel.setAttribute('aria-labelledby', `tab-${info.id}`);
    this.panel.hidden = true;
    this.richRoot.className = 'rich-editor';
    this.sourceRoot.className = 'source-editor';
    this.panel.append(this.richRoot, this.sourceRoot);
  }

  get dirty() { return this.currentText() !== this.savedText; }

  currentText(): string {
    if (this.mode === 'rich' && this.rich) {
      const current = this.rich.getMarkdown();
      return current === this.richBaseline ? this.richInput : current;
    }
    return this.source?.state.doc.toString() ?? this.buffer;
  }

  notify(message = '', error = false) {
    this.notice = message;
    this.noticeIsError = error;
    this.changed(this);
  }

  private createSource(text: string) {
    this.source?.destroy();
    this.source = new EditorView({
      parent: this.sourceRoot,
      state: EditorState.create({ doc: text, extensions: [
        this.vimConfiguration.of(currentSettings.vimMode ? vimInput() : []),
        stickyPanelMargins, columnRuler(), lineNumbers(), highlightActiveLine(), drawSelection(), history({ minDepth: 1000, newGroupDelay: 250 }), highlightSelectionMatches(),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        this.wrapConfiguration.of(currentSettings.wrapMode === 'none' ? [] : EditorView.lineWrapping),
        EditorView.contentAttributes.of({ 'aria-label': this.info.kind === 'text' ? 'テキストエディタ' : 'Markdownソースエディタ' }),
        this.languageConfiguration.of(this.info.kind === 'markdown' ? [markdown(), japaneseSourceInput] : []),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && this.mode === 'source' && !this.suppressChanges && !this.disposed) {
            this.lastEditedAt = Date.now();
            this.changed(this);
          }
        }),
      ] }),
    });
  }

  private syncSource(text: string) {
    if (!this.source) { this.createSource(text); return; }
    const previous = this.source.state.doc.toString();
    if (previous === text) return;
    let prefix = 0;
    while (prefix < previous.length && prefix < text.length && previous[prefix] === text[prefix]) prefix++;
    let suffix = 0;
    while (suffix < previous.length - prefix && suffix < text.length - prefix
      && previous[previous.length - suffix - 1] === text[text.length - suffix - 1]) suffix++;
    this.source.dispatch({ changes: { from: prefix, to: previous.length - suffix, insert: text.slice(prefix, text.length - suffix) } });
  }

  private async syncRich(text: string) {
    if (this.rich && this.richAllowed) {
      const serialized = this.rich.getMarkdown();
      if (text === (serialized === this.richBaseline ? this.richInput : serialized)) return;
    }
    if (needsSourceEditing(text)) {
      this.richAllowed = false;
      return;
    }
    this.suppressChanges = true;
    try {
      if (!this.rich) {
        this.rich = new Crepe({
          root: this.richRoot, defaultValue: text,
          features: {
            [Crepe.Feature.Latex]: false, [Crepe.Feature.AI]: false,
            [Crepe.Feature.TopBar]: false, [Crepe.Feature.BlockEdit]: false,
          },
          featureConfigs: {
            [Crepe.Feature.Placeholder]: { text: 'ここに入力してください。' },
            [Crepe.Feature.Toolbar]: { boldLabel: '太字', italicLabel: '斜体', codeLabel: 'コード', linkLabel: 'リンク', strikethroughLabel: '取り消し線' },
            [Crepe.Feature.LinkTooltip]: { inputPlaceholder: 'リンク先を入力' },
            [Crepe.Feature.ImageBlock]: {
              proxyDomURL: async (url) => {
                const result = await window.desktop.image(this.info.id, url);
                return result.ok ? result.value : '';
              },
              onUpload: async () => {
                this.notify('画像はMarkdownの相対パスで指定してください。');
                return '';
              },
            },
          },
        });
        this.rich.editor.config((ctx) => ctx.set(historyProviderConfig.key, { depth: 1000, newGroupDelay: 250 }));
        this.rich.editor.use(twoSpaceLineBreak);
        this.rich.editor.use(japaneseRichInput);
        this.rich.on((listener) => listener.markdownUpdated(() => {
          if (!this.suppressChanges && !this.disposed && this.mode === 'rich') {
            this.lastEditedAt = Date.now();
            this.changed(this);
          }
        }));
        await this.rich.create();
        this.richRoot.querySelector('[contenteditable]')?.setAttribute('aria-label', 'Markdown整形エディタ');
      } else {
        this.rich.editor.action(replaceAll(text));
      }
      this.richInput = text;
      this.richBaseline = this.rich.getMarkdown();
      this.richAllowed = semanticMarkdown(text) === semanticMarkdown(this.richBaseline);
    } finally {
      this.suppressChanges = false;
    }
  }

  async initialize() {
    if (this.initialized) return;
    this.createSource(this.buffer);
    if (this.info.kind === 'markdown') {
      try {
        await this.syncRich(this.buffer);
        if (this.richAllowed) { if (!currentSettings.vimMode) this.mode = 'rich'; }
        else this.notice = 'この文書は記法を保つため、ソースで開きました。';
      } catch {
        this.notice = '整形表示に変換できないため、ソースで開きました。';
      }
    }
    this.initialized = true;
    this.applySettings();
    this.showMode();
  }

  private showMode() {
    this.richRoot.hidden = this.mode !== 'rich';
    this.sourceRoot.hidden = this.mode !== 'source';
  }

  async switchMode(nextMode: 'rich' | 'source') {
    if (nextMode === this.mode || (nextMode === 'rich' && this.info.kind === 'text')) return;
    this.buffer = this.currentText();
    if (nextMode === 'rich') {
      await this.syncRich(this.buffer);
      if (!this.richAllowed) {
        this.notify('この記法を保つため、ソースで編集できます。');
        return;
      }
    } else if (this.source?.state.doc.toString() !== this.buffer) {
      this.syncSource(this.buffer);
    }
    this.mode = nextMode;
    this.showMode();
    this.notify();
  }

  async save(saveAs = false, automatic = false): Promise<boolean> {
    const previousKind = this.info.kind;
    const result = unwrap(await window.desktop.save(this.info.id, this.currentText(), saveAs, automatic));
    if (!result) return false;
    this.info = result;
    this.savedText = result.text;
    if (previousKind !== this.info.kind) {
      if (this.info.kind === 'text') await this.switchMode('source');
      this.syncSource(this.currentText());
      this.source?.dispatch({ effects: this.languageConfiguration.reconfigure(this.info.kind === 'markdown' ? [markdown(), japaneseSourceInput] : []) });
    }
    this.lastSavedAt = Date.now();
    this.autoSaveBlocked = false;
    this.notify(automatic ? '自動保存しました。' : '保存しました。');
    return true;
  }

  get isComposing() {
    return this.mode === 'rich' && this.rich ? this.rich.editor.action((ctx) => ctx.get(editorViewCtx).composing) : !!this.source?.compositionStarted;
  }

  needsAutoSave(now: number): boolean {
    if (!currentSettings.autoSaveEnabled || !this.info.path || !this.dirty || this.autoSaveBlocked || this.isComposing || now - this.lastEditedAt < 1000) return false;
    return (currentSettings.autoSaveMinutes > 0 && now - this.lastSavedAt >= currentSettings.autoSaveMinutes * 60000)
      || (currentSettings.autoSaveBytes > 0 && changedByteCount(this.savedText, this.currentText()) >= currentSettings.autoSaveBytes);
  }

  applySettings() {
    this.panel.dataset.wrap = currentSettings.wrapMode;
    this.panel.dataset.bodyWidth = currentSettings.bodyWidth;
    this.panel.style.setProperty('--wrap-columns', String(currentSettings.wrapColumns));
    this.source?.dispatch({ effects: this.wrapConfiguration.reconfigure(currentSettings.wrapMode === 'none' ? [] : EditorView.lineWrapping) });
    this.source?.dispatch({ effects: this.vimConfiguration.reconfigure(currentSettings.vimMode ? vimInput() : []) });
  }

  replaceSource(changes: ReplacementChange[], expectedText: string) {
    if (this.mode !== 'source' || !this.source || this.currentText() !== expectedText || this.isComposing) throw new Error('文書が変更されました。置換候補をもう一度確認してください。');
    this.source.dispatch({
      changes: changes.map(({ from, to, insert }) => ({ from, to, insert })),
      annotations: isolateHistory.of('full'),
      userEvent: 'input.replace',
    });
  }

  replacementSnapshot(surface: 'rich' | 'source') {
    return { id: this.info.id, name: this.info.name, text: surface === 'rich' ? this.searchSnapshot().text : this.currentText(), surface };
  }

  matchesReplacement(plan: ReplacementPlan) {
    return plan.surface === 'rich' ? this.mode === 'rich' && this.searchSnapshot().text === plan.text : this.currentText() === plan.text;
  }

  private richReplacementTransaction(changes: ReplacementChange[]) {
    const { view, mapPosition } = this.richSearchData();
    const transaction = closeHistory(view.state.tr);
    for (const change of [...changes].sort((a, b) => b.from - a.from)) {
      const from = mapPosition(change.from, false);
      const to = change.from === change.to ? from : mapPosition(change.to, true);
      const start = view.state.doc.resolve(from); const end = view.state.doc.resolve(to);
      if (!start.sameParent(end) || !start.parent.isTextblock) throw new Error('整形表示で段落や表のセルをまたぐ置換はできません。ソース表示に切り替えてから候補を確認してください。');
      const marks = start.marksAcross(end) || start.marks();
      if (start.parent.type.spec.code) transaction.insertText(change.insert, from, to);
      else {
        const nodes = change.insert.split('\n').flatMap((part, index) => [
          ...(index ? [view.state.schema.nodes.hardbreak.create({ isInline: false }, null, marks)] : []),
          ...(part ? [view.state.schema.text(part, marks)] : []),
        ]);
        transaction.replaceWith(from, to, Fragment.fromArray(nodes));
      }
    }
    return { view, transaction };
  }

  validateReplacement(plan: ReplacementPlan, changes = plan.changes) {
    if (!this.matchesReplacement(plan) || this.isComposing) throw new Error('文書が変更されました。置換候補をもう一度確認してください。');
    if (plan.surface === 'rich') this.richReplacementTransaction(changes);
  }

  replaceContent(plan: ReplacementPlan, changes: ReplacementChange[]) {
    this.validateReplacement(plan, changes);
    if (plan.surface === 'rich') {
      const { view, transaction } = this.richReplacementTransaction(changes);
      view.dispatch(transaction);
      view.dispatch(closeHistory(view.state.tr).setMeta('addToHistory', false));
      this.lastEditedAt = Date.now(); this.changed(this);
    } else this.replaceSource(changes, plan.text);
  }

  async canClose() {
    if (!this.dirty) return true;
    const choice = unwrap(await window.desktop.confirmChanges(this.info.id));
    if (choice === 'save') return this.save();
    return choice === 'discard';
  }

  history(action: 'undo' | 'redo') {
    if (this.mode === 'rich') this.rich?.editor.action(callCommand(action === 'undo' ? undoCommand.key : redoCommand.key));
    else if (this.source) (action === 'undo' ? undo : redo)(this.source);
    this.changed(this);
  }

  private richSearchData() {
    const view = this.rich!.editor.action((ctx) => ctx.get(editorViewCtx));
    const segments: { from: number; to: number; position: number; size: number }[] = [];
    const parts: string[] = [];
    let length = 0;
    const append = (text: string, position: number, size: number) => {
      segments.push({ from: length, to: length + text.length, position, size });
      parts.push(text);
      length += text.length;
    };
    let firstBlock = true;
    view.state.doc.descendants((node, position) => {
      if (node.isTextblock) {
        if (!firstBlock) append('\n', position + 1, 0);
        firstBlock = false;
      }
      if (node.isText) append(node.text || '', position, node.nodeSize);
      else if (node.type.name === 'hardbreak') append(node.attrs.isInline ? ' ' : '\n', position, 1);
    });
    const mapPosition = (offset: number, end: boolean) => {
      const segment = segments.find((segment) => end ? offset <= segment.to && offset > segment.from : offset >= segment.from && offset < segment.to) || segments[segments.length - 1];
      return segment ? segment.position + Math.min(Math.max(0, offset - segment.from), segment.size) : 1;
    };
    return { text: parts.join(''), view, mapPosition };
  }

  searchSnapshot() {
    return { id: this.info.id, name: this.info.name, text: this.mode === 'rich' && this.rich ? this.richSearchData().text : this.currentText() };
  }

  selectSearchResult(from: number, to: number, expectedText: string) {
    if (this.searchSnapshot().text !== expectedText) throw new Error('文書が変更されたため、もう一度検索してください。');
    if (this.mode === 'rich' && this.rich) {
      const { view, mapPosition } = this.richSearchData();
      const anchor = TextSelection.near(view.state.doc.resolve(mapPosition(from, false)), 1).from;
      const head = from === to ? anchor : TextSelection.near(view.state.doc.resolve(mapPosition(to, true)), -1).from;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, head)).scrollIntoView());
      view.focus();
    } else if (this.source) {
      this.source.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
      this.source.focus();
    }
  }

  async print(mode: 'pdf' | 'printer') {
    const container = document.createElement('div');
    const text = this.currentText();
    if (this.info.kind === 'markdown' && this.rich && !needsSourceEditing(text)) {
      const documentNode = this.rich.editor.action((ctx) => this.mode === 'rich' ? ctx.get(editorViewCtx).state.doc : ctx.get(parserCtx)(text));
      if (!documentNode) throw new Error('印刷用の文書を作成できませんでした。');
      container.append(DOMSerializer.fromSchema(documentNode.type.schema).serializeFragment(documentNode.content));
      for (const item of container.querySelectorAll('li[data-item-type=task]')) {
        item.classList.add('task-item');
        const checkbox = document.createElement('span');
        checkbox.textContent = item.getAttribute('data-checked') === 'true' ? '☑ ' : '☐ ';
        (item.querySelector('p') || item).prepend(checkbox);
      }
      await Promise.all([...container.querySelectorAll('img')].map(async (image) => {
        const result = await window.desktop.image(this.info.id, image.getAttribute('src') || '');
        if (result.ok && result.value) image.src = result.value;
        else image.replaceWith(document.createTextNode(`[画像 ${image.alt}]`));
      }));
    } else {
      const pre = document.createElement('pre');
      pre.textContent = text;
      container.append(pre);
    }
    const html = DOMPurify.sanitize(container.innerHTML, {
      ALLOWED_TAGS: ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'strong', 'em', 'del', 's', 'blockquote', 'br', 'hr', 'pre', 'code', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span', 'figure', 'figcaption'],
      ALLOWED_ATTR: ['src', 'alt', 'title', 'href', 'class', 'style', 'start', 'colspan', 'rowspan'],
    });
    const result = unwrap(await window.desktop.print(this.info.id, html, mode));
    if (result) this.notify(mode === 'pdf' ? `PDFに出力しました。${result.path}` : 'プリンターへ印刷データを送りました。');
  }

  setReadonly(value: boolean) {
    this.rich?.setReadonly(value);
    this.source?.contentDOM.setAttribute('contenteditable', String(!value));
  }

  focus() {
    if (this.mode === 'rich') this.rich?.editor.action((ctx) => ctx.get(editorViewCtx).focus());
    else this.source?.focus();
  }

  async destroy() {
    this.disposed = true;
    this.source?.destroy();
    await this.rich?.destroy();
    this.panel.remove();
  }
}
