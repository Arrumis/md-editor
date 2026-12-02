import { showPanel, type EditorView, type ViewUpdate } from '@codemirror/view';

// ソース表示の1行目の上に置く文字数の目盛り。
// 単位は折り返し設定と同じ「全角換算」（1ic = 全角1文字）。
// 目盛りの各要素は本文と同じフォントを持たせ、ic単位の位置が本文の文字幅と一致するようにする。
const LABEL_STEP = 10;
const MAX_COLUMNS = 300;

export function columnRuler() {
  return showPanel.of((view: EditorView) => {
    const dom = document.createElement('div');
    dom.className = 'column-ruler';
    dom.setAttribute('aria-hidden', 'true');
    const track = document.createElement('div');
    track.className = 'column-ruler-track';
    for (let column = LABEL_STEP; column <= MAX_COLUMNS; column += LABEL_STEP) {
      const mark = document.createElement('span');
      mark.className = 'column-ruler-mark';
      mark.style.left = `${column}ic`;
      const label = document.createElement('span');
      label.className = 'column-ruler-label';
      label.textContent = String(column);
      mark.append(label);
      track.append(mark);
    }
    const wrapMarker = document.createElement('span');
    wrapMarker.className = 'column-ruler-wrap';
    track.append(wrapMarker);
    dom.append(track);

    // 本文の書き出し位置（行番号の幅と行の左余白）に目盛りの0を合わせる
    const measure = () => view.requestMeasure({
      read: () => {
        const line = view.contentDOM.querySelector<HTMLElement>('.cm-line');
        const padding = line ? parseFloat(getComputedStyle(line).paddingLeft) || 0 : 0;
        return view.contentDOM.getBoundingClientRect().left - view.dom.getBoundingClientRect().left + padding + view.scrollDOM.scrollLeft;
      },
      write: (offset) => { track.style.marginLeft = `${offset}px`; },
    });
    // 折り返さない設定で横にスクロールしたときも本文と揃える
    const scroll = () => { track.style.transform = `translateX(${-view.scrollDOM.scrollLeft}px)`; };
    view.scrollDOM.addEventListener('scroll', scroll, { passive: true });
    return {
      dom,
      top: true,
      mount() { measure(); scroll(); },
      update(update: ViewUpdate) { if (update.geometryChanged || update.viewportChanged) { measure(); scroll(); } },
      destroy() { view.scrollDOM.removeEventListener('scroll', scroll); },
    };
  });
}
