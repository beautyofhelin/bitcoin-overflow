import { SCHEMES, reweighBlock, countKinds } from './core.js';
import { fetchBlock, readHeight, loadSample, HeightError, parseBlock } from './data.js';
import { createStage } from './draw.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const two = (n) => (n < 0.005 ? '<0.01' : n.toFixed(2));
const stage = createStage($('stage'));
const params = new URLSearchParams(location.search);
const state = {
  scheme: SCHEMES.some((s) => s.id === params.get('sig')) ? params.get('sig') : 'today',
  keep: params.get('keep') === '1',
  view: null, // { block, height, hash, source, sample }
  pinned: params.has('block'), // keep this height in the link
};

let worker = null;
try {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
} catch { /* old browser: parse on the page */ }
const waiting = new Map();
let jobs = 0;
if (worker) {
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) job.reject(new Error(data.error));
    else job.resolve(data.block);
  };
  worker.onerror = () => {
    worker = null;
    for (const job of waiting.values()) job.resolve(parseBlock(job.bytes));
    waiting.clear();
  };
}
function parse(bytes) {
  if (!worker) return Promise.resolve(parseBlock(bytes));
  return new Promise((resolve, reject) => {
    const id = ++jobs;
    waiting.set(id, { resolve, reject, bytes });
    worker.postMessage({ id, bytes });
  });
}

for (const s of SCHEMES) {
  const label = document.createElement('label');
  label.className = 'chip';
  label.innerHTML = '<input type="radio" name="sig"><span></span>';
  label.querySelector('input').value = s.id;
  label.querySelector('input').checked = s.id === state.scheme;
  label.querySelector('span').textContent = s.name;
  $('schemes').append(label);
}
$('keep').checked = state.keep;

const lines = {
  p521: (n) => (n < 1
    ? 'Smaller than today, because old-style data moves into the cheaper witness slot. Heads up: P-521 is not quantum-proof.'
    : 'Barely chunkier. Heads up though: P-521 is not quantum-proof.'),
  'shrincs-sl': () => 'SHRINCS when the wallet lost count and has to use the big backup signature.',
  falcon: () => 'Small signature, big key. NIST has not published its standard yet.',
  mldsa: () => 'The NIST lattice one. Big signature and a big key.',
  slhdsa: () => 'Tiny key, huge signature. The heaviest one here.',
};

function render(animate) {
  const view = state.view;
  if (!view) return;
  const { block } = view;
  const scheme = SCHEMES.find((s) => s.id === state.scheme);
  const options = { keepLegacy: state.keep };
  const now = reweighBlock(block, state.scheme, options);
  const worst = scheme.sigMax ? reweighBlock(block, state.scheme, { ...options, max: true }) : null;
  const max = worst && worst.weight > now.weight ? worst : null;
  const height = fmt(view.height);

  $('kicker').textContent = 'block ' + height + (scheme.sig ? ' with ' + scheme.name + ' signatures' : ', as it got mined');
  $('big').textContent = max ? two(now.blocks) + '–' + two(max.blocks) : two(now.blocks);
  $('big').parentElement.classList.toggle('hot', !!scheme.sig && now.blocks > 1);
  $('big').parentElement.classList.toggle('range', !!max);
  $('unit').textContent = !max && two(now.blocks) === '1.00' ? 'block' : 'blocks';
  $('line').textContent = state.scheme === 'today'
    ? fmt(block.txs.length) + ' transactions, packed tight. Now imagine every basic signature going post-quantum.'
    : state.scheme === 'shrincs' && max
      ? 'Same transactions. ' + two(now.blocks) + ' is the best case (smallest sig), ' + two(max.blocks) + ' is the worst stateful one.'
      : lines[state.scheme]?.(now.blocks) ?? 'Nothing to swap in this block.';
  $('swap').textContent = scheme.sig ? 'back to today' : 'swap in post-quantum sigs';
  $('swap').disabled = false;
  $('ghostkey').hidden = !max;

  stage.show({ old: block.txs.map((t) => t.weight), now: now.weights, max: max?.weights, overhead: block.overhead }, animate);
  $('stage').setAttribute('aria-label', 'Block ' + height + ': ' + $('big').textContent + ' blocks with ' + scheme.name + '. Tiles are transactions, sized by weight.');
  $('probe').textContent = 'each tile is one transaction. tap one.';
  view.current = now;

  bars(block, options);
  const url = new URL(location.href);
  url.search = '';
  if (state.pinned) url.searchParams.set('block', view.height);
  if (scheme.sig) url.searchParams.set('sig', scheme.id);
  if (state.keep) url.searchParams.set('keep', '1');
  history.replaceState(null, '', url);
}

function bars(block, options) {
  const rows = SCHEMES.map((s) => ({
    s,
    min: reweighBlock(block, s.id, options).blocks,
    max: s.sigMax ? reweighBlock(block, s.id, { ...options, max: true }).blocks : null,
  }));
  const top = Math.max(...rows.map((r) => r.max ?? r.min));
  const focused = document.activeElement?.dataset?.scheme;
  $('bars').replaceChildren(...rows.map(({ s, min, max }) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.scheme = s.id;
    button.setAttribute('aria-pressed', String(s.id === state.scheme));
    button.innerHTML = '<span class="name"></span><span class="num"></span><span class="note"></span><span class="track" aria-hidden="true"><b></b><em></em></span>';
    button.querySelector('.name').textContent = s.name;
    button.querySelector('.note').textContent = s.note;
    button.querySelector('.num').textContent = max ? two(min) + '–' + two(max) : two(min);
    button.querySelector('b').style.width = (min / top) * 100 + '%';
    button.querySelector('em').style.width = max ? ((max - min) / top) * 100 + '%' : '0';
    button.onclick = () => pick(s.id);
    li.append(button);
    return li;
  }));
  if (focused) $('bars').querySelector('[data-scheme="' + focused + '"]').focus({ preventScroll: true });
}

