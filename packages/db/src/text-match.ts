/**
 * Case-insensitive matching for text a person typed into a search box or
 * the Advanced Table Search.
 *
 * SQLite's LIKE folds case for ASCII letters only, so `'%istanbul%'` misses
 * "İstanbul", `'%москва%'` misses "Москва" and `'%école%'` misses "École" —
 * the content of every UI language except Chinese, Korean and Hindi has
 * letters like these. GLOB with one character class per letter (`[мМ]`)
 * matches them, but scans about four times slower than LIKE, so it only runs
 * behind a LIKE that has already narrowed the rows: the LIKE pattern keeps
 * each letter whose case partners are all ASCII and puts the one-character
 * wildcard `_` where they are not. A term without such a letter needs no
 * GLOB at all and costs what it cost before.
 *
 * The term is matched literally: `%`, `_`, `*`, `?` and `[` mean themselves.
 */

export type TextMatchMode = 'contains' | 'starts_with' | 'ends_with';

/** The escape character the LIKE patterns use (no backslash, to keep the
 *  SQL literal free of escaping rules of its own). */
const LIKE_ESCAPE = '!';

function isAscii(ch: string): boolean {
  return (ch.codePointAt(0) ?? 0) < 128;
}

/**
 * `ch` and the single characters it maps to in either case — by the default
 * rules and by the Turkish/Azerbaijani ones, where dotted İ and dotless ı
 * pair up differently. Both, because the site's language need not be the
 * UI's. Mappings to more than one character (ß → SS) are left out: a
 * character class can hold only single characters.
 */
function caseVariants(ch: string): string[] {
  const out = new Set<string>([ch]);
  for (const v of [
    ch.toLowerCase(),
    ch.toUpperCase(),
    ch.toLocaleLowerCase('tr'),
    ch.toLocaleUpperCase('tr'),
  ]) {
    if ([...v].length === 1) out.add(v);
  }
  return [...out];
}

export interface TextMatchPatterns {
  /** LIKE pattern, to be used with `ESCAPE '!'`. */
  like: string;
  /** GLOB pattern to confirm the LIKE's candidates, or null when the LIKE
   *  alone is exact. */
  glob: string | null;
  /** Whether the LIKE pattern narrows anything: false when every character
   *  of the term became `_` (an all-Cyrillic term, say), so the LIKE would
   *  pass nearly every row and only add a scan in front of the GLOB. */
  likeNarrows: boolean;
}

export function textMatchPatterns(term: string, mode: TextMatchMode): TextMatchPatterns {
  let like = '';
  let glob = '';
  let needsGlob = false;
  let likeNarrows = false;
  for (const ch of term) {
    const variants = caseVariants(ch);
    if (variants.length > 1 && variants.some((v) => !isAscii(v))) {
      // LIKE can't fold this letter: let it through as any one character
      // and leave the decision to the GLOB class.
      like += '_';
      glob += `[${variants.join('')}]`;
      needsGlob = true;
      continue;
    }
    like += ch === '%' || ch === '_' || ch === LIKE_ESCAPE ? LIKE_ESCAPE + ch : ch;
    likeNarrows = true;
    // Variants here are letters, never `]`, `^` or `-`, so the class
    // needs no escaping of its own.
    if (variants.length > 1) glob += `[${variants.join('')}]`;
    else glob += ch === '*' || ch === '?' || ch === '[' ? `[${ch}]` : ch;
  }
  const lead = mode === 'starts_with' ? '' : '%';
  const tail = mode === 'ends_with' ? '' : '%';
  return {
    like: lead + like + tail,
    glob: needsGlob
      ? (mode === 'starts_with' ? '' : '*') + glob + (mode === 'ends_with' ? '' : '*')
      : null,
    likeNarrows,
  };
}

/**
 * SQL that is true when column expression `col` matches `term` in `mode`,
 * case-insensitively in any script. Pushes its parameters onto `args` in
 * the order they appear in the returned SQL. `col` is interpolated, so it
 * must be a trusted column expression, never input.
 */
export function textMatchSql(
  col: string,
  term: string,
  mode: TextMatchMode,
  args: (string | number)[],
): string {
  const { like, glob, likeNarrows } = textMatchPatterns(term, mode);
  if (glob === null) {
    args.push(like);
    return `${col} LIKE ? ESCAPE '${LIKE_ESCAPE}'`;
  }
  if (!likeNarrows) {
    args.push(glob);
    return `${col} GLOB ?`;
  }
  args.push(like, glob);
  return `(${col} LIKE ? ESCAPE '${LIKE_ESCAPE}' AND ${col} GLOB ?)`;
}

