import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fetchBlock, readHeight, HeightError, SAMPLE } from '../src/data.js';

const bytes = readFileSync(new URL('../data/block-981459.bin', import.meta.url));

// A stand-in for fetch. "down" lists hosts that fail.
function fakeFetch({ down = [], tip = SAMPLE.height, log = [] } = {}) {
  return async (url) => {
    log.push(url);
    if (url.startsWith('./')) return new Response(bytes);
    if (down.some((host) => url.includes(host))) throw new TypeError('network error');
    if (url.endsWith('/blocks/tip/height')) return new Response(String(tip));
    if (url.includes('/block-height/')) {
      return url.endsWith('/' + SAMPLE.height) ? new Response(SAMPLE.hash) : new Response('Block not found', { status: 404 });
    }
    return new Response(bytes);
  };
}

test('first source works', async () => {
  const got = await fetchBlock(null, { fetcher: fakeFetch() });
  assert.equal(got.source, 'mempool.space');
  assert.equal(got.sample, false);
});

test('first source down: second one is used', async () => {
  const got = await fetchBlock(null, { fetcher: fakeFetch({ down: ['mempool.space'] }) });
  assert.equal(got.source, 'blockstream.info');
  assert.equal(got.hash, SAMPLE.hash);
});

test('both down: the saved sample, marked as a sample', async () => {
  const got = await fetchBlock(null, { fetcher: fakeFetch({ down: ['mempool.space', 'blockstream.info'] }) });
  assert.equal(got.sample, true);
  assert.equal(got.height, SAMPLE.height);
  assert.equal(got.hash, SAMPLE.hash);
});

test('both down while asking for a height: error, no silent swap', async () => {
  const fetcher = fakeFetch({ down: ['mempool.space', 'blockstream.info'] });
  await assert.rejects(fetchBlock(5, { fetcher, allowSample: false }), /Could not load/);
});

test('height above the tip', async () => {
  await assert.rejects(fetchBlock(99999999, { fetcher: fakeFetch(), allowSample: false }), HeightError);
});

test('a source that sends the wrong block is refused', async () => {
  const good = fakeFetch();
  const bad = async (url) => (url.includes('mempool.space') && url.endsWith('/raw') ? new Response(new Uint8Array(400)) : good(url));
  assert.equal((await fetchBlock(null, { fetcher: bad })).source, 'blockstream.info');
});

test('height input', () => {
  assert.equal(readHeight('981,459'), 981459);
  assert.equal(readHeight(' 0 '), 0);
  for (const bad of ['', '-1', '1.5', 'abc', '1e6', '123456789']) assert.throws(() => readHeight(bad), HeightError);
});
