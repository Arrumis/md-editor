const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { readDocument, saveDocument } = require('../electron/files.cjs');

async function fixture(name, bytes) {
  await fs.mkdir('test-results', { recursive: true });
  const directory = await fs.mkdtemp(path.join(path.resolve('test-results'), 'files-'));
  const filePath = path.join(directory, name);
  await fs.writeFile(filePath, bytes);
  return filePath;
}

test('未編集のMarkdownはBOMと混在する改行を含めバイト列を保持する', async () => {
  const original = Buffer.from('\uFEFF# 日本語\r\n\r\n- メモ\n');
  const filePath = await fixture('日本語 空白 📝.MD', original);
  const document = await readDocument(filePath);
  assert.equal(document.kind, 'markdown');
  await saveDocument(document, filePath, document.text, document.hash);
  assert.deepEqual(await fs.readFile(filePath), original);
});

test('編集して保存した文書はBOMとCRLFを保持する', async () => {
  const filePath = await fixture('編集.md', '\uFEFF# 見出し\r\n');
  const document = await readDocument(filePath);
  await saveDocument(document, filePath, '# 見出し\n\n日本語で追記\n', document.hash);
  assert.equal(await fs.readFile(filePath, 'utf8'), '\uFEFF# 見出し\r\n\r\n日本語で追記\r\n');
});

test('外部更新した文書の上書きを拒否して内容を保つ', async () => {
  const filePath = await fixture('競合.txt', '開いた内容');
  const document = await readDocument(filePath);
  await fs.writeFile(filePath, '外部で更新した内容');
  await assert.rejects(saveDocument(document, filePath, 'エディタで更新', document.hash), /外部で変更/);
  assert.equal(await fs.readFile(filePath, 'utf8'), '外部で更新した内容');
});

test('削除された文書を無断で作り直さない', async () => {
  const filePath = await fixture('削除済み.txt', '元の内容');
  const document = await readDocument(filePath);
  await fs.unlink(filePath);
  await assert.rejects(saveDocument(document, filePath, '新しい内容', document.hash), /見つかりません/);
});

test('UTF-8でないファイルとバイナリを拒否する', async () => {
  const sjis = await fixture('Shift_JIS.txt', Buffer.from([0x82, 0xa0]));
  await assert.rejects(readDocument(sjis), /UTF-8/);
  const binary = await fixture('binary.txt', Buffer.from([0, 1, 2]));
  await assert.rejects(readDocument(binary), /テキスト/);
});

test('新規保存で同じ名前のファイルが出現したら上書きしない', async () => {
  const filePath = await fixture('先に作られた.txt', '別の内容');
  const document = { text: '', bom: false, eol: '\n' };
  await assert.rejects(saveDocument(document, filePath, '新規の内容', null), /外部で変更/);
  assert.equal(await fs.readFile(filePath, 'utf8'), '別の内容');
});
