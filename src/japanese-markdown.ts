export const inputPreferences = { fullWidthMarkdown: true };

const asciiSymbols = (text: string) => text.replace(/[！-～]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0xfee0));

function inlineSyntax(text: string): string {
  return text
    .replace(/[￥¥＼]([\\`*_{}[\]()#+.!>|~:\-＃＊＿｀［］（）＋！＞｜～－])/g, (_match, symbol) => `\\${asciiSymbols(symbol)}`)
    .replace(/([！!])?[［「]([^\n［］「」]+)[］」]（([^\n（）]+)）/g, (_match, image, label, url) => `${image ? '!' : ''}[${label}](${asciiSymbols(url)})`)
    .replace(/＊＊([^＊\n]+)＊＊/g, '**$1**')
    .replace(/＿＿([^＿\n]+)＿＿/g, '__$1__')
    .replace(/～～([^～\n]+)～～/g, '~~$1~~')
    .replace(/＊([^＊\n]+)＊/g, '*$1*')
    .replace(/＿([^＿\n]+)＿/g, '_$1_');
}

function normalizeLine(line: string): string {
  const needsConversion = (prefix: string) => /[＃－＋＊ー＞０-９．）　]/.test(prefix);
  let normalized = line
    .replace(/^([ \t　]*)([＃#]{1,6})([ 　]+)/, (match, indent, marker) => needsConversion(match) ? `${indent.replace(/　/g, '  ')}${asciiSymbols(marker)} ` : match)
    .replace(/^([ \t　]*)([－＋＊ー・\-+*])([ 　]+)/, (match, indent, marker) => /[－＋＊ー・　]/.test(match) ? `${indent.replace(/　/g, '  ')}${asciiSymbols(marker).replace(/[ー・]/g, '-')} ` : match)
    .replace(/^([ \t　]*)([０-９\d]+)([．）.)])([ 　]+)/, (match, indent, number, marker) => needsConversion(match) ? `${indent.replace(/　/g, '  ')}${asciiSymbols(number + marker)} ` : match)
    .replace(/^([ \t　]*)([＞>](?:[ 　]*[＞>])*)([ 　]+)/, (match, indent, marker) => needsConversion(match) ? `${indent.replace(/　/g, '  ')}${asciiSymbols(marker).replace(/　/g, ' ')} ` : match)
    .replace(/^([ \t]*[-+*] )[［「]([ 　ｘＸxX]?)[］」](?:[ 　]+|$)/, (_match, prefix, checked) => `${prefix}[${/[ｘＸxX]/.test(checked) ? 'x' : ' '}] `);
  if (/^[ 　]*[|｜]/.test(normalized) && /[|｜][ 　]*$/.test(normalized)) {
    normalized = normalized.replace(/｜/g, '|').split('|').map((cell) => {
      if (/^[ 　:：\-－ー]+$/.test(cell)) return asciiSymbols(cell).replace(/ー/g, '-').replace(/　/g, ' ');
      return cell;
    }).join('|');
  }
  if (/^[ 　]*(?:[－ー][ 　]*){3,}$/.test(normalized)) normalized = asciiSymbols(normalized).replace(/ー/g, '-').replace(/　/g, ' ');
  // Convert code delimiters but keep the code itself verbatim.
  normalized = normalized.replace(/(?<![￥¥＼\\])｀([^｀\n]+)｀/g, '`$1`');
  return normalized.split(/((?<![￥¥＼\\])`+[^`]*`+|(?:[A-Za-zＡ-Ｚａ-ｚ][：:][\\¥￥＼]|[\\¥￥＼]{2})[^\s`]+)/g)
    .map((part, index) => index % 2 ? part : inlineSyntax(part)).join('');
}

/** Normalize only edited lines. Reading a file alone never calls this conversion. */
export function normalizeJapaneseMarkdown(text: string, fromLine = 0, toLine = Infinity, trailingSpaces = true): string {
  const lines = text.split('\n');
  let fence: { marker: string; length: number } | undefined;
  return lines.map((line, index) => {
    const edited = index >= fromLine && index <= toLine;
    const fenceMatch = /^([ \t　]*)([`｀~～]{3,})(.*)$/.exec(line);
    if (fenceMatch) {
      const marker = asciiSymbols(fenceMatch[2]);
      if (new Set(marker).size === 1) {
        const closes = fence && marker[0] === fence.marker && marker.length >= fence.length && !fenceMatch[3].trim();
        if (closes || !fence) {
          fence = closes ? undefined : { marker: marker[0], length: marker.length };
          return edited ? `${fenceMatch[1].replace(/　/g, '  ')}${marker}${asciiSymbols(fenceMatch[3])}` : line;
        }
      }
    }
    if (fence || !edited || /^(?: {4}|\t)/.test(line)) return line;
    let result = normalizeLine(line);
    if (trailingSpaces && index < lines.length - 1) {
      result = result.replace(/[ 　]{2,}$/, (spaces) => spaces.includes('　') ? '  ' : spaces);
    }
    return result;
  }).join('\n');
}
