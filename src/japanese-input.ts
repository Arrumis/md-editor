import { EditorSelection } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import { parserCtx, serializerCtx } from '@milkdown/kit/core';
import { $prose } from '@milkdown/kit/utils';
import { Plugin, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView as ProseView } from '@milkdown/kit/prose/view';
import { inputPreferences, normalizeJapaneseMarkdown } from './japanese-markdown';
import { semanticMarkdown, needsSourceEditing } from './markdown';

function normalizeSource(view: EditorView, from: number, to: number) {
  if (!inputPreferences.fullWidthMarkdown || view.compositionStarted || !sourceInputPluginAlive(view)) return;
  const document = view.state.doc;
  const first = document.lineAt(Math.min(from, document.length)).number;
  const last = document.lineAt(Math.min(to, document.length)).number;
  const normalized = normalizeJapaneseMarkdown(document.toString(), first - 1, last - 1).split('\n');
  const changes: { from: number; to: number; insert: string }[] = [];
  for (let number = first; number <= last; number++) {
    const line = document.line(number);
    const replacement = normalized[number - 1];
    if (replacement === line.text) continue;
    let prefix = 0;
    while (prefix < line.text.length && prefix < replacement.length && line.text[prefix] === replacement[prefix]) prefix++;
    let suffix = 0;
    while (suffix < line.text.length - prefix && suffix < replacement.length - prefix
      && line.text[line.text.length - suffix - 1] === replacement[replacement.length - suffix - 1]) suffix++;
    changes.push({ from: line.from + prefix, to: line.to - suffix, insert: replacement.slice(prefix, replacement.length - suffix) });
  }
  if (!changes.length) return;
  const mapPosition = (position: number) => {
    let offset = 0;
    for (const change of changes) {
      if (position < change.from) break;
      if (position <= change.to) return change.from + offset + (position === change.to ? change.insert.length : Math.min(position - change.from, change.insert.length));
      offset += change.insert.length - (change.to - change.from);
    }
    return position + offset;
  };
  const selection = EditorSelection.create(view.state.selection.ranges.map((range) => EditorSelection.range(mapPosition(range.anchor), mapPosition(range.head))), view.state.selection.mainIndex);
  view.dispatch({ changes, selection, userEvent: 'input.fullwidth' });
}

const sourceInputPlugin = ViewPlugin.define((view) => {
  let alive = true;
  return {
    get alive() { return alive; },
    destroy() { alive = false; },
    update(update) {
      if (!update.docChanged || !update.transactions.some((transaction) => transaction.isUserEvent('input') && !transaction.isUserEvent('input.fullwidth') && !transaction.isUserEvent('input.replace'))) return;
      if (view.compositionStarted) return;
      const document = update.state.doc;
      let from = document.length;
      let to = 0;
      update.changes.iterChangedRanges((_from, _to, newFrom, newTo) => { from = Math.min(from, newFrom); to = Math.max(to, newTo); });
      queueMicrotask(() => { if (alive && view.state.doc === document) normalizeSource(view, from, to); });
    },
  };
});

function sourceInputPluginAlive(view: EditorView): boolean {
  return view.plugin(sourceInputPlugin)?.alive ?? false;
}

export const japaneseSourceInput = [
  sourceInputPlugin,
  EditorView.domEventHandlers({
    compositionend(_event, view) {
      setTimeout(() => {
        if (sourceInputPluginAlive(view)) normalizeSource(view, view.state.selection.main.from, view.state.selection.main.to);
      }, 0);
      return false;
    },
  }),
];

export const japaneseRichInput = $prose((ctx) => {
  function convert(view: ProseView, from: number, to: number, inserted: string): boolean {
    if (!inputPreferences.fullWidthMarkdown || view.composing || view.isDestroyed) return false;
    const transaction = view.state.tr;
    if (inserted) transaction.insertText(inserted, from, to);
    const position = transaction.selection.$from;
    if (!transaction.selection.empty || !position.parent.isTextblock || position.parent.type.spec.code
      || position.parentOffset !== position.parent.content.size || position.marks().some((mark) => mark.type.spec.code)) return false;
    if (!/[＃＊＿～｀－ー・＋＞［］「」（）｜０-９．）　￥¥＼]/.test(position.parent.textContent)) return false;
    // Serialize the existing marks as well, so a later shortcut keeps earlier formatting.
    const document = view.state.schema.topNodeType.create(null, position.parent);
    const original = ctx.get(serializerCtx)(document);
    const normalized = normalizeJapaneseMarkdown(original, 0, Infinity, false);
    if (normalized === original || needsSourceEditing(normalized)) return false;
    const parsed = ctx.get(parserCtx)(normalized);
    if (!parsed || semanticMarkdown(normalized) !== semanticMarkdown(ctx.get(serializerCtx)(parsed))) return false;
    const start = position.before();
    transaction.replaceWith(start, position.after(), parsed.content);
    const end = Math.min(start + parsed.content.size, transaction.doc.content.size);
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(end), -1));
    transaction.setStoredMarks([]);
    view.dispatch(transaction.scrollIntoView());
    return true;
  }
  return new Plugin({
    props: {
      handleTextInput: (view, from, to, text) => convert(view, from, to, text),
      handleDOMEvents: {
        compositionend(view) {
          setTimeout(() => {
            if (!view.isDestroyed) convert(view, view.state.selection.from, view.state.selection.to, '');
          }, 0);
          return false;
        },
      },
    },
  });
});
