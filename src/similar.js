/**
 * How alike two issue summaries are, for the duplicate check in create-stories.
 * Pure functions only (tested in test/duplicates.test.js).
 *
 * Developed by: Statotech Systems
 */
const STOP = new Set(['should', 'must', 'with', 'that', 'their', 'from', 'when', 'what', 'into', 'able', 'want', 'have', 'this', 'they', 'them', 'each', 'every', 'customer', 'customers', 'user', 'users', 'story']);
const stem = (w) => w.replace(/(ing|ed|es|s)$/, '');
export const sigWords = (t) =>
  String(t || '')
    .toLowerCase()
    .replace(/^[a-z]+-\d+:\s*/, '')
    .replace(/^as an? [^,]+, i want to\s*/, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOP.has(w))
    .map(stem);

/** How alike two summaries are: shared significant words over the shorter one. */
export function likeness(a, b) {
  const A = new Set(sigWords(a));
  const B = new Set(sigWords(b));
  const shared = [...A].filter((x) => B.has(x)).length;
  return { shared, score: shared / Math.max(1, Math.min(A.size, B.size)) };
}
