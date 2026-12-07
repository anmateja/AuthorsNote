import type { JSONContent } from '@tiptap/core';
import { compareDocs } from './compare';

// A heavily revised long document can take seconds to compare, so it's done here, away from the interface.
self.onmessage = ({ data }: MessageEvent<{ older: JSONContent; newer: JSONContent }>) => {
  self.postMessage(compareDocs(data.older, data.newer));
};
