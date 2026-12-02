/**
 * Case folding for "does this text contain what was typed" checks in the
 * renderer. Length-preserving, so an index found in the folded text is the
 * same index in the original — the View Source highlighter slices the
 * original text at it.
 *
 * Plain `toLowerCase()` is not: Turkish "İ" (U+0130, the only character in
 * Unicode whose lower case is longer) becomes "i" plus a combining dot. So
 * "istanbul" never matched "İstanbul", and every highlight after an "İ"
 * landed one character early. Folding all four Turkish/Azerbaijani i-forms
 * (i I İ ı) to "i" keeps the length and lets them find each other whatever
 * the UI language. Greek final sigma folds to σ for the same reason.
 */

const DOTTED_CAPITAL_I = String.fromCodePoint(0x130);
const DOTLESS_SMALL_I = String.fromCodePoint(0x131);
const FINAL_SIGMA = String.fromCodePoint(0x3c2);
const SIGMA = String.fromCodePoint(0x3c3);
const TURKISH_I = new RegExp(`[${DOTTED_CAPITAL_I}${DOTLESS_SMALL_I}]`, 'g');

export function foldForSearch(text: string): string {
  return text.replace(TURKISH_I, 'i').toLowerCase().replaceAll(FINAL_SIGMA, SIGMA);
}
