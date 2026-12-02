import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';

const parser = unified().use(remarkParse).use(remarkGfm);

interface SyntaxNode {
  type: string;
  value?: string;
  lang?: string | null;
  children?: SyntaxNode[];
}

const isLineBreak = (value: unknown): boolean => typeof value === 'string' && /^<br\s*\/?>$/i.test(value.trim());

export function semanticMarkdown(text: string): string {
  return JSON.stringify(parser.parse(text), (key, value) => {
    if (key === 'position') return undefined;
    if (value?.type === 'html' && isLineBreak(value.value)) return { ...value, value: '<br />' };
    return value;
  });
}

function containsUnsupportedSyntax(node: SyntaxNode): boolean {
  if (node.type === 'html' && !isLineBreak(node.value)) return true;
  if (node.type === 'code' && /^(mermaid|math)$/i.test(node.lang || '')) return true;
  if (node.type === 'text' && /^\s*\$\$/m.test(node.value || '')) return true;
  return node.children?.some(containsUnsupportedSyntax) ?? false;
}

export function needsSourceEditing(text: string): boolean {
  const hasFrontMatter = /^---[\t ]*\n[\s\S]*?\n---[\t ]*(?:\n|$)/.test(text);
  // Inspect parsed nodes so HTML examples inside code remain ordinary code.
  return hasFrontMatter || containsUnsupportedSyntax(parser.parse(text));
}
