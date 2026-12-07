import type { JSONContent } from '@tiptap/core';
import { alignDrafts, type AlignOptions } from './align';

// Two heavily revised long drafts can take seconds to match, so it's done here, away from the interface.
self.onmessage = ({ data }: MessageEvent<{ base: JSONContent[]; other: JSONContent[]; options: AlignOptions }>) => {
  self.postMessage(alignDrafts(data.base, data.other, data.options));
};
