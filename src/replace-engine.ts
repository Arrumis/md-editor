export interface ReplacementRequest {
  mode: 'text' | 'sed'; query: string; replacement: string;
  regex: boolean; caseSensitive: boolean; expression: string; extended: boolean;
}
export interface ReplacementChange { from: number; to: number; insert: string; before: string; line: number; contextBefore: string; contextAfter: string; }
export interface ReplacementDocument { id: string; name: string; text: string; surface?: 'rich' | 'source'; }
export interface ReplacementPlan extends ReplacementDocument { changes: ReplacementChange[]; }

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The BRE subset keeps unescaped parentheses literal, as in sed without -E.
function basicPattern(pattern: string) {
  let result = ''; let bracket = false;
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === '\\' && index + 1 < pattern.length) {
      const next = pattern[++index];
      result += !bracket && '()+?{}|'.includes(next) ? next : `\\${next}`;
    } else {
      if (char === '[') bracket = true;
      else if (char === ']') bracket = false;
      result += !bracket && '()+?{}|'.includes(char) ? `\\${char}` : char;
    }
  }
  return result;
}

export function parseSubstitution(input: string, extended = false) {
  const command = input.trim().replace(/^:/, '');
  const start = /^(?:(%|\$|[1-9]\d*)(?:,(\$|[1-9]\d*))?)?s([^\w\s\\])/.exec(command);
  if (!start) throw new Error('置換式は s/検索/置換/g の形で入力してください。行範囲は 2,5s/検索/置換/g のように指定できます。');
  if (start[1] === '%' && start[2]) throw new Error('行範囲を確認してください。');
  const delimiter = start[3];
  let position = start[0].length;
  const read = () => {
    let value = '';
    while (position < command.length) {
      const char = command[position++];
      if (char === delimiter) return value;
      if (char === '\\' && position < command.length) value += char + command[position++];
      else value += char;
    }
    throw new Error('置換式の区切り記号が足りません。例 s/猫/犬/g');
  };
  const rawPattern = read(); const replacement = read();
  const flags = command.slice(position);
  if (!/^(?!.*(.).*\1)[giI]*$/.test(flags) || /i.*I|I.*i/.test(flags)) throw new Error('使えるフラグは g（各行の全件）と i（大小文字を区別しない）です。');
  if (!rawPattern) throw new Error('検索する正規表現を指定してください。');
  // Escaped delimiters are literal characters, even when the delimiter is a regex metacharacter.
  const pattern = rawPattern.replace(new RegExp(`\\\\${escapeRegex(delimiter)}`, 'g'), () => escapeRegex(delimiter));
  return { pattern: extended ? pattern : basicPattern(pattern), replacement, delimiter, global: flags.includes('g'), insensitive: /[iI]/.test(flags), first: start[1] || '%', last: start[2] || start[1] || '%' };
}

function expandSed(template: string, match: RegExpExecArray, delimiter: string) {
  return template.replace(/\\([\s\S])|&/g, (token, escaped: string | undefined) => {
    if (escaped === undefined) return match[0];
    if (/^[1-9]$/.test(escaped)) {
      if (Number(escaped) >= match.length) throw new Error(`参照先のグループ \\${escaped} がありません。`);
      return match[Number(escaped)] || '';
    }
    if (escaped === 'n') return '\n';
    if (escaped === 't') return '\t';
    if (escaped === '\\' || escaped === '&' || escaped === delimiter) return escaped;
    throw new Error(`置換文字の \\${escaped} は未対応です。`);
  });
}

function expandRegex(template: string, match: RegExpExecArray) {
  return template.replace(/\$\$|\$&|\$([1-9]\d?)/g, (token, group: string | undefined) => {
    if (token === '$$') return '$';
    if (token === '$&') return match[0];
    if (Number(group) >= match.length) throw new Error(`参照先のグループ $${group} がありません。`);
    return match[Number(group)] || '';
  });
}

