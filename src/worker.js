// Parses off the main thread so the page stays smooth on phones.
import { parseBlock } from './core.js';

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ id: data.id, block: parseBlock(data.bytes) });
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};
