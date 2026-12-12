/**
 * A share as a percentage with two decimals, in the same locale as the
 * counts next to it.
 *
 * Counts go through `toLocaleString()` (the system's locale) while the
 * percentages used `toFixed(2)` (always "35.76"), so a Turkish or German
 * system showed "3.126" beside "35.76%" — a dot meaning a thousands
 * separator in one cell and a decimal point in the next. `Intl` with the
 * same default locale writes both the same way ("3.126", "%35,76").
 */
const FORMAT = new Intl.NumberFormat(undefined, {
  style: 'percent',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `ratio` is a fraction (0.3576 → "35.76%" in English). */
export function formatPercent(ratio: number): string {
  return FORMAT.format(ratio);
}
