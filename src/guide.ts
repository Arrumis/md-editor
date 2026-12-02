const examples = [
  { title: '見出し', source: '# 大きな見出し\n## 中くらいの見出し\n### 小さな見出し', preview: '<h3>大きな見出し</h3><h4>中くらいの見出し</h4><h5>小さな見出し</h5>', hint: '# の後ろに半角スペースを入れます。' },
  { title: '文字の強調', source: '**太字**\n*斜体*\n~~取り消し線~~', preview: '<p><strong>太字</strong>　<em>斜体</em>　<del>取り消し線</del></p>' },
  { title: '箇条書き', source: '- ひとつめ\n- ふたつめ\n  - 入れ子の項目', preview: '<ul><li>ひとつめ</li><li>ふたつめ<ul><li>入れ子の項目</li></ul></li></ul>' },
  { title: '番号付きリスト', source: '1. 最初の手順\n2. 次の手順', preview: '<ol><li>最初の手順</li><li>次の手順</li></ol>' },
  { title: 'チェックリスト', source: '- [ ] これからすること\n- [x] 終わったこと', preview: '<p>☐ これからすること<br>☑ 終わったこと</p>', hint: '[ ] の中は半角スペースです。' },
  { title: '引用', source: '> 引用した文章', preview: '<blockquote>引用した文章</blockquote>' },
  { title: 'リンク', source: '[表示する文字](https://example.com)', preview: '<p><span class="guide-link">表示する文字</span></p>', hint: '丸かっこの中にリンク先を書きます。' },
  { title: '画像', source: '![画像の説明](画像.png)', preview: '<p class="guide-image">▧ 画像の説明</p>', hint: 'Markdownファイルの場所を基準に、画像への相対パスを指定します。' },
  { title: 'コード', source: '`短いコード`\n\n```js\nconst message = "こんにちは";\n```', preview: '<p><code>短いコード</code></p><pre>const message = "こんにちは";</pre>', hint: 'バッククォート3つで囲むと、複数行のコードになります。' },
  { title: '表', source: '| 項目 | 状態 |\n| --- | --- |\n| メモを書く | 完了 |', preview: '<table><thead><tr><th>項目</th><th>状態</th></tr></thead><tbody><tr><td>メモを書く</td><td>完了</td></tr></tbody></table>', hint: '見出しの次の行に、--- で区切りを入れます。' },
  { title: '段落と改行', source: '同じ段落の1行目  \n同じ段落の2行目\n\n次の段落です。', preview: '<p>同じ段落の1行目<br>同じ段落の2行目</p><p>次の段落です。</p>', hint: 'ソースでは行末にスペース2つ＋改行で、段落内の改行になります。整形表示ではShift+Enter、またはスペース2つ＋Enterを使えます。全角入力補助ONなら全角スペースも使えます。空行は段落の区切りです。' },
];

let returnFocus: HTMLElement | null = null;

export function toggleGuide(force?: boolean) {
  const panel = document.getElementById('markdown-guide')!;
  const trigger = document.getElementById('guide-toggle')!;
  const open = force ?? panel.hidden;
  if (open && panel.hidden) returnFocus = document.activeElement as HTMLElement;
  panel.hidden = !open;
  trigger.setAttribute('aria-expanded', String(open));
  if (open) document.getElementById('guide-close')!.focus();
  else (returnFocus?.isConnected ? returnFocus : trigger).focus();
}

export function initializeGuide() {
  const content = document.getElementById('guide-content')!;
  for (const example of examples) {
    const section = document.createElement('section');
    section.className = 'guide-example';
    const title = document.createElement('h3');
    title.textContent = example.title;
    const sourceLabel = document.createElement('span');
    sourceLabel.className = 'guide-label';
    sourceLabel.textContent = '書き方';
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = example.source;
    pre.append(code);
    const previewLabel = document.createElement('span');
    previewLabel.className = 'guide-label';
    previewLabel.textContent = '表示例';
    const preview = document.createElement('div');
    preview.className = 'guide-preview';
    // Only the static examples above are rendered as HTML.
    preview.innerHTML = example.preview;
    section.append(title, sourceLabel, pre, previewLabel, preview);
    if (example.hint) {
      const hint = document.createElement('p');
      hint.className = 'guide-hint';
      hint.textContent = example.hint;
      section.append(hint);
    }
    content.append(section);
  }
  document.getElementById('guide-toggle')!.addEventListener('click', () => toggleGuide());
  document.getElementById('guide-close')!.addEventListener('click', () => toggleGuide(false));
  document.getElementById('markdown-guide')!.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); toggleGuide(false); }
  });
}
