const { test } = require('node:test');
const assert = require('node:assert/strict');

test('日本語の本文を保ちながら全角のMarkdown記法を標準記法へ変換する', async () => {
  const { normalizeJapaneseMarkdown } = await import('../src/japanese-markdown.ts');
  const source = '＃　見出しＡＢＣ\n\n－　［　］　全角の本文　と空白\n１．　手順\n＞　引用\n＊＊大事＊＊と＊斜体＊と～～訂正～～\n［リンク］（ｈｔｔｐｓ：／／example.com）\n';
  assert.equal(normalizeJapaneseMarkdown(source), '# 見出しＡＢＣ\n\n- [ ] 全角の本文　と空白\n1. 手順\n> 引用\n**大事**と*斜体*と~~訂正~~\n[リンク](https://example.com)\n');
});

test('全角の表、コード区切り、行末の全角スペース2つに対応する', async () => {
  const { normalizeJapaneseMarkdown } = await import('../src/japanese-markdown.ts');
  const source = '｜項目｜状態｜\n｜－－－｜－－－｜\n｜Ａ｜完了｜\n\n｀コード＃＊｀\n一行目　　\n二行目\n';
  assert.equal(normalizeJapaneseMarkdown(source), '|項目|状態|\n|---|---|\n|Ａ|完了|\n\n`コード＃＊`\n一行目  \n二行目\n');
});

test('コードの内容と普通の全角文字を保持する', async () => {
  const { normalizeJapaneseMarkdown } = await import('../src/japanese-markdown.ts');
  const source = '本文はＡＢＣ　日本語です。\n\n｀｀｀ｊｓ\n＃　これはコード\nconst s = "＊＊全角＊＊";\n｀｀｀\n\n`＊＊変えない＊＊`\n';
  assert.equal(normalizeJapaneseMarkdown(source), '本文はＡＢＣ　日本語です。\n\n```js\n＃　これはコード\nconst s = "＊＊全角＊＊";\n```\n\n`＊＊変えない＊＊`\n');
});

test('編集した行以外の全角記法と、まだ改行していない行末を保持する', async () => {
  const { normalizeJapaneseMarkdown } = await import('../src/japanese-markdown.ts');
  assert.equal(normalizeJapaneseMarkdown('＃　元の行\n＃　編集中\n', 1, 1), '＃　元の行\n# 編集中\n');
  assert.equal(normalizeJapaneseMarkdown('末尾の全角空白　　'), '末尾の全角空白　　');
});

test('日本語IMEの長音記号と、半角記号に続けた全角スペースも扱う', async () => {
  const { normalizeJapaneseMarkdown } = await import('../src/japanese-markdown.ts');
  assert.equal(normalizeJapaneseMarkdown('ー　メモ\n#　見出し\n1.　手順\n'), '- メモ\n# 見出し\n1. 手順\n');
  const standard = '#   標準の見出し\n\n-   字下げのある項目\n1.   手順\n>   引用\n';
  assert.equal(normalizeJapaneseMarkdown(standard), standard);
});

test('円記号は記法のエスケープ位置だけで変換し、金額とパスは保持する', async () => {
  const { normalizeJapaneseMarkdown } = await import('../src/japanese-markdown.ts');
  assert.equal(normalizeJapaneseMarkdown('￥＊文字￥＊ と ¥# と ＼＊\n金額￥１０００、価格¥500、C:￥資料￥文書\n'), '\\*文字\\* と \\# と \\*\n金額￥１０００、価格¥500、C:￥資料￥文書\n');
  assert.equal(normalizeJapaneseMarkdown('C:￥＃資料￥＊＊名前＊＊\n\\\\server\\＃共有\n'), 'C:￥＃資料￥＊＊名前＊＊\n\\\\server\\＃共有\n');
  assert.equal(normalizeJapaneseMarkdown('￥｀文字￥｀ と ￥`記号￥`\n'), '\\`文字\\` と \\`記号\\`\n');
  assert.equal(normalizeJapaneseMarkdown('｀￥＊コード￥＊｀\nC:￥｀ファイル｀\n'), '`￥＊コード￥＊`\nC:￥｀ファイル｀\n');
  assert.equal(normalizeJapaneseMarkdown('－　「　」　作業\n「案内」（ｈｔｔｐｓ：／／example.com）\n「普通のかぎ括弧」\n・　メモ\n'), '- [ ] 作業\n[案内](https://example.com)\n「普通のかぎ括弧」\n- メモ\n');
});
