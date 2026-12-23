// Numbers and times, written as the design prototype writes them.
const p2 = (n: number) => String(n).padStart(2, "0");
const md = (d: Date) => `${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const hm = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

export const fmt = (n: number) => n.toLocaleString("en-US");
export const ymd = (d: Date) => `${d.getFullYear()}-${md(d)}`;
export const when = (d: Date) => `${md(d)} ${hm(d)}`;

const STORED =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * The instant a stored time names. CPersona reads a time without an offset as
 * UTC, and so does this. Null when the text is not such a time.
 */
export function parseStored(ts: string | null | undefined): Date | null {
  const m = ts ? STORED.exec(ts.trim()) : null;
  if (!m) return null;
  const [, y, mo, d, h = "0", mi = "0", s = "0", frac = "", zone] = m;
  let t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s, +`${frac}000`.slice(0, 3));
  if (zone && zone.toUpperCase() !== "Z") {
    const sign = zone[0] === "-" ? -1 : 1;
    const digits = zone.slice(1).replace(":", "");
    t -= sign * (+digits.slice(0, 2) * 60 + +digits.slice(2)) * 60000;
  }
  const date = new Date(t);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A stored time as month, day and time of day; the text itself when it is not one. */
export const whenStored = (ts: string) => {
  const d = parseStored(ts);
  return d ? when(d) : ts;
};

/** A stored time as its date; the text itself when it is not one. */
export const ymdStored = (ts: string) => {
  const d = parseStored(ts);
  return d ? ymd(d) : ts;
};
