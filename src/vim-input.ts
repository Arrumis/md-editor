import { showPanel } from '@codemirror/view';
import { getCM, vim } from '@replit/codemirror-vim';

// Let the Vim extension own the command input and its key handling. The mode
// label has a separate panel so opening ':' never replaces the mode indicator.
export function vimInput() {
  return [vim(), showPanel.of((view) => {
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
    };
    cm.on('vim-mode-change', update); cm.on('dialog', update); update();
    return { dom, top: false, update, destroy() { cm.off('vim-mode-change', update); cm.off('dialog', update); } };
  })];
}
