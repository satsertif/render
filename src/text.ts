const placeholderPattern = /\{\{([^{}]+)\}\}/g;

const lowercaseWords = new Set(["bin", "binti", "van", "de", "der", "di", "al"]);

/** Replaces `{{key}}` placeholders in `text` using `values`, throwing if a key is missing. */
export function fillPlaceholders(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(placeholderPattern, (match, name: string) => {
    const key = name.trim();
    if (!key) return match;
    const value = Object.hasOwn(values, key) ? values[key] : undefined;
    if (value === undefined) throw new Error(`No value for {{${key}}}`);
    return value;
  });
}

/** Formats `text` in title case while keeping common particles lowercase after the first word. */
export function defaultTitleCase(text: string): string {
  const shouting = text === text.toUpperCase();
  let seenWord = false;
  return text
    .split(/([\s,]+)/)
    .map((word) => {
      if (word === "" || /^[\s,]+$/.test(word)) return word;
      const isFirst = !seenWord;
      seenWord = true;
      const lower = word.toLowerCase();
      if (!isFirst && lowercaseWords.has(lower)) return lower;
      if (/^\p{Lu}[^\p{Ll}]*\p{Ll}[^\p{Lu}]*\p{Lu}|^\p{Lu}\p{Ll}+\.?$/u.test(word)) return word;
      if (!shouting && word.length <= 4 && word === word.toUpperCase() && /\p{L}/u.test(word)) return word;
      return lower.replace(/(^|[-.])(\p{L})/gu, (_, boundary: string, letter: string) => boundary + letter.toUpperCase());
    })
    .join("");
}
