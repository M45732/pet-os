/** Longer sentences are cut: the voice must not go silent for long between two parts. */
const MAX_PART = 300;
/** Shorter ones are read together with the next one. */
const MIN_PART = 25;

const ABBREVIATIONS =
  /(?:^|[\s(])(?:\p{L}|bzw|ca|Dr|etc|evtl|ggf|inkl|Mr|Mrs|Ms|Nr|Prof|St|Str|usw|vgl|vs)\.$/u;

const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f/gu;

/** What is left of a message when it is heard: no markup, addresses or emoji. */
function audible(text: string): string {
  return text
    .replace(/\bhttps?:\/\/\S+/giu, 'Link')
    .replace(EMOJI, ' ')
    .replace(/^\s*(?:#{1,6}|>|[-*•])\s+/gmu, '')
    .replace(/[*`~|]+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '')
    .replace(/[^\S\n]+/gu, ' ');
}

function sentences(line: string): string[] {
  const found: string[] = [];
  let start = 0;
  for (const end of line.matchAll(/[.!?…]+["“”»)]*\s+/gu)) {
    const before = line.slice(start, end.index + 1);
    // "am 3. Januar", "z. B."
    if (end[0].trimEnd() === '.' && (/\d\.$/u.test(before) || ABBREVIATIONS.test(before))) continue;
    found.push(line.slice(start, end.index + end[0].length).trim());
    start = end.index + end[0].length;
  }
  found.push(line.slice(start).trim());
  return found;
}

function cut(sentence: string): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > MAX_PART) {
    const head = rest.slice(0, MAX_PART);
    const comma = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
    const space = head.lastIndexOf(' ');
    const at = comma > MAX_PART / 3 ? comma + 1 : space > 0 ? space : MAX_PART;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  return [...parts, rest];
}

/** A message as the parts a voice reads one after the other. Empty when there is nothing to hear. */
export function spokenParts(text: string): string[] {
  const parts: string[] = [];
  for (const piece of audible(text).split(/\n+/u).flatMap(sentences).flatMap(cut)) {
    if (!/[\p{L}\p{N}]/u.test(piece)) continue;
    const last = parts.at(-1);
    if (last !== undefined && last.length < MIN_PART && last.length + piece.length < MAX_PART) {
      parts[parts.length - 1] = `${last} ${piece}`;
    } else {
      parts.push(piece);
    }
  }
  return parts;
}
