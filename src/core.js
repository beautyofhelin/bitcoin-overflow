// Block parsing and re-weighing. The page, the worker and the tests all use this file.

export const BLOCK_LIMIT = 4_000_000;

export const KIND = { P2WPKH: 0, NESTED: 1, TAPROOT: 2, P2PKH: 3, UNCHANGED: 4 };

// Signature and public key sizes in bytes. Sources are listed in README.md.
export const SCHEMES = [
  { id: 'today', name: 'Today', note: 'the block as mined', pq: false },
  { id: 'p521', name: 'P-521', note: 'bigger curve, not quantum-proof', sig: 131, pk: 66, pq: false },
  { id: 'shrincs', name: 'SHRINCS', note: 'stateful: 548 to 4,615 B', sig: 548, sigMax: 4615, pk: 48, pq: true },
  { id: 'shrincs-sl', name: 'SHRINCS fallback', note: 'stateless: 5,777 B', sig: 5777, pk: 48, pq: true },
  { id: 'falcon', name: 'Falcon-512', note: 'NIST standard not out yet', sig: 666, pk: 897, pq: true },
  { id: 'mldsa', name: 'ML-DSA-44', note: 'FIPS 204', sig: 2420, pk: 1312, pq: true },
  { id: 'slhdsa', name: 'SLH-DSA-128s', note: 'FIPS 205', sig: 7856, pk: 32, pq: true },
];

export const compactSize = (n) => (n < 0xfd ? 1 : n <= 0xffff ? 3 : n <= 0xffffffff ? 5 : 9);
const witnessItem = (n) => compactSize(n) + n;
// Bytes needed to push n bytes of data inside a script.
const scriptPush = (n) => n + (n <= 75 ? 1 : n <= 255 ? 2 : n <= 0xffff ? 3 : 5);

const isSig = (b) => b.length > 8 && b.length <= 73 && b[0] === 0x30;
const isPub = (b) => (b.length === 33 && (b[0] === 2 || b[0] === 3)) || (b.length === 65 && b[0] === 4);

function readPushes(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    const op = s[i++];
    let n;
    if (op === 0) n = 0;
    else if (op <= 75) n = op;
    else if (op === 76) n = s[i++];
    else if (op === 77) { n = s[i] | (s[i + 1] << 8); i += 2; }
    else return null;
    if (i + n > s.length) return null;
    out.push(s.subarray(i, i + n));
    i += n;
  }
  return out;
}

// Recognise the four single-signature spend types by their shape.
export function classify(script, witness) {
  const w = witness;
  const twoKey = w.length === 2 && isSig(w[0]) && (w[1].length === 33 || w[1].length === 65);
  if (script.length === 0 && twoKey) return { kind: KIND.P2WPKH, sigLen: w[0].length, pkLen: w[1].length };
  if (script[0] === 0x16 && script[1] === 0x00 && script[2] === 0x14 && twoKey) {
    return { kind: KIND.NESTED, sigLen: w[0].length, pkLen: w[1].length };
  }
  if (script.length === 0 && w.length === 1 && (w[0].length === 64 || w[0].length === 65)) {
    return { kind: KIND.TAPROOT, sigLen: w[0].length, pkLen: 0 };
  }
  if (w.length === 0 && script.length > 0) {
    const p = readPushes(script);
    if (p && p.length === 2 && isSig(p[0]) && isPub(p[1])) {
      return { kind: KIND.P2PKH, sigLen: p[0].length, pkLen: p[1].length, scriptLen: script.length };
    }
  }
  return { kind: KIND.UNCHANGED };
}

