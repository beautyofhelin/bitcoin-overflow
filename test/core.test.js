import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseBlock, countKinds, reweighBlock, classify, SCHEMES, KIND } from '../src/core.js';
import { hashOfHeader, SAMPLE } from '../src/data.js';

const GENESIS_HEX = '0100000000000000000000000000000000000000000000000000000000000000000000003ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a29ab5f49ffff001d1dac2b7c0101000000010000000000000000000000000000000000000000000000000000000000000000ffffffff4d04ffff001d0104455468652054696d65732030332f4a616e2f32303039204368616e63656c6c6f72206f6e206272696e6b206f66207365636f6e64206261696c6f757420666f722062616e6b73ffffffff0100f2052a01000000434104678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5fac00000000';
const genesis = new Uint8Array(Buffer.from(GENESIS_HEX, 'hex'));
const sampleBytes = new Uint8Array(readFileSync(new URL('../data/block-981459.bin', import.meta.url)));
const block = parseBlock(sampleBytes);
const two = (n) => Math.round(n * 100) / 100;
const ids = ['p521', 'shrincs', 'shrincs:max', 'shrincs-sl', 'falcon', 'mldsa', 'slhdsa'];
const figures = (b, keepLegacy) => ids.map((id) => {
  const [scheme, max] = id.split(':');
  return two(reweighBlock(b, scheme, { keepLegacy, max: !!max }).blocks);
});

test('genesis block: weight 1,140 and no scheme changes it', async () => {
  assert.equal(await hashOfHeader(genesis), '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f');
  const g = parseBlock(genesis);
  assert.equal(g.weight, 1140);
  for (const s of SCHEMES) {
    assert.equal(reweighBlock(g, s.id).weight, 1140);
    assert.equal(reweighBlock(g, s.id, { keepLegacy: true }).weight, 1140);
  }
});

test('block 981,459: hash, weight, whole file, input and output counts', async () => {
  assert.equal(await hashOfHeader(sampleBytes), SAMPLE.hash);
  assert.equal(block.weight, 3_980_256);
  assert.equal(block.overhead, 332);
  assert.equal(block.parsedBytes, 1_430_784);
  assert.equal(block.txs.length, 1650);
  assert.equal(block.inputCount, 8823);
  assert.equal(block.outputCount, 3758);
  assert.equal(reweighBlock(block, 'today').weight, 3_980_256);
});

test('every input lands in exactly one class', () => {
  const c = countKinds(block);
  assert.deepEqual(c, { p2wpkh: 3371, nested: 368, taproot: 1680, p2pkh: 3146, unchanged: 257, coinbase: 1 });
  assert.equal(c.p2wpkh + c.nested + c.taproot + c.p2pkh + c.unchanged, block.inputCount - c.coinbase);
});

test('published figures for block 981,459, legacy data moved to witness (default)', () => {
  assert.deepEqual(figures(block, false), [0.96, 1.82, 10.53, 13.02, 3.89, 8.54, 17.43]);
});

test('published figures for block 981,459, legacy signatures kept where they are', () => {
  assert.deepEqual(figures(block, true), [1.43, 3.24, 21.55, 26.78, 7.6, 17.36, 36.06]);
});

test('truncated or padded data is rejected', () => {
  assert.throws(() => parseBlock(sampleBytes.subarray(0, sampleBytes.length - 1)));
  const padded = new Uint8Array(genesis.length + 1);
  padded.set(genesis);
  assert.throws(() => parseBlock(padded));
});

test('unknown spends are left alone', () => {
  assert.equal(classify(new Uint8Array(0), [new Uint8Array(100), new Uint8Array(100)]).kind, KIND.UNCHANGED);
  assert.equal(classify(new Uint8Array([0x00, 0x51]), []).kind, KIND.UNCHANGED);
});

// Cross-check against an earlier Python version of the model. It counted one extra byte
// on every post-quantum signature and one extra witness count byte per input, both of
// which this version drops. Applying its rules to our parsed inputs must give its numbers.
export function earlierModel(b, sig, pk, extra, asWitness) {
  const item = (n) => (n < 0xfd ? 1 : 3) + n;
  let delta = 0;
  for (const tx of b.txs) {
    for (const i of tx.inputs) {
      if (i.kind === KIND.UNCHANGED) continue;
      const added = 1 + item(sig + extra) + item(pk);
      if (i.kind === KIND.TAPROOT) delta += added - item(i.sigLen);
      else if (i.kind === KIND.P2PKH) delta += (asWitness ? 1 : 4) * added - 4 * (item(i.sigLen) + item(i.pkLen));
      else delta += added - item(i.sigLen) - item(i.pkLen);
    }
  }
  return two((b.weight + delta) / 4_000_000);
}
export const EARLIER = [[131, 66, 0], [548, 48, 1], [4615, 48, 1], [5777, 48, 1], [666, 897, 1], [2420, 1312, 1], [7856, 32, 1]];

test('earlier model, block 981,459, both legacy rules', () => {
  assert.deepEqual(EARLIER.map((s) => earlierModel(block, ...s, false)), [1.43, 3.24, 21.55, 26.78, 7.61, 17.37, 36.06]);
  assert.deepEqual(EARLIER.map((s) => earlierModel(block, ...s, true)), [0.96, 1.82, 10.53, 13.02, 3.9, 8.54, 17.44]);
});

// Other blocks are not committed. Set BLOCK_DIR to a folder holding <height>.bin files.
const others = {
  981453: [2526, 3993125, [5685, 348, 531, 1549, 461], [1.3, 2.58, 15.56, 19.26, 5.68, 12.59, 25.85]],
  981452: [3123, 3992780, [6117, 180, 918, 1072, 322], [1.28, 2.43, 14.13, 17.47, 5.22, 11.46, 23.4]],
  981451: [2850, 3993693, [7843, 400, 382, 730, 259], [1.27, 2.43, 14.17, 17.53, 5.23, 11.49, 23.48]],
  981460: [3403, 3993990, [6614, 349, 434, 227, 452], [1.2, 2.03, 10.48, 12.89, 4.04, 8.55, 17.17]],
};
for (const [height, [txs, weight, kinds, row]] of Object.entries(others)) {
  const path = process.env.BLOCK_DIR && `${process.env.BLOCK_DIR}/${height}.bin`;
  test(`block ${height} matches the earlier model`, { skip: !(path && existsSync(path)) && 'set BLOCK_DIR' }, () => {
    const b = parseBlock(new Uint8Array(readFileSync(path)));
    const c = countKinds(b);
    assert.equal(b.txs.length, txs);
    assert.equal(b.weight, weight);
    assert.deepEqual([c.p2wpkh, c.nested, c.taproot, c.p2pkh, c.unchanged], kinds);
    assert.deepEqual(EARLIER.map((s) => earlierModel(b, ...s, false)), row);
  });
}