export function planReplacements(documents: ReplacementDocument[], request: ReplacementRequest): ReplacementPlan[] {
  if (request.query.length > 512 || request.expression.length > 2048 || request.replacement.length > 65536) throw new Error('置換条件が長すぎます。検索は512文字、置換式は2048文字までです。');
  const sed = request.mode === 'sed' ? parseSubstitution(request.expression, request.extended) : undefined;
  const pattern = sed?.pattern ?? (request.regex ? request.query : escapeRegex(request.query));
  if (!pattern) throw new Error('検索する文字を入力してください。');
  if (/\[\[:[a-z]+:\]\]/i.test(pattern)) throw new Error('POSIX文字クラスは未対応です。[0-9] などで指定してください。');
  let expression: RegExp;
  try { expression = new RegExp(pattern, `gmu${sed ? (sed.insensitive ? 'i' : '') : (request.caseSensitive ? '' : 'i')}`); }
  catch { throw new Error('正規表現の書き方を確認してください。BREでは \\(…\\)、拡張では (…) がグループです。'); }
  let count = 0;
  return documents.map((document) => {
    const changes: ReplacementChange[] = [];
    let outputLength = document.text.length;
    const collect = (text: string, offset: number, line: number, global: boolean) => {
      expression.lastIndex = 0;
      let match: RegExpExecArray | null; let scanned = 0;
      while ((match = expression.exec(text))) {
        for (let index = scanned; index < match.index; index++) if (text[index] === '\n') line++;
        scanned = match.index;
        const insert = sed ? expandSed(sed.replacement, match, sed.delimiter) : request.regex ? expandRegex(request.replacement, match) : request.replacement;
        outputLength += insert.length - match[0].length;
        if (outputLength > 5 * 1024 * 1024) throw new Error('置換後の文書が大きすぎます。条件を絞ってください。');
        if (++count > 10000) throw new Error('置換候補が10000件を超えました。条件や対象を絞ってください。文書は変更していません。');
        const from = offset + match.index; const to = from + match[0].length;
        let contextStart = Math.max(0, from - 80); let contextEnd = Math.min(document.text.length, to + 80);
        if (contextStart > 0 && /[\uDC00-\uDFFF]/.test(document.text[contextStart])) contextStart--;
        if (contextEnd < document.text.length && /[\uDC00-\uDFFF]/.test(document.text[contextEnd])) contextEnd++;
        changes.push({ from, to, insert, before: match[0], line,
          contextBefore: (contextStart > 0 ? '…' : '') + document.text.slice(contextStart, from),
          contextAfter: document.text.slice(to, contextEnd) + (contextEnd < document.text.length ? '…' : ''),
        });
        if (!global) break;
        if (!match[0].length) expression.lastIndex += (text.codePointAt(expression.lastIndex) || 0) > 0xffff ? 2 : 1;
      }
    };
    if (sed) {
      const lines = document.text.split('\n');
      const lineCount = lines.length - (document.text.endsWith('\n') ? 1 : 0);
      const address = (value: string, fallback: number) => value === '%' ? fallback : value === '$' ? lineCount : Number(value);
      const first = address(sed.first, 1); const last = address(sed.last, lineCount);
      if (first > last) throw new Error('開始行は終了行以下にしてください。');
      let offset = 0;
      for (let index = 0; index < lineCount; index++) {
        if (index + 1 >= first && index + 1 <= last) collect(lines[index], offset, index + 1, sed.global);
        offset += lines[index].length + 1;
      }
    } else collect(document.text, 0, 1, true);
    let offset = 0; const parts: string[] = [];
    for (const change of changes) { parts.push(document.text.slice(offset, change.from), change.insert); offset = change.to; }
    parts.push(document.text.slice(offset));
    if (new TextEncoder().encode(parts.join('')).length > 5 * 1024 * 1024) throw new Error('置換後の文書が5MBを超えます。条件を絞ってください。');
    return { ...document, changes };
  });
}
