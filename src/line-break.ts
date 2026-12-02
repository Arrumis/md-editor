import { $prose } from '@milkdown/kit/utils';
import { Plugin } from '@milkdown/kit/prose/state';
import { hardbreakSchema } from '@milkdown/kit/preset/commonmark';
import { inputPreferences } from './japanese-markdown';

export const twoSpaceLineBreak = $prose((ctx) => new Plugin({
  props: {
    handleKeyDown(view, event) {
      if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
        || event.isComposing || view.composing || event.keyCode === 229) return false;
      const { selection } = view.state;
      const { $from } = selection;
      if (!selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code || $from.parentOffset < 2) return false;
      const preceding = $from.parent.textBetween($from.parentOffset - 2, $from.parentOffset);
      if (preceding !== '  ' && !(inputPreferences.fullWidthMarkdown && /^[ 　]{2}$/.test(preceding))) return false;
      const transaction = view.state.tr
        .delete(selection.from - 2, selection.from)
        .replaceSelectionWith(hardbreakSchema.type(ctx).create(), false)
        .setMeta('hardbreak', true)
        .scrollIntoView();
      view.dispatch(transaction);
      return true;
    },
  },
}));
