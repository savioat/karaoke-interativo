const KARAOKE_NOISE_PATTERNS = [
  /\b(karaoke|karaokê|instrumental|playback|lyrics?|letra|vers[aã]o\s+karaok[eê]|oficial|official|video|v[ií]deo|hd|4k|hq|audio|[áa]udio|acoustic|ac[uú]stico|cover|tom\s+original|sem\s+voz|backing\s+track|sing\s+along|with\s+lyrics|com\s+letra|lower\s+key|higher\s+key|female\s+key|male\s+key)\b/gi,
  /\[[^\]]*\]/g,
  /\([^)]*(karaoke|karaokê|lyrics?|letra|instrumental|playback|official|hd|4k|tom|key|sem\s+voz)[^)]*\)/gi,
];

/**
 * Remove acentos, pontuacao e sufixos comuns de karaoke para detectar
 * quando dois videos diferentes do YouTube representam a mesma musica.
 */
export function normalizeSongSignature(title: string, artist = ''): string {
  let cleaned = `${artist} ${title}`.toLowerCase();
  for (const pattern of KARAOKE_NOISE_PATTERNS) {
    cleaned = cleaned.replace(pattern, ' ');
  }
  cleaned = cleaned
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove tokens duplicados (ex.: artista repetido no titulo) preservando ordem
  const tokens = cleaned.split(' ').filter((t) => t.length > 1);
  const uniqueTokens = Array.from(new Set(tokens));
  return uniqueTokens.sort().join(' ');
}

/**
 * Extrai artista e titulo limpos a partir de um titulo tipico do YouTube ("Artista - Musica (Karaoke)").
 */
export function parseYouTubeTitle(rawTitle: string, channel = ''): { title: string; artist: string } {
  const withoutBrackets = rawTitle
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*(karaoke|karaokê|lyrics?|letra|instrumental|playback|hd|4k|official|oficial|sem\s+voz)[^)]*\)/gi, ' ')
    .replace(/\b(karaoke|karaokê|instrumental|playback|com\s+letra|with\s+lyrics)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const separators = [' - ', ' – ', ' — ', ' | ', ': '];
  for (const sep of separators) {
    const idx = withoutBrackets.indexOf(sep);
    if (idx > 1 && idx < withoutBrackets.length - sep.length - 1) {
      const left = withoutBrackets.slice(0, idx).trim();
      const right = withoutBrackets.slice(idx + sep.length).trim();
      if (left.length >= 2 && right.length >= 2) {
        return { artist: left, title: right };
      }
    }
  }

  return {
    artist: channel.replace(/\b(karaoke|karaokê|official|oficial|music|vevo|topic)\b/gi, '').trim() || 'Artista desconhecido',
    title: withoutBrackets || rawTitle.trim(),
  };
}

/**
 * Normaliza numero de WhatsApp mantendo digitos e DDI (+55 por padrao para numeros brasileiros de 10-11 digitos).
 */
export function normalizeWhatsApp(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (trimmed.startsWith('+')) {
    return `+${digits}`;
  }
  if (digits.length === 10 || digits.length === 11) {
    return `+55${digits}`;
  }
  if (digits.length >= 12 && digits.length <= 15) {
    return `+${digits}`;
  }
  return `+${digits}`;
}

export function isValidWhatsApp(raw: string): boolean {
  const normalized = normalizeWhatsApp(raw);
  const digits = normalized.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

export function formatWhatsAppDisplay(normalized: string): string {
  const digits = normalized.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length === 13) {
    return `+55 (${digits.slice(2, 4)}) ${digits.slice(4, 9)}-${digits.slice(9)}`;
  }
  if (digits.startsWith('55') && digits.length === 12) {
    return `+55 (${digits.slice(2, 4)}) ${digits.slice(4, 8)}-${digits.slice(8)}`;
  }
  return normalized;
}

/**
 * Calcula similaridade entre duas assinaturas de musica (Jaccard de tokens).
 */
export function signatureSimilarity(sigA: string, sigB: string): number {
  if (!sigA || !sigB) return 0;
  if (sigA === sigB) return 1;
  const setA = new Set(sigA.split(' ').filter(Boolean));
  const setB = new Set(sigB.split(' ').filter(Boolean));
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
