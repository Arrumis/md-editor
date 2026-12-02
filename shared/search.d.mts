export interface SearchOptions { regex: boolean; caseSensitive: boolean; wholeWord: boolean; }
export interface TextMatch { from: number; to: number; line: number; column: number; preview: string; }
export function createSearchExpression(query: string, options: SearchOptions): RegExp | null;
export function searchText(text: string, query: string, options: SearchOptions, limit?: number): TextMatch[];