function describe() {
  const view = state.view;
  const { block } = view;
  const when = new Date(block.time * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  $('facts').textContent = 'block ' + fmt(view.height) + ' · ' + when + ' UTC · ' + fmt(block.txs.length) + ' tx · ' + fmt(block.weight) + ' WU · from ' + view.source;
  $('source').textContent = 'block hash: ' + view.hash;
  $('mempool').href = 'https://mempool.space/block/' + view.hash;
  $('mempool').textContent = 'check block ' + fmt(view.height) + ' on mempool.space';
  $('sample').hidden = !view.sample;
  $('sample').textContent = view.sample
    ? "Couldn't reach mempool.space or blockstream.info, so this is a SAVED SAMPLE, not the latest block: height " + view.height + ', hash ' + view.hash
    : '';
  $('height').placeholder = view.height;
  const c = countKinds(block);
  $('countcap').textContent = 'inputs in block ' + fmt(view.height);
  $('counts').replaceChildren(...[
    ['P2WPKH (swapped)', c.p2wpkh], ['nested P2WPKH (swapped)', c.nested], ['Taproot key path (swapped)', c.taproot],
    ['legacy P2PKH (swapped)', c.p2pkh], ['multisig, scripts, other (unchanged)', c.unchanged], ['coinbase (unchanged)', c.coinbase],
    ['total', block.inputCount],
  ].map(([name, n]) => {
    const row = document.createElement('tr');
    const th = document.createElement('th');
    const td = document.createElement('td');
    th.scope = 'row';
    th.textContent = name;
    td.textContent = fmt(n);
    row.append(th, td);
    return row;
  }));
}

let request = 0;
async function load(height, pin = height !== null) {
  const mine = ++request;
  $('status').textContent = '';
  if (state.view) $('kicker').textContent = 'grabbing ' + (height === null ? 'the latest block' : 'block ' + fmt(height)) + '…';
  try {
    let got;
    try {
      got = await fetchBlock(height, { allowSample: !state.view });
    } catch (error) {
      if (state.view) throw error;
      // First visit with a bad height in the link: say so and show the latest.
      $('status').textContent = error.message;
      pin = false;
      got = await fetchBlock(null).catch(() => loadSample((...a) => fetch(...a)));
    }
    const block = await parse(got.bytes);
    if (mine !== request) return;
    state.pinned = pin && !got.sample;
    if (got.sample && height !== null && height !== got.height) {
      $('status').textContent = "Couldn't load block " + height + ', showing the saved sample instead.';
    }
    state.view = { ...got, bytes: null, block };
    describe();
    render(false);
  } catch (error) {
    if (mine !== request) return;
    $('status').textContent = error.message;
    if (state.view) render(false);
    else {
      $('kicker').textContent = 'no block to show';
      $('line').textContent = 'Nothing loaded, so nothing to draw. Reload to try again.';
    }
  }
}

function pick(id) {
  state.scheme = id;
  $('schemes').querySelector('[value="' + id + '"]').checked = true;
  render(true);
}

$('schemes').addEventListener('change', (e) => pick(e.target.value));
$('swap').addEventListener('click', () => pick(state.scheme === 'today' ? 'shrincs' : 'today'));
$('keep').addEventListener('change', (e) => {
  state.keep = e.target.checked;
  render(true);
});
$('latest').addEventListener('click', () => load(null));
for (const [id, step] of [['older', -1], ['newer', 1]]) {
  $(id).addEventListener('click', () => {
    if (!state.view || state.view.height + step < 0) return;
    load(state.view.height + step);
  });
}
$('goto').addEventListener('submit', (e) => {
  e.preventDefault();
  try {
    const height = readHeight($('height').value);
    $('height').value = '';
    load(height);
  } catch (error) {
    if (!(error instanceof HeightError)) throw error;
    $('status').textContent = error.message;
  }
});
$('stage').addEventListener('pointerdown', probe);
$('stage').addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') probe(e); });
function probe(e) {
  const i = stage.hit(e.offsetX, e.offsetY);
  if (i === null || !state.view) return;
  const tx = state.view.block.txs[i];
  const now = state.view.current.weights[i];
  $('probe').textContent = 'tx #' + (i + 1) + (i ? ' · ' + tx.inputs.length + (tx.inputs.length === 1 ? ' input' : ' inputs') : ' · coinbase')
    + ' · ' + fmt(tx.weight) + (now === tx.weight ? ' WU' : ' → ' + fmt(now) + ' WU');
}

let start = null;
if (state.pinned) {
  try {
    start = readHeight(params.get('block'));
  } catch (error) {
    $('status').textContent = error.message;
    state.pinned = false;
  }
}
load(start);
