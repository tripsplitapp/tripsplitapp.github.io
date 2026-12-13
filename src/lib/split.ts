/** Split `total` cents in proportion to whole-number weights (e.g. nights stayed).
 * Uses largest remainder so the shares add up exactly; ties go to the earlier person. */
export function splitWeighted(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!weights.length || sum <= 0 || weights.some((w) => w < 0 || !Number.isFinite(w))) throw new Error("Each person needs at least one night, and nights can't be negative");
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) { if (left <= 0) break; out[i] += 1; left -= 1; }
  return out;
}

/** Nights between two ISO dates (at least 1). */
export function tripNights(start: string, end: string): number {
  const n = Math.round((Date.parse(end + "T12:00:00Z") - Date.parse(start + "T12:00:00Z")) / 86400000);
  return Math.max(1, n || 0);
}
