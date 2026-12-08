/** Normalizes text for search: removes accents (NFD, then drops combining marks U+0300–U+036F,
 * so "ñ" becomes "n" and "ü" becomes "u"), lowercases, collapses runs of whitespace into one
 * space and trims. The database search helpers apply the same steps; keep both in sync. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es-PE')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalizes a search query and splits it into words. A blank query yields no words. Call it
 * once per filter pass, not once per row. */
export function toSearchWords(query: string): string[] {
  const normalized = normalizeSearchText(query);
  return normalized ? normalized.split(' ') : [];
}

/** True when one of the fields contains every word, in any order, as literal text (`%` and `_`
 * are not wildcards). No words match everything. Each field is normalized at most once. */
export function matchesSearchWords(fields: readonly string[], words: readonly string[]): boolean {
  if (!words.length) return true;
  return fields.some((field) => {
    const value = normalizeSearchText(field);
    return words.every((word) => value.includes(word));
  });
}
