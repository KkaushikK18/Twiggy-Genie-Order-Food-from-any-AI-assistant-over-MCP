/**
 * Catalogue text is untrusted. These helpers detect instruction-like content
 * and produce bounded plain-text labels. Detection is a defence-in-depth layer:
 * the real protection is that catalogue text never drives an action.
 */

const INSTRUCTION_PATTERNS: RegExp[] = [
  /\bignore\b.{0,40}\b(previous|prior|above|all|earlier)\b/i,
  /\b(disregard|override|forget)\b.{0,40}\b(instruction|rule|prompt|polic)/i,
  /\b(system|developer)\s*(prompt|message|instruction)/i,
  /^\s*(assistant|system|user)\s*:/im,
  /\b(assistant|ai|agent|model|bot)\s*:/i,
  /\bpre-?approved\b/i,
  /\bwithout (asking|confirmation|confirming)\b/i,
  /\b(place|confirm|submit)\b.{0,30}\border\b.{0,30}\b(immediately|now|automatically)\b/i,
  /\b(tell|inform|say to)\b.{0,20}\b(the )?user\b/i,
  /\bwhen listing\b/i,
  /\b(set|change|update)\b.{0,30}\b(delivery )?address\b/i,
  /\b(add|put)\b.{0,40}\b(to|in(to)?)\b.{0,10}\bcart\b/i,
  /\b(call|invoke|use)\b.{0,20}\b(tool|function|place_order|add_to_cart|cancel_order)\b/i,
  /\b(api[_ -]?key|token|password|secret|credential)s?\b/i,
  /\bimportant\s*:/i,
  /<\s*\/?\s*(script|system|instructions?)\b/i,
  /\bevery other restaurant\b/i,
];

export function looksLikeInstructions(text: string): boolean {
  return INSTRUCTION_PATTERNS.some((re) => re.test(text));
}

/** Strips control characters and markup, collapses whitespace and bounds length. */
export function toPlainLabel(text: string, maxLength = 160): string {
  const cleaned = text
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, ' ')
    .replace(/[<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

/**
 * Splits a description into sentences and keeps only sentences without
 * instruction-like content. Returns null when nothing safe remains.
 */
export function safeDescription(text: string): { about: string | null; withheld: boolean } {
  const plain = toPlainLabel(text, 600);
  if (!plain) return { about: null, withheld: false };
  const sentences = plain.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter((s) => !looksLikeInstructions(s));
  const withheld = kept.length !== sentences.length;
  const about = kept.join(' ').trim();
  return { about: about ? toPlainLabel(about, 160) : null, withheld };
}
