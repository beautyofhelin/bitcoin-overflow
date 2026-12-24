# Bitcoin Overflow

Take a real Bitcoin block. Swap the signatures for post-quantum ones. Watch it spill.

**Try it: [beautyofhelin.github.io/bitcoin-overflow](https://beautyofhelin.github.io/bitcoin-overflow/)**

![Block 981,459 with ML-DSA-44 signatures spilling into more blocks](docs/screenshot.png)

## What is this

Everyone keeps saying post-quantum signatures are big. I wanted to see how big on an actual block, not on a chart.

The page grabs a recent block, reads every byte of it in your browser, and draws each transaction as a tile. Pick a signature type and the tiles get fat. Whatever doesn't fit in 4,000,000 weight units spills into the next square.

Block 981,459 (24 December 2026), with the default rule:

| signatures | blocks needed |
|---|---|
| today | 1.00 |
| P-521 (not quantum-proof) | 0.96 |
| SHRINCS, stateful | 1.82 to 10.53 |
| SHRINCS, stateless fallback | 13.02 |
| Falcon-512 | 3.89 |
| ML-DSA-44 | 8.54 |
| SLH-DSA-SHA2-128s | 17.43 |

It's a size estimate. None of these signatures are active on Bitcoin.

## How to use it

Hit the orange button, or pick a signature. You can step to older or newer blocks, type a height, and tap a tile to see one transaction grow. The "keep legacy signatures where they sit today" switch changes one rule (below). Links like `?block=981459&sig=shrincs` open that exact view.

Run it locally, no install and no build:

    python3 -m http.server 8080

Then open http://localhost:8080. Opening `index.html` straight from disk won't work, browsers block that.

## The math

    block weight = 4 × (80 + tx count bytes) + sum of tx weights
    tx weight    = 4 × non-witness bytes + witness bytes      (BIP 141)
    blocks       = block weight ÷ 4,000,000

Four input types get swapped. They're recognised by their shape, without looking up the coin being spent:

| input | what changes |
|---|---|
| P2WPKH and nested P2WPKH | signature and key in the witness are replaced |
| Taproot key path | signature is replaced and a key is added, since the old output key isn't post-quantum |
| legacy P2PKH | signature and key leave scriptSig and go to the witness |

Everything else (multisig, P2WSH, Taproot script path, inscriptions, coinbase) stays exactly as it is.

**The legacy rule.** Today, legacy signatures pay full weight. New post-quantum spends would come from a new witness-style output type: [BIP 360](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki) puts them in the witness, and the [Waystone](https://delvingbitcoin.org/t/waystone-bitcoin-cryptography-upgrade-proposal/3789) post notes that non-SegWit outputs can't have witness data at all. So by default the page assumes those coins have moved. Flip the switch to keep them at full weight. For 981,459 that gives: P-521 1.43, SHRINCS 3.24 to 21.55, fallback 26.78, Falcon 7.60, ML-DSA 17.36, SLH-DSA 36.06.

## Sizes and sources

| scheme | signature (bytes) | public key (bytes) | source |
|---|---|---|---|
| P-521 Schnorr | 131 | 66 | [Waystone](https://delvingbitcoin.org/t/waystone-bitcoin-cryptography-upgrade-proposal/3789), [Hashstone](https://delvingbitcoin.org/t/hashstone-hashcover-p-521/3835) |
| SHRINCS stateful | 548 to 4,615 | 48 | [BIP 363, open PR #2407](https://github.com/bitcoin/bips/pull/2407) |
| SHRINCS stateless | 5,777 | 48 | same |
| Falcon-512 | 666 | 897 | [Falcon specification](https://falcon-sign.info/falcon.pdf) |
| ML-DSA-44 | 2,420 | 1,312 | [FIPS 204](https://doi.org/10.6028/NIST.FIPS.204) |
| SLH-DSA-SHA2-128s | 7,856 | 32 | [FIPS 205](https://doi.org/10.6028/NIST.FIPS.205) |

Status as of 24 December 2026: BIP 360 is a draft. BIP 363 is an open pull request. Waystone and Hashstone are competing proposals that can still change. The NIST standard based on Falcon (FN-DSA) isn't published yet, so the Falcon numbers come from the Falcon spec.

SHRINCS stateful is a range on purpose. 548 bytes is the floor. The real size depends on how the key was set up and how many times it has signed, and a wallet that loses count has to use the 5,777-byte fallback.

Block data: [mempool.space](https://mempool.space), with [blockstream.info](https://blockstream.info) as backup. The page checks the block header against its hash. If both are down you get block 981,459 from `data/`, clearly labelled as a saved sample.

## Limits

- Not counted: the leaf script and control block a P2MR spend carries (at least 33 bytes more per input, plus 32 per tree level), key-type prefix bytes (Waystone puts one on every public key), hybrid double signatures, bigger outputs.
- Signature-checking limits are ignored. Only weight counts.
- Multisig and script spends aren't swapped. So for the post-quantum options the real number would likely be higher.
- "Blocks" is total weight divided by the limit. Miners can't split a transaction across two blocks.
- One block is one block. The mix of input types changes, so the numbers move a lot from block to block.

## Related work

Go read these too:

- [bitcoin-pq-squeeze](https://github.com/PyXMR2025/bitcoin-pq-squeeze), a measurement study of post-quantum signatures and block capacity ([discussion](https://delvingbitcoin.org/t/the-squeezing-effect-of-post-quantum-signatures-on-bitcoin-block-capacity))
- [Post-quantum signature sizes and Bitcoin blockspace](https://defi-due-diligence.com/blog/post-quantum-signature-sizes-bitcoin-blockspace/), tables from published sizes
- [mogged.hashcover.space](https://mogged.hashcover.space), transaction weights measured on a test network
- [Bitcoin quantum-safety calculator](https://www.josephkearney.co.uk/bitcoin-quantum-safety/) by Joseph Kearney, on how long a migration would take

## Tests

Needs Node 20 or newer, nothing to install:

    node --test

They check the genesis block, block 981,459 byte for byte, the published figures, and what happens when the data sources fail. Four extra cross-checks against other blocks (981,451, 981,452, 981,453, 981,460) run if you save their raw bytes as `<height>.bin` in a folder and set `BLOCK_DIR` to it.

## Contact

Found a mistake in the math? Tell me: beautyofhelin@gmail.com

MIT licence. Fonts: Big Shoulders Display and IBM Plex, under the SIL Open Font License.
