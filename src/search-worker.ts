import { searchText } from '../shared/search.mjs';

self.onmessage = (event) => {
  const { query, options, documents } = event.data;
  try {
    const results = [];
    for (const document of documents) {
      const matches = searchText(document.text, query, options, 2000 - results.length);
      results.push(...matches.map((match) => ({ ...match, documentId: document.id, name: document.name })));
      if (results.length >= 2000) break;
    }
    self.postMessage({ results });
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
};
