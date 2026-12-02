import { planReplacements } from './replace-engine';

self.onmessage = (event) => {
  try { self.postMessage({ plans: planReplacements(event.data.documents, event.data.request) }); }
  catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
};