/** {@link textMatchSql} for an expression that is costly to evaluate: one
 *  exact test, so the expression is computed once per row, not twice. */
function singleTestSql(expr: string, term: string, mode: TextMatchMode, args: (string | number)[]): string {
  const { like, glob } = textMatchPatterns(term, mode);
  if (glob === null) {
    args.push(like);
    return `${expr} LIKE ? ESCAPE '${LIKE_ESCAPE}'`;
  }
  args.push(glob);
  return `${expr} GLOB ?`;
}

/** Name of the SQL function {@link readableUrl} is registered under, on
 *  every ProjectDb connection. */
export const READABLE_URL_FN = 'fc_url_readable';

const ESCAPE_RUN = /(?:%[0-9A-Fa-f]{2})+/g;

/**
 * A stored URL the way a person reads it: percent-escapes decoded
 * (`/%D0%BC%D0%BE…` → `/мо…`, `%C5%9Fehir` → `şehir`). A run of escapes
 * that is not valid UTF-8 is left as it was. Non-strings pass through.
 */
export function readableUrl(url: unknown): unknown {
  if (typeof url !== 'string' || !url.includes('%')) return url;
  return url.replace(ESCAPE_RUN, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** Whether a stored (normalised) URL carries `ch` only percent-escaped:
 *  the space, control characters and everything outside ASCII. */
function storedEscaped(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return cp <= 32 || cp > 126;
}

/**
 * LIKE pattern (`ESCAPE '!'`) a stored URL must match to possibly hold
 * `term` in readable form — a superset test that runs natively, so the
 * JS decoding behind it only sees real candidates.
 *
 * Each run of escaped characters in the term becomes the escapes the URL
 * would carry (`ş` → `%C5%9F`); where a character's case partners differ
 * in a hex digit (`м` %D0%BC, `М` %D0%9C) that digit becomes `_`. LIKE
 * already ignores the case of the hex letters. A character with a partner
 * stored unescaped (Turkish `İ` ↔ `i`) ends the run, and the ASCII parts of
 * the term are left to the exact test. Null when nothing of the term is
 * escaped in a stored URL.
 */
function escapedSkeleton(term: string): string | null {
  const runs: string[] = [];
  let run = '';
  const endRun = (): void => {
    if (run) runs.push(run);
    run = '';
  };
  for (const ch of term) {
    if (!storedEscaped(ch)) {
      endRun();
      continue;
    }
    const variants = caseVariants(ch);
    if (variants.some((v) => !storedEscaped(v))) {
      endRun();
      continue;
    }
    let encoded: string[];
    try {
      encoded = variants.map((v) => encodeURIComponent(v).toUpperCase());
    } catch {
      endRun(); // a lone surrogate has no UTF-8 form
      continue;
    }
    const first = encoded[0]!;
    if (encoded.some((e) => e.length !== first.length)) {
      endRun();
      continue;
    }
    for (let i = 0; i < first.length; i++) {
      const c = first[i]!;
      if (encoded.some((e) => e[i] !== c)) run += '_';
      else run += c === '%' ? `${LIKE_ESCAPE}%` : c;
    }
  }
  endRun();
  return runs.length > 0 ? `%${runs.join('%')}%` : null;
}

/**
 * {@link textMatchSql} for a column holding URLs. Stored URLs are
 * percent-encoded, so "москва" or "şehir" never appear in them literally:
 * a term with such characters is matched against the URL's readable form.
 * Decoding runs in JS (~2 µs a row), so it only sees rows that already
 * passed a native LIKE on the escaped form ({@link escapedSkeleton}), plus
 * any URL stored with a raw non-ASCII character. An ASCII term costs
 * exactly what {@link textMatchSql} costs.
 */
export function urlMatchSql(
  col: string,
  term: string,
  mode: TextMatchMode,
  args: (string | number)[],
): string {
  if (![...term].some(storedEscaped)) {
    return textMatchSql(col, term, mode, args);
  }
  const skeleton = escapedSkeleton(term);
  // `[^!-~]`: any character outside printable ASCII — an unnormalised URL
  // holding the text unescaped.
  const rawText = `${col} GLOB '*[^!-~]*'`;
  let candidate: string;
  if (skeleton !== null) {
    args.push(skeleton);
    candidate = `(${col} LIKE ? ESCAPE '${LIKE_ESCAPE}' OR ${rawText})`;
  } else {
    candidate = `(instr(${col}, '%') > 0 OR ${rawText})`;
  }
  const exact = singleTestSql(`${READABLE_URL_FN}(${col})`, term, mode, args);
  return `(${candidate} AND ${exact})`;
}
