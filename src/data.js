// Fetches blocks from public APIs, with a second source and a saved sample as backup.
import { parseBlock } from './core.js';

export const SOURCES = [
  { name: 'mempool.space', api: 'https://mempool.space/api' },
  { name: 'blockstream.info', api: 'https://blockstream.info/api' },
];

export const SAMPLE = {
  height: 981459,
  hash: '00000000000000000000011a50612e0d1499ef97f2b8f1f5e9cba0db955e3e2e',
  file: './data/block-981459.bin',
};

export class HeightError extends Error {}

export function readHeight(text) {
  const clean = String(text).replace(/[\s,]/g, '');
  if (!/^\d{1,8}$/.test(clean)) throw new HeightError('A block height is a whole number, like ' + SAMPLE.height + '.');
  return Number(clean);
}

export async function hashOfHeader(bytes) {
  const once = await crypto.subtle.digest('SHA-256', bytes.subarray(0, 80));
  const twice = new Uint8Array(await crypto.subtle.digest('SHA-256', once));
  return [...twice].reverse().map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function get(fetcher, url, type, timeout) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeout);
  try {
    const res = await fetcher(url, { signal: abort.signal });
    if (!res.ok) throw Object.assign(new Error(url + ' answered ' + res.status), { status: res.status });
    return type === 'bytes' ? new Uint8Array(await res.arrayBuffer()) : (await res.text()).trim();
  } finally {
    clearTimeout(timer);
  }
}

async function fromSource(source, height, fetcher, timeout) {
  const wanted = height ?? Number(await get(fetcher, source.api + '/blocks/tip/height', 'text', timeout));
  if (!Number.isInteger(wanted)) throw new Error('Bad tip height');
  const hash = await get(fetcher, source.api + '/block-height/' + wanted, 'text', timeout);
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('Bad block hash');
  const bytes = await get(fetcher, source.api + '/block/' + hash + '/raw', 'bytes', timeout * 3);
  if ((await hashOfHeader(bytes)) !== hash) throw new Error('Block header does not match its hash');
  return { height: wanted, hash, bytes, source: source.name, sample: false };
}

export async function loadSample(fetcher, url = SAMPLE.file) {
  const bytes = await get(fetcher, url, 'bytes', 30000);
  if ((await hashOfHeader(bytes)) !== SAMPLE.hash) throw new Error('Saved sample is damaged');
  return { height: SAMPLE.height, hash: SAMPLE.hash, bytes, source: 'saved sample', sample: true };
}

// height = null means the latest block. The sample is only used when the caller allows it,
// so asking for one height never silently shows another.
export async function fetchBlock(height, { fetcher = (...a) => fetch(...a), timeout = 8000, allowSample = true, sampleUrl } = {}) {
  const errors = [];
  for (const source of SOURCES) {
    try {
      return await fromSource(source, height, fetcher, timeout);
    } catch (error) {
      errors.push(error);
    }
  }
  if (height !== null && errors.some((e) => e.status === 404)) {
    let tip = null;
    for (const source of SOURCES) {
      try {
        tip = Number(await get(fetcher, source.api + '/blocks/tip/height', 'text', timeout));
        break;
      } catch { /* try the next source */ }
    }
    if (tip !== null && height > tip) throw new HeightError('Block ' + height + ' is not mined yet. Latest is ' + tip + '.');
  }
  if (!allowSample) throw new Error('Could not load that block from mempool.space or blockstream.info.');
  return loadSample(fetcher, sampleUrl);
}

export { parseBlock };
