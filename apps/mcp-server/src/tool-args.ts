/**
 * Checks a tool call's arguments against the tool's own `inputSchema`.
 *
 * Clients do not enforce the schema, and what slipped through was worse than
 * an error: a mistyped argument name was ignored (so `export_csv` with
 * `categories` wrote every row), and a wrong type surfaced as "raw.trim is
 * not a function". Values that plainly encode the declared type are decoded,
 * since several clients send every value as a string.
 */

interface Schema {
  type?: string | string[];
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  additionalProperties?: boolean;
}

/** Page sizes are pulled into range instead of refused; asking for "as many
 *  as possible" with a huge limit is common and harmless. */
const PAGE_SIZE = /^(offset|.*limit)$/i;

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function matches(value: unknown, type: string): boolean {
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeOf(value) === type;
}

/** `raw` decoded as `type`, or undefined when it does not encode one. */
function decode(raw: string, type: string): unknown {
  const text = raw.trim();
  if (type === 'boolean') return text === 'true' ? true : text === 'false' ? false : undefined;
  if (type === 'integer' || type === 'number') {
    const n = text === '' ? NaN : Number(text);
    return matches(n, type) ? n : undefined;
  }
  if (type === 'array' || type === 'object' || type === 'null') {
    try {
      const parsed: unknown = JSON.parse(text);
      return matches(parsed, type) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function article(type: string): string {
  return /^[aio]/.test(type) ? `an ${type}` : `a ${type}`;
}

function check(value: unknown, schema: Schema, name: string, problems: string[]): unknown {
  const types = schema.type === undefined ? [] : [schema.type].flat();
  let out = value;
  const pageSize = PAGE_SIZE.test(name);
  if (pageSize && typeof out === 'number' && Number.isFinite(out)) out = Math.floor(out);
  if (types.length > 0 && !types.some((t) => matches(out, t))) {
    const decoded =
      typeof out === 'string'
        ? types.map((t) => decode(out as string, t)).find((v) => v !== undefined)
        : undefined;
    if (decoded === undefined) {
      problems.push(`\`${name}\` must be ${types.map(article).join(' or ')} (got ${typeOf(value)})`);
      return value;
    }
    out = decoded;
  }
  if (schema.enum && !schema.enum.includes(out)) {
    problems.push(`\`${name}\` must be one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')} (got ${JSON.stringify(out)})`);
    return out;
  }
  if (typeof out === 'number') {
    const { minimum: min = -Infinity, maximum: max = Infinity } = schema;
    if (pageSize) out = Math.min(max, Math.max(min, out));
    else if (out < min) problems.push(`\`${name}\` must be at least ${min} (got ${out})`);
    else if (out > max) problems.push(`\`${name}\` must be at most ${max} (got ${out})`);
  } else if (Array.isArray(out)) {
    if (schema.minItems !== undefined && out.length < schema.minItems) {
      problems.push(`\`${name}\` must not be empty`);
    }
    const { items } = schema;
    if (items) {
      const before = problems.length;
      const list: unknown[] = [];
      for (const [i, item] of out.entries()) {
        list.push(check(item, items, `${name}[${i}]`, problems));
        // A long list of the wrong thing needs one message, not thousands.
        if (problems.length > before) break;
      }
      if (problems.length === before) out = list;
    }
  } else if (typeOf(out) === 'object' && schema.properties) {
    out = checkObject(out as Record<string, unknown>, schema, `${name}.`, problems);
  }
  return out;
}

function checkObject(
  input: Record<string, unknown>,
  schema: Schema,
  prefix: string,
  problems: string[],
): Record<string, unknown> {
  const props = schema.properties ?? {};
  const required = schema.required ?? [];
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const prop = Object.hasOwn(props, key) ? props[key] : undefined;
    if (!prop) {
      out[key] = value;
      continue;
    }
    // Clients send null for "not given".
    if (value === undefined || (value === null && ![prop.type].flat().includes('null'))) continue;
    out[key] = check(value, prop, `${prefix}${key}`, problems);
  }
  for (const key of required) {
    if (!Object.hasOwn(out, key)) problems.push(`\`${prefix}${key}\` is required`);
  }
  return out;
}

/** The arguments with decoded values, or an error naming every bad one. */
export function checkToolArgs(
  inputSchema: Record<string, unknown>,
  args: unknown,
): Record<string, unknown> {
  const schema = inputSchema as Schema;
  if (args === undefined || args === null) args = {};
  if (typeOf(args) !== 'object') {
    throw new Error(`Invalid arguments: expected an object (got ${typeOf(args)}).`);
  }
  const input = args as Record<string, unknown>;
  // `set_crawl_config` takes the whole config; the desktop app checks it.
  if (schema.additionalProperties === true) return input;

  const problems: string[] = [];
  const names = Object.keys(schema.properties ?? {});
  // Some clients add a dummy argument to tools that take none.
  if (names.length > 0) {
    const unknown = Object.keys(input).filter((key) => !names.includes(key));
    if (unknown.length > 0) {
      problems.push(
        `unknown argument ${unknown.map((k) => `\`${k}\``).join(', ')} (this tool takes ${names.join(', ')})`,
      );
    }
  }
  const out = checkObject(input, schema, '', problems);
  if (problems.length > 0) throw new Error(`Invalid arguments: ${problems.join('; ')}.`);
  return out;
}
