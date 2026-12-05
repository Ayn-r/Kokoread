// Split long TTS input below Kokoro's tokenizer limit without dropping text.
// Stay well below Kokoro's tokenizer limit. Prefer splitting at sentence or
// clause boundaries, then fall back to whitespace so no source text is lost.
export function chunkText(input: string, maxLength = 260): string[] {
  const text = input.replace(/\s+/g, ' ').trim();
  if (!text) return [];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > maxLength) {
    const window = rest.slice(0, maxLength);
    let cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '), window.lastIndexOf('; '), window.lastIndexOf(', '));
    if (cut < Math.floor(maxLength * 0.55)) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = maxLength;
    else if (rest[cut] === ' ' || /[.!?;,]/.test(rest[cut])) cut += 1;
    const piece = rest.slice(0, cut).trim();
    if (piece) chunks.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

