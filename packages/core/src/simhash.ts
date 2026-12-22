/**
 * Charikar 64-bit SimHash for near-duplicate page detection.
 *
 * Pipeline:
 *   1. Lowercase the body text, split on word boundary, drop very short tokens.
 *   2. Build 3-shingles ("a b c") so similar paragraphs with re-ordered
 *      sentences still collide; bag-of-words is too loose for SEO content.
 *   3. Hash each shingle with FNV-1a (64-bit).
 *   4. For every bit position, accumulate `+freq` if the bit is 1 in the
 *      shingle hash, `-freq` if 0.
 *   5. Final SimHash bit = sign of the accumulator.
 *
 * Two pages within a hamming distance of ~3 over 64 bits are near-identical
 * copies. SimHash is not a similarity percentage: two posts sharing 96% of
 * their wording measured ~15 bits apart. The same shingle set therefore
 * also feeds a MinHash signature (see shared-types/minhash.ts), which is
 * what the similarity-based near-duplicate pass compares.
 *
 * Cost: ~5–10 ms on a 1 MB page (htmlparser2 already gave us trimmed text).
 * The body text itself is NOT stored in the database — only the hash.
 *
 * The 64-bit math runs on pairs of 32-bit numbers. BigInt allocates on every
 * step, which made this the most expensive part of parsing an ordinary page;
 * the pairs are about three times faster. The hashes are stored in project
 * files and compared across crawls, so they must stay bit-for-bit what the
 * BigInt version produced (tests/perf-audit-fixes.test.ts holds a reference).
 */
import { computeMinHash } from '@freecrawl/shared-types';

// FNV-1a 64-bit offset basis 0xcbf29ce484222325, split into halves. The prime
// is 0x100000001b3 = 2^40 + 0x1b3.
const FNV_OFFSET_HI = 0xcbf29ce4;
const FNV_OFFSET_LO = 0x84222325;
const FNV_PRIME_LO = 0x1b3;

/** FNV-1a over the UTF-16 code units; writes the hash to `out` as [high, low]. */
function fnv1a64(input: string, out: Uint32Array): void {
  let hi = FNV_OFFSET_HI;
  let lo = FNV_OFFSET_LO;
  for (let i = 0; i < input.length; i++) {
    lo = (lo ^ input.charCodeAt(i)) >>> 0;
    // hash * 0x1b3, low half in 16-bit steps so the carry stays exact …
    const p0 = (lo & 0xffff) * FNV_PRIME_LO;
    const p1 = (lo >>> 16) * FNV_PRIME_LO + (p0 >>> 16);
    // … plus hash * 2^40, which reaches only the high half, as `lo << 8`.
    hi = (Math.imul(hi, FNV_PRIME_LO) + (p1 >>> 16) + (lo << 8)) >>> 0;
    lo = (((p1 & 0xffff) << 16) | (p0 & 0xffff)) >>> 0;
  }
  out[0] = hi;
  out[1] = lo;
}

/** Hex helper — pads to 16 chars (64 bits) so DB rows are fixed-width. */
function toHex64(hi: number, lo: number): string {
  return (hi >>> 0).toString(16).padStart(8, '0') + (lo >>> 0).toString(16).padStart(8, '0');
}

const SHINGLE_SIZE = 3;
const MIN_TOKEN_LEN = 2;

/**
 * Tokenizer: lowercase + split on non-word boundary, drop tokens shorter
 * than MIN_TOKEN_LEN. We don't strip stopwords — for near-duplicate
 * detection their presence/absence is signal, not noise.
 */
function tokenize(text: string): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= MIN_TOKEN_LEN);
}

/**
 * Compute SimHash + exact content hash for a chunk of body text.
 * Returns null fingerprint when the page has no usable content (so the
 * caller stores NULL in the DB and the URL is excluded from clustering).
 */
export function computeContentFingerprint(text: string): {
  simhash: string | null;
  contentHash: string | null;
  minhash: Uint8Array | null;
} {
  if (!text || text.length < 50) {
    return { simhash: null, contentHash: null, minhash: null };
  }

  const tokens = tokenize(text);
  if (tokens.length < SHINGLE_SIZE) {
    return { simhash: null, contentHash: null, minhash: null };
  }

  // Aggregate shingle frequencies first — duplicate shingles within the
  // same document shouldn't multiply their own influence linearly.
  const shingleFreq = new Map<string, number>();
  for (let i = 0; i <= tokens.length - SHINGLE_SIZE; i++) {
    const shingle = tokens[i] + ' ' + tokens[i + 1] + ' ' + tokens[i + 2];
    shingleFreq.set(shingle, (shingleFreq.get(shingle) ?? 0) + 1);
  }

  // 64 signed accumulators, one per bit position.
  const v = new Int32Array(64);
  const hash = new Uint32Array(2);
  for (const [shingle, freq] of shingleFreq) {
    fnv1a64(shingle, hash);
    const hi = hash[0]!;
    const lo = hash[1]!;
    // Use Math.log to dampen frequency dominance — a banner that repeats
    // 100× shouldn't drown out the body 1000× more than a single mention.
    const weight = 1 + Math.floor(Math.log2(freq + 1));
    for (let bit = 0; bit < 32; bit++) {
      v[bit]! += (lo >>> bit) & 1 ? weight : -weight;
      v[bit + 32]! += (hi >>> bit) & 1 ? weight : -weight;
    }
  }

  let simHi = 0;
  let simLo = 0;
  for (let bit = 0; bit < 32; bit++) {
    if (v[bit]! > 0) simLo |= 1 << bit;
    if (v[bit + 32]! > 0) simHi |= 1 << bit;
  }

  // Exact content hash — same FNV-1a but over the full token stream so
  // identical body text always collides regardless of shingle order.
  // Cheap, deterministic, no native deps.
  fnv1a64(tokens.join(' '), hash);

  return {
    simhash: toHex64(simHi, simLo),
    contentHash: toHex64(hash[0]!, hash[1]!),
    minhash: computeMinHash(shingleFreq.keys()),
  };
}

/** Hamming distance between two 64-bit hex strings. */
export function hammingDistance(aHex: string, bHex: string): number {
  if (aHex.length !== 16 || bHex.length !== 16) return 64;
  const a = BigInt('0x' + aHex);
  const b = BigInt('0x' + bHex);
  let x = a ^ b;
  let count = 0;
  while (x !== 0n) {
    count += Number(x & 1n);
    x >>= 1n;
  }
  return count;
}

/** Split a 64-bit hex SimHash into 4 16-bit bands for LSH bucketing. */
export function simhashBands(hex: string): [string, string, string, string] {
  return [hex.slice(0, 4), hex.slice(4, 8), hex.slice(8, 12), hex.slice(12, 16)];
}
