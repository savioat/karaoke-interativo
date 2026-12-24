import fs from 'node:fs';
import path from 'node:path';
import type { CatalogSong, SongAnalysis } from '../../../shared/types.js';
import { normalizeSongSignature, signatureSimilarity } from '../../../shared/normalization.js';
import { CATALOG_SONGS_DIR } from '../config/paths.js';

/**
 * Gerencia o catalogo compartilhado no Git (catalog/songs/<videoId>.json).
 * Cada musica tocada ou analisada gera um JSON leve com metadados + analise DSP,
 * evitando reprocessamento e sugerindo versoes ja catalogadas quando houver duplicata.
 */
export class CatalogStore {
  private readonly songsDir: string;
  private cache = new Map<string, CatalogSong>();

  constructor(songsDir: string = CATALOG_SONGS_DIR) {
    this.songsDir = songsDir;
    fs.mkdirSync(this.songsDir, { recursive: true });
    this.loadAll();
  }

  private getSongPath(videoId: string): string {
    const safeId = videoId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.songsDir, `${safeId}.json`);
  }

  public loadAll(): void {
    this.cache.clear();
    if (!fs.existsSync(this.songsDir)) return;
    const files = fs.readdirSync(this.songsDir).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      try {
        const raw = fs.readFileSync(path.join(this.songsDir, file), 'utf-8');
        const song = JSON.parse(raw) as CatalogSong;
        if (song?.videoId) {
          if (!song.normalizedSignature) {
            song.normalizedSignature = normalizeSongSignature(song.title, song.artist);
          }
          this.cache.set(song.videoId, song);
        }
      } catch {
        // Ignora arquivo JSON invalido sem derrubar o servidor
      }
    }
  }

  public listAll(): CatalogSong[] {
    return Array.from(this.cache.values()).sort((a, b) => {
      if (b.playCount !== a.playCount) return b.playCount - a.playCount;
      return (b.lastPlayedAt ?? b.createdAt).localeCompare(a.lastPlayedAt ?? a.createdAt);
    });
  }

  public getByVideoId(videoId: string): CatalogSong | null {
    return this.cache.get(videoId) ?? null;
  }

  /**
   * Procura no catalogo/historico se existe outra versao da mesma musica.
   * Retorna a melhor correspondencia (priorizando maior playCount e analise pronta).
   */
  public findSimilarVersion(
    title: string,
    artist: string,
    excludeVideoId?: string,
  ): CatalogSong | null {
    const targetSig = normalizeSongSignature(title, artist);
    if (!targetSig) return null;

    let bestMatch: CatalogSong | null = null;
    let bestScore = 0;

    for (const song of this.cache.values()) {
      if (excludeVideoId && song.videoId === excludeVideoId) continue;
      const sim = signatureSimilarity(targetSig, song.normalizedSignature);
      // Limiar >= 0.72 evita falsos positivos e captura variacoes ("Ao Vivo", "Karaoke HD", etc.)
      if (sim >= 0.72) {
        const bonus = (song.analysis ? 0.08 : 0) + Math.min(song.playCount * 0.01, 0.1);
        const totalScore = sim + bonus;
        if (totalScore > bestScore) {
          bestScore = totalScore;
          bestMatch = song;
        }
      }
    }

    return bestMatch;
  }

  public searchLocal(query: string): CatalogSong[] {
    const q = normalizeSongSignature(query);
    if (!q) return this.listAll().slice(0, 20);
    const tokens = q.split(' ').filter(Boolean);
    return this.listAll().filter((song) => {
      const haystack = `${song.normalizedSignature} ${song.title.toLowerCase()} ${song.artist.toLowerCase()}`;
      return tokens.every((t) => haystack.includes(t));
    });
  }

  public upsertSong(input: {
    videoId: string;
    url: string;
    title: string;
    artist: string;
    channel?: string;
    durationSec?: number;
    thumbnailUrl?: string;
    tags?: string[];
    analysis?: SongAnalysis | null;
    incrementPlayCount?: boolean;
  }): CatalogSong {
    const existing = this.cache.get(input.videoId);
    const now = new Date().toISOString();

    const song: CatalogSong = {
      videoId: input.videoId,
      url: input.url || existing?.url || `https://www.youtube.com/watch?v=${input.videoId}`,
      title: input.title || existing?.title || 'Sem título',
      artist: input.artist || existing?.artist || 'Artista desconhecido',
      channel: input.channel ?? existing?.channel ?? '',
      durationSec: input.durationSec ?? existing?.durationSec ?? 0,
      thumbnailUrl:
        input.thumbnailUrl ||
        existing?.thumbnailUrl ||
        `https://i.ytimg.com/vi/${input.videoId}/hqdefault.jpg`,
      normalizedSignature: normalizeSongSignature(
        input.title || existing?.title || '',
        input.artist || existing?.artist || '',
      ),
      tags: input.tags ?? existing?.tags ?? [],
      playCount: (existing?.playCount ?? 0) + (input.incrementPlayCount ? 1 : 0),
      lastPlayedAt: input.incrementPlayCount ? now : (existing?.lastPlayedAt ?? null),
      createdAt: existing?.createdAt ?? now,
      analysis: input.analysis !== undefined ? input.analysis : (existing?.analysis ?? null),
    };

    this.cache.set(song.videoId, song);
    this.persist(song);
    return song;
  }

  public saveAnalysis(videoId: string, analysis: SongAnalysis): CatalogSong | null {
    const existing = this.cache.get(videoId);
    if (!existing) return null;
    const updated: CatalogSong = {
      ...existing,
      durationSec: existing.durationSec || Math.round(analysis.durationSec),
      analysis,
    };
    this.cache.set(videoId, updated);
    this.persist(updated);
    return updated;
  }

  private persist(song: CatalogSong): void {
    const filePath = this.getSongPath(song.videoId);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(song, null, 2)}\n`, 'utf-8');
    fs.renameSync(tmpPath, filePath);
  }
}
