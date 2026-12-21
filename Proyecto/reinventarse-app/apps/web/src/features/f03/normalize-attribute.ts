const locale = "es-AR";

function normalizeWord(word: string): string {
  if (/^(?:xs|s|m|l|xl|xxl|xxxl|xxxxl)$/iu.test(word)) {
    return word.toLocaleUpperCase(locale);
  }
  if (word.toLocaleUpperCase(locale) === word) return word;
  if (/[a-záéíóúñü][A-ZÁÉÍÓÚÑÜ]/u.test(word)) return word;

  const lower = word.toLocaleLowerCase(locale);
  const first = Array.from(lower)[0];
  return first
    ? `${first.toLocaleUpperCase(locale)}${lower.slice(first.length)}`
    : lower;
}

/** Cleans spacing and casing while retaining acronyms and deliberate brand casing. */
export function normalizeInventoryAttribute(value: string): string {
  return value
    .trim()
    .replace(/\s+/gu, " ")
    .split(/(\s+|[/-])/u)
    .map((part) => (/^\s+$|^[/-]$/u.test(part) ? part : normalizeWord(part)))
    .join("");
}
