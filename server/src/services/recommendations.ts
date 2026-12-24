import type { CatalogSong, PerformanceRecord, SongRecommendation } from '../../../shared/types.js';
import type { CatalogStore } from './catalogStore.js';
import type { KaraokeDatabase } from './database.js';

const CURATED_KARAOKE_CLASSICS: Array<{ title: string; artist: string; tag: string }> = [
  { title: 'Evidências', artist: 'Chitãozinho & Xororó', tag: 'sertanejo' },
  { title: 'Bohemian Rhapsody', artist: 'Queen', tag: 'rock' },
  { title: 'Tempo Perdido', artist: 'Legião Urbana', tag: 'rock-br' },
  { title: 'Garota de Ipanema', artist: 'Tom Jobim', tag: 'mpb' },
  { title: 'Shallow', artist: 'Lady Gaga & Bradley Cooper', tag: 'pop' },
  { title: 'Anna Júlia', artist: 'Los Hermanos', tag: 'rock-br' },
  { title: 'Cheia de Manias', artist: 'Raça Negra', tag: 'pagode' },
  { title: 'I Will Survive', artist: 'Gloria Gaynor', tag: 'disco' },
  { title: 'Aquarela', artist: 'Toquinho', tag: 'mpb' },
  { title: 'Sweet Child O Mine', artist: 'Guns N Roses', tag: 'rock' },
  { title: 'Dormi na Praça', artist: 'Bruno & Marrone', tag: 'sertanejo' },
  { title: 'Rolling in the Deep', artist: 'Adele', tag: 'pop' },
];

/**
 * Sugere novas musicas com base no historico do usuario (artistas favoritos,
 * faixa de BPM/tonalidade onde tirou melhores notas) e no catalogo compartilhado.
 */
export function buildRecommendations(
  db: KaraokeDatabase,
  catalog: CatalogStore,
  userId?: string,
  limit = 8,
): SongRecommendation[] {
  const userHistory: PerformanceRecord[] = userId ? db.listPerformances(userId, 50) : [];
  const allHistory: PerformanceRecord[] = db.listPerformances(undefined, 100);
  const catalogSongs: CatalogSong[] = catalog.listAll();

  const sungByUser = new Set(userHistory.map((p) => p.videoId));
  const artistAffinity = new Map<string, { count: number; avgScore: number }>();

  for (const perf of userHistory) {
    const key = perf.songArtist.trim().toLowerCase();
    if (!key || key === 'artista desconhecido') continue;
    const prev = artistAffinity.get(key) ?? { count: 0, avgScore: 0 };
    const nextCount = prev.count + 1;
    artistAffinity.set(key, {
      count: nextCount,
      avgScore: (prev.avgScore * prev.count + perf.score.total) / nextCount,
    });
  }

  // Descobre BPM medio das melhores notas do usuario
  const topUserSongs = userHistory
    .filter((p) => p.score.total >= 70)
    .map((p) => catalog.getByVideoId(p.videoId))
    .filter((s): s is CatalogSong => Boolean(s?.analysis));

  const preferredBpm =
    topUserSongs.length > 0
      ? topUserSongs.reduce((acc, s) => acc + (s.analysis?.bpm ?? 110), 0) / topUserSongs.length
      : null;

  const recommendations: SongRecommendation[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (rec: SongRecommendation) => {
    const key = `${rec.artist.toLowerCase()}::${rec.title.toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    recommendations.push(rec);
  };

  // 1. Musicas do catalogo compartilhado que o usuario ainda nao cantou, ordenadas por afinidade
  const scoredCatalog = catalogSongs
    .filter((song) => !sungByUser.has(song.videoId))
    .map((song) => {
      let score = song.playCount * 2;
      let reason = 'Popular no catálogo do karaokê';

      const artistStats = artistAffinity.get(song.artist.toLowerCase());
      if (artistStats) {
        score += 30 + artistStats.avgScore * 0.2;
        reason = `Você costuma mandar bem com ${song.artist}`;
      } else if (preferredBpm && song.analysis) {
        const bpmDiff = Math.abs(song.analysis.bpm - preferredBpm);
        if (bpmDiff <= 15) {
          score += 18;
          reason = `Ritmo parecido (${song.analysis.bpm} BPM) com suas melhores notas`;
        }
      }

      return { song, score, reason };
    })
    .sort((a, b) => b.score - a.score);

  for (const entry of scoredCatalog.slice(0, Math.ceil(limit / 2))) {
    pushUnique({
      query: `${entry.song.artist} ${entry.song.title} karaoke`,
      title: entry.song.title,
      artist: entry.song.artist,
      reason: entry.reason,
      videoId: entry.song.videoId,
      thumbnailUrl: entry.song.thumbnailUrl,
      fromCatalog: true,
    });
  }

  // 2. Sugestoes de descoberta no YouTube com base nos artistas favoritos do usuario (ou da sessao)
  const topArtists = Array.from(artistAffinity.entries())
    .sort((a, b) => b[1].count * 10 + b[1].avgScore - (a[1].count * 10 + a[1].avgScore))
    .slice(0, 3);

  for (const [artistLower, info] of topArtists) {
    const displayArtist =
      userHistory.find((p) => p.songArtist.toLowerCase() === artistLower)?.songArtist ?? artistLower;
    pushUnique({
      query: `${displayArtist} melhores karaoke`,
      title: `Mais sucessos de ${displayArtist}`,
      artist: displayArtist,
      reason: `Baseado no seu histórico (${info.count}x cantado, média ${Math.round(info.avgScore)})`,
      fromCatalog: false,
    });
  }

  // 3. Se alguem na festa cantou algo que o usuario ainda nao cantou
  for (const perf of allHistory) {
    if (recommendations.length >= limit) break;
    if (sungByUser.has(perf.videoId)) continue;
    const cat = catalog.getByVideoId(perf.videoId);
    pushUnique({
      query: `${perf.songArtist} ${perf.songTitle} karaoke`,
      title: perf.songTitle,
      artist: perf.songArtist,
      reason: `Sucesso recente na festa (${perf.userName} tirou ${Math.round(perf.score.total)})`,
      videoId: perf.videoId,
      thumbnailUrl: cat?.thumbnailUrl,
      fromCatalog: Boolean(cat),
    });
  }

  // 4. Classicos curados para completar quando o historico ainda e pequeno
  for (const classic of CURATED_KARAOKE_CLASSICS) {
    if (recommendations.length >= limit) break;
    pushUnique({
      query: `${classic.artist} ${classic.title} karaoke`,
      title: classic.title,
      artist: classic.artist,
      reason: 'Clássico garantido para animar o karaokê',
      fromCatalog: false,
    });
  }

  return recommendations.slice(0, limit);
}