export function parseBlock(bytes) {
  let pos = 0;
  const take = (n) => {
    if (n < 0 || pos + n > bytes.length) throw new Error('Block data ends early');
    const out = bytes.subarray(pos, pos + n);
    pos += n;
    return out;
  };
  const uint = (n) => take(n).reduce((v, b, i) => v + b * 256 ** i, 0);
  const varint = () => {
    const first = uint(1);
    return first < 0xfd ? first : uint(first === 0xfd ? 2 : first === 0xfe ? 4 : 8);
  };

  const header = take(80);
  const time = header[68] + header[69] * 256 + header[70] * 65536 + header[71] * 16777216;
  const count = varint();
  const txs = [];
  let inputCount = 0;
  let outputCount = 0;
  for (let t = 0; t < count; t++) {
    const start = pos;
    take(4);
    const segwit = bytes[pos] === 0 && bytes[pos + 1] === 1;
    if (segwit) take(2);
    const nin = varint();
    const scripts = [];
    for (let i = 0; i < nin; i++) {
      take(36);
      scripts.push(take(varint()));
      take(4);
    }
    const nout = varint();
    for (let i = 0; i < nout; i++) {
      take(8);
      take(varint());
    }
    let witnessBytes = 0;
    const witnesses = scripts.map(() => []);
    if (segwit) {
      const from = pos;
      for (let i = 0; i < nin; i++) {
        const items = varint();
        for (let k = 0; k < items; k++) witnesses[i].push(take(varint()));
      }
      witnessBytes = pos - from + 2; // plus marker and flag
    }
    take(4);
    const total = pos - start;
    // The coinbase (first transaction) is never changed.
    const inputs = scripts.map((s, i) => (t === 0 ? { kind: KIND.UNCHANGED, coinbase: true } : classify(s, witnesses[i])));
    txs.push({ weight: (total - witnessBytes) * 4 + witnessBytes, segwit, inputs });
    inputCount += nin;
    outputCount += nout;
  }
  if (pos !== bytes.length) throw new Error('Unexpected bytes after the last transaction');
  const overhead = 4 * (80 + compactSize(count));
  const weight = txs.reduce((sum, tx) => sum + tx.weight, overhead);
  return { time, size: bytes.length, parsedBytes: pos, weight, overhead, txs, inputCount, outputCount };
}

export function countKinds(block) {
  const counts = [0, 0, 0, 0, 0];
  let coinbase = 0;
  for (const tx of block.txs) {
    for (const input of tx.inputs) {
      if (input.coinbase) coinbase++;
      else counts[input.kind]++;
    }
  }
  return { p2wpkh: counts[0], nested: counts[1], taproot: counts[2], p2pkh: counts[3], unchanged: counts[4], coinbase };
}

// New weight of one transaction if its single-signature inputs used { sig, pk }.
export function reweighTx(tx, sig, pk, keepLegacy) {
  const newWitness = witnessItem(sig) + witnessItem(pk);
  let weight = tx.weight;
  let movedToWitness = 0;
  for (const input of tx.inputs) {
    if (input.kind === KIND.UNCHANGED) continue;
    if (input.kind === KIND.P2WPKH || input.kind === KIND.NESTED) {
      weight += newWitness - witnessItem(input.sigLen) - witnessItem(input.pkLen);
    } else if (input.kind === KIND.TAPROOT) {
      weight += newWitness - witnessItem(input.sigLen);
    } else {
      const oldBytes = input.scriptLen + compactSize(input.scriptLen);
      if (keepLegacy) {
        const script = scriptPush(sig) + scriptPush(pk);
        weight += 4 * (script + compactSize(script) - oldBytes);
      } else {
        // scriptSig becomes empty (one length byte left), data moves to the witness.
        weight += newWitness - 4 * (oldBytes - 1);
        movedToWitness++;
      }
    }
  }
  // A transaction that had no witness needs the marker, flag and one count byte per input.
  if (movedToWitness && !tx.segwit) weight += 2 + tx.inputs.length;
  return weight;
}

export function reweighBlock(block, schemeId, { keepLegacy = false, max = false } = {}) {
  const scheme = SCHEMES.find((s) => s.id === schemeId);
  if (!scheme) throw new Error('Unknown scheme: ' + schemeId);
  const weights = new Array(block.txs.length);
  let weight = block.overhead;
  for (let i = 0; i < block.txs.length; i++) {
    const tx = block.txs[i];
    weights[i] = scheme.sig ? reweighTx(tx, max && scheme.sigMax ? scheme.sigMax : scheme.sig, scheme.pk, keepLegacy) : tx.weight;
    weight += weights[i];
  }
  return { weights, weight, blocks: weight / BLOCK_LIMIT };
}
