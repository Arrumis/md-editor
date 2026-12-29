interface DocumentInfo {
  id: string;
  path: string | null;
  name: string;
  text: string;
  kind: 'markdown' | 'text';
  bom: boolean;
  eol: string;
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

interface AppSettings {
  fullWidthMarkdown: boolean;
  vimMode: boolean;
  lastTabAction: 'new' | 'exit';
  allowMultiple: boolean;
  autoSaveEnabled: boolean;
  autoSaveMinutes: number;
  autoSaveBytes: number;
  backupEnabled: boolean;
  wrapMode: 'window' | 'columns' | 'none';
  wrapColumns: number;
}

interface SearchResult {
  from: number; to: number; line: number; column: number; preview: string;
  name: string; documentId?: string; filePath?: string; version?: string;
}

interface Window {
  desktop: {
    initial(): Promise<Result<DocumentInfo[]>>;
    open(): Promise<Result<DocumentInfo[]>>;
    nextLaunch(): Promise<Result<DocumentInfo[] | null>>;
    listenLaunches(): void;
    drop(files: File[]): Promise<Result<DocumentInfo[]>>;
    save(id: string, text: string, saveAs: boolean, automatic?: boolean): Promise<Result<DocumentInfo | null>>;
    readSettings(): Promise<Result<AppSettings>>;
    openWith(action: 'status' | 'register' | 'remove' | 'defaults'): Promise<Result<{ registered: boolean; path: string }>>;
    copyText(text: string): Promise<Result<null>>;
    writeSettings(settings: AppSettings): Promise<Result<AppSettings>>;
    print(id: string, html: string, mode: 'pdf' | 'printer'): Promise<Result<{ path?: string; printed?: boolean } | null>>;
    chooseSearchFolder(): Promise<Result<string | null>>;
    searchFolder(request: { query: string; options: { regex: boolean; caseSensitive: boolean; wholeWord: boolean }; pattern: string; recursive: boolean }): Promise<Result<{ directory: string; results: SearchResult[]; files: number; skipped: number; truncated: boolean; canceled?: boolean }>>;
    cancelSearch(): Promise<Result<void>>;
    openSearchFile(filePath: string): Promise<Result<DocumentInfo>>;
    newDocument(kind: 'markdown' | 'text'): Promise<Result<DocumentInfo>>;
    confirmChanges(id: string): Promise<Result<'save' | 'discard' | 'cancel'>>;
    closeDocument(id: string): Promise<Result<void>>;
    close(): Promise<Result<void>>;
    image(id: string, source: string): Promise<Result<string>>;
    onCommand(callback: (command: string) => void): () => void;
  };
}
