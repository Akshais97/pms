const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Splits a comment into alternating plain text and @tags (odd entries are tags). A tag is the full name of
 * someone on the account, longest name first. Any other @word is one word, so the text after it stays plain.
 */
export function splitMentions(text: string, names: string[]): string[] {
  const known = names.filter(Boolean).sort((a, b) => b.length - a.length).map(escape);
  const person = known.length ? `(?:${known.join("|")})(?![\\p{L}\\p{N}])|` : "";
  const word = "[\\p{L}\\p{N}_-]+(?:\\.[\\p{L}\\p{N}_-]+)*";
  return text.split(new RegExp(`((?<![\\p{L}\\p{N}._-])@(?:${person}${word}))`, "giu"));
}
