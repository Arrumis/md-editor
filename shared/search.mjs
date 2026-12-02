export function createSearchExpression(query, options) {
  if (typeof query !== 'string' || query.length > 512) throw new Error('検索文字は512文字以内で指定してください。');
  if (!query) return null;
  let pattern = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (options.wholeWord) pattern = `(?<![\\p{L}\\p{N}_])(?:${pattern})(?![\\p{L}\\p{N}_])`;
  try { return new RegExp(pattern, options.caseSensitive ? 'gu' : 'giu'); }
  catch { throw new Error('正規表現の書き方を確認してください。'); }
}

export function searchText(text, query, options, limit = 2000) {
  const expression = createSearchExpression(query, options);
  if (!expression) return [];
  const matches = [];
  let line = 1;
  let lineStart = 0;
  let scanned = 0;
  let match;
  while (matches.length < limit && (match = expression.exec(text))) {
    for (let index = scanned; index < match.index; index++) {
      if (text[index] === '\n') { line++; lineStart = index + 1; }
    }
    scanned = match.index;
    const end = text.indexOf('\n', match.index);
    matches.push({ from: match.index, to: match.index + match[0].length, line, column: match.index - lineStart + 1, preview: text.slice(lineStart, end < 0 ? text.length : end).slice(0, 200) });
    if (!match[0].length) expression.lastIndex += (text.codePointAt(expression.lastIndex) || 0) > 0xffff ? 2 : 1;
  }
  return matches;
}
