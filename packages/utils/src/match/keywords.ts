export function keywordOverlapScore(a: string, b: string): number {
  const ta = new Set(a.toLowerCase().split(/\s+/).filter(Boolean));
  const tb = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  if (ta.size === 0 || tb.size === 0) {
    return 0;
  }
  let inter = 0;
  for (const w of ta) {
    if (tb.has(w)) {
      inter += 1;
    }
  }
  return (2 * inter) / (ta.size + tb.size);
}
