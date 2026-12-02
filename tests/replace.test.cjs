const { test } = require('node:test');
const assert = require('node:assert/strict');
const base = { mode: 'text', query: '猫', replacement: '犬', regex: false, caseSensitive: true, expression: '', extended: false };
async function run(text, request) {
  const { planReplacements } = await import('../src/replace-engine.ts');
  const [plan] = planReplacements([{ id: '1', name: '例.md', text }], { ...base, ...request });
  let value = text;
  for (const change of [...plan.changes].reverse()) value = value.slice(0, change.from) + change.insert + value.slice(change.to);
  return { value, changes: plan.changes };
}

test('文字置換は記号と円記号をそのまま扱い、長さが変わる複数置換でも位置を保つ', async () => {
  assert.equal((await run('猫 猫\n猫', { replacement: '長い日本語\\$1&￥' })).value, '長い日本語\\$1&￥ 長い日本語\\$1&￥\n長い日本語\\$1&￥');
  assert.equal((await run('猫猫猫', { replacement: '' })).value, '');
});
test('通常の正規表現はグループと一致全体、改行をまたぐ検索に対応する', async () => {
  assert.equal((await run('A12\na34', { query: '([a-z])(\\d+)', replacement: '$2-$1-$&-$$', regex: true, caseSensitive: false })).value, '12-A-A12-$\n34-a-a34-$');
  assert.equal((await run('猫\n犬\n猫\n犬', { query: '猫\\n犬', replacement: '鳥', regex: true })).value, '鳥\n鳥');
});
test('sed式ではgなしは各行最初、gありは各行全件で末尾改行を保つ', async () => {
  assert.equal((await run('猫 猫\n猫 猫\n', { mode: 'sed', expression: 's/猫/犬/' })).value, '犬 猫\n犬 猫\n');
  assert.equal((await run('猫 猫\n猫 猫\n', { mode: 'sed', expression: 's/猫/犬/g' })).value, '犬 犬\n犬 犬\n');
});
test('行番号・範囲・末尾・Vim形式の全体指定を扱う', async () => {
  const text = '猫\n猫\n猫\n';
  assert.equal((await run(text, { mode: 'sed', expression: '2,$s/猫/犬/g' })).value, '猫\n犬\n犬\n');
  assert.equal((await run(text, { mode: 'sed', expression: '$s/猫/犬/' })).value, '猫\n猫\n犬\n');
  assert.equal((await run(text, { mode: 'sed', expression: ':%s/猫/犬/g' })).value, '犬\n犬\n犬\n');
  assert.equal((await run(text, { mode: 'sed', expression: '2s/猫/犬/g' })).value, '猫\n犬\n猫\n');
});
test('BREグループとリテラルの括弧、拡張グループ、大小文字フラグ', async () => {
  assert.equal((await run('猫12 猫34', { mode: 'sed', expression: 's/猫\\([0-9]\\+\\)/\\1番/g' })).value, '12番 34番');
  assert.equal((await run('(猫) 猫', { mode: 'sed', expression: 's/(猫)/犬/g' })).value, '犬 猫');
  assert.equal((await run('CAT cat', { mode: 'sed', expression: 's/(cat)/【\\1】/gi', extended: true })).value, '【CAT】 【cat】');
});
test('一致全体・エスケープ・改行とタブ・任意の区切りを扱う', async () => {
  assert.equal((await run('猫', { mode: 'sed', expression: 's/猫/【&】\\&\\\\\\n\\t/g' })).value, '【猫】&\\\n\t');
  assert.equal((await run('old/path', { mode: 'sed', expression: 's#old/path#new/path#g' })).value, 'new/path');
  assert.equal((await run('a/b', { mode: 'sed', expression: 's/a\\/b/c\\/d/g' })).value, 'c/d');
});
test('ゼロ幅一致でも絵文字を分断せず、無限ループしない', async () => {
  assert.equal((await run('😀', { query: '(?:)', replacement: '|', regex: true })).value, '|😀|');
  assert.equal((await run('a\nb\n', { mode: 'sed', expression: 's/$/!/g' })).value, 'a!\nb!\n');
});
test('不正な式・未対応フラグ・参照・POSIX文字クラスを明示して拒否する', async () => {
  for (const expression of ['s/a/b', 's/a/b/e', 's/a/b/gg', 's/a/b/2', 's//b/g', '4,2s/a/b/g', 's/a/\\1/', 's/[[:digit:]]/x/g']) {
    await assert.rejects(run('a', { mode: 'sed', expression }), undefined, expression);
  }
});
test('上限超過を部分実行せずに拒否する', async () => {
  await assert.rejects(run('猫'.repeat(10001), {}), /10000/);
  await assert.rejects(run('猫'.repeat(100), { replacement: '犬'.repeat(65536) }), /大きすぎ|5MB/);
});

test('置換候補には実際の位置の前後を含め、sedの行処理でも文書全体から周辺を取得する', async () => {
  const { changes } = await run('前の行\n今日は猫と散歩。\n後の行', { mode: 'sed', expression: '2s/猫/犬/' });
  assert.equal(changes[0].contextBefore, '前の行\n今日は');
  assert.equal(changes[0].contextAfter, 'と散歩。\n後の行');
  const multiple = await run('朝の猫と夜の猫', {});
  assert.equal(multiple.changes[0].contextBefore, '朝の');
  assert.equal(multiple.changes[1].contextBefore, '朝の猫と夜の');
});

test('長い行の周辺表示を省略しても絵文字の途中で切らない', async () => {
  const { changes } = await run('😀' + 'a'.repeat(79) + '猫' + 'b'.repeat(79) + '😀tail', {});
  assert.equal(changes[0].contextBefore, '😀' + 'a'.repeat(79));
  assert.equal(changes[0].contextAfter, 'b'.repeat(79) + '😀…');
});
