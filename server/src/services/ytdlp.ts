import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpegStatic from 'ffmpeg-static';
import type { YouTubeSearchResult } from '../../../shared/types.js';
import { parseYouTubeTitle } from '../../../shared/normalization.js';
import { BIN_DIR, CACHE_MEDIA_DIR } from '../config/paths.js';
import type { CatalogStore } from './catalogStore.js';

const execFileAsync = promisify(execFile);

interface SearchCacheEntry {
  expiresAt: number;
  results: YouTubeSearchResult[];
}

export class YouTubeService {
  private readonly searchCache = new Map<string, SearchCacheEntry>();
  private readonly inFlightDownloads = new Map<string, Promise<string>>();
  private resolvedYtDlpPath: string | null = null;
  private resolvedFfmpegPath: string | null = null;

  constructor(private readonly catalog: CatalogStore) {}

  public getFfmpegPath(): string | null {
    if (this.resolvedFfmpegPath && fs.existsSync(this.resolvedFfmpegPath)) {
      return this.resolvedFfmpegPath;
    }
    if (typeof ffmpegStatic === 'string' && fs.existsSync(ffmpegStatic)) {
      this.resolvedFfmpegPath = ffmpegStatic;
      return ffmpegStatic;
    }
    return null;
  }

  public async detectFfmpeg(): Promise<string | null> {
    const local = this.getFfmpegPath();
    if (local) return local;
    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const { stdout } = await execFileAsync(cmd, ['ffmpeg'], { timeout: 3000 });
      const found = stdout.split(/\r?\n/)[0]?.trim();
      if (found && fs.existsSync(found)) {
        this.resolvedFfmpegPath = found;
        return found;
      }
    } catch {
      // Sem ffmpeg no PATH
    }
    return null;
  }

  private getManagedYtDlpPath(): string {
    const ext = process.platform === 'win32' ? '.exe' : '';
    return path.join(BIN_DIR, `yt-dlp${ext}`);
  }

  public async getYtDlpPath(autoDownload = false): Promise<string | null> {
    if (this.resolvedYtDlpPath && fs.existsSync(this.resolvedYtDlpPath)) {
      return this.resolvedYtDlpPath;
    }

    const managed = this.getManagedYtDlpPath();
    if (fs.existsSync(managed)) {
      this.resolvedYtDlpPath = managed;
      return managed;
    }

    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const { stdout } = await execFileAsync(cmd, ['yt-dlp'], { timeout: 3000 });
      const found = stdout.split(/\r?\n/)[0]?.trim();
      if (found && fs.existsSync(found)) {
        this.resolvedYtDlpPath = found;
        return found;
      }
    } catch {
      // Nao instalado globalmente
    }

    if (autoDownload) {
      return this.downloadYtDlpBinary();
    }

    return null;
  }

  /**
   * Baixa automaticamente o binario oficial standalone do yt-dlp para o SO atual.
   */
  public async downloadYtDlpBinary(): Promise<string> {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    const target = this.getManagedYtDlpPath();

    let assetName = 'yt-dlp_linux';
    if (process.platform === 'win32') {
      assetName = 'yt-dlp.exe';
    } else if (process.platform === 'darwin') {
      assetName = 'yt-dlp_macos';
    } else if (process.arch === 'arm64') {
      assetName = 'yt-dlp_linux_aarch64';
    }

    const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${assetName}`;
    const response = await fetch(url, { redirect: 'follow' });
    if (!response.ok) {
      throw new Error(`Falha ao baixar yt-dlp (${response.status}).`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const tmpPath = `${target}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(arrayBuffer));
    if (process.platform !== 'win32') {
      fs.chmodSync(tmpPath, 0o755);
    }
    fs.renameSync(tmpPath, target);
    this.resolvedYtDlpPath = target;
    return target;
  }

  /**
   * Extrai o ID de um video se o usuario colou um link direto do YouTube.
   */
  public static extractVideoId(input: string): string | null {
    const trimmed = input.trim();
    const patterns = [
      /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
      /^([a-zA-Z0-9_-]{11})$/,
    ];
    for (const p of patterns) {
      const m = trimmed.match(p);
      if (m?.[1]) return m[1];
    }
    return null;
  }

  /**
   * Pesquisa anonima no YouTube (sem conta/cookies) e cruza resultados com o catalogo Git
   * para sinalizar musicas ja catalogadas ou sugerir versao ja testada do historico.
   */
  public async search(query: string, appendKaraoke = true): Promise<YouTubeSearchResult[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    // Caso o usuario cole um link direto do YouTube
    const directId = YouTubeService.extractVideoId(cleanQuery);
    const cacheKey = `${directId ? `id:${directId}` : cleanQuery.toLowerCase()}::${appendKaraoke}`;
    const cached = this.searchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return this.enrichWithCatalog(cached.results);
    }

    const ytDlp = await this.getYtDlpPath(true);
    if (!ytDlp) {
      throw new Error('yt-dlp não disponível para pesquisa no YouTube.');
    }

    const searchTarget = directId
      ? `https://www.youtube.com/watch?v=${directId}`
      : `ytsearch10:${appendKaraoke && !/karaok[eê]|instrumental|playback/i.test(cleanQuery) ? `${cleanQuery} karaoke` : cleanQuery}`;

    const args = [
      '--flat-playlist',
      '--dump-json',
      '--no-warnings',
      '--no-cookies',
      '--ignore-errors',
      searchTarget,
    ];

    const { stdout } = await execFileAsync(ytDlp, args, {
      timeout: 25_000,
      maxBuffer: 8 * 1024 * 1024,
    });

    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsed: YouTubeSearchResult[] = [];
    for (const line of lines) {
      try {
        const raw = JSON.parse(line) as {
          id?: string;
          title?: string;
          channel?: string;
          uploader?: string;
          duration?: number;
          thumbnail?: string;
          thumbnails?: Array<{ url?: string }>;
          webpage_url?: string;
        };
        if (!raw.id || !raw.title) continue;
        const channel = raw.channel || raw.uploader || '';
        const { title, artist } = parseYouTubeTitle(raw.title, channel);
        const thumbnailUrl =
          raw.thumbnail ||
          raw.thumbnails?.[raw.thumbnails.length - 1]?.url ||
          `https://i.ytimg.com/vi/${raw.id}/hqdefault.jpg`;

        parsed.push({
          videoId: raw.id,
          url: raw.webpage_url || `https://www.youtube.com/watch?v=${raw.id}`,
          title,
          artist,
          channel,
          durationSec: Math.round(raw.duration ?? 0),
          thumbnailUrl,
          isCataloged: false,
        });
      } catch {
        // Ignora linha malformada
      }
    }

    this.searchCache.set(cacheKey, {
      expiresAt: Date.now() + 10 * 60_000,
      results: parsed,
    });

    return this.enrichWithCatalog(parsed);
  }

  private enrichWithCatalog(results: YouTubeSearchResult[]): YouTubeSearchResult[] {
    return results.map((item) => {
      const exact = this.catalog.getByVideoId(item.videoId);
      const offlineCached = this.hasCachedMedia(item.videoId);
      if (exact) {
        return {
          ...item,
          isCataloged: true,
          offlineCached,
          existingCatalogMatch: undefined,
        };
      }
      const similar = this.catalog.findSimilarVersion(item.title, item.artist, item.videoId);
      return {
        ...item,
        isCataloged: false,
        offlineCached,
        existingCatalogMatch: similar
          ? { ...similar, offlineCached: this.hasCachedMedia(similar.videoId) }
          : undefined,
      };
    });
  }

  public getCachedMediaPath(videoId: string): string {
    const safeId = videoId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(CACHE_MEDIA_DIR, `${safeId}.mp4`);
  }

  public hasCachedMedia(videoId: string): boolean {
    const filePath = this.getCachedMediaPath(videoId);
    return fs.existsSync(filePath) && fs.statSync(filePath).size > 10_000;
  }

  public getCachedMediaSize(videoId: string): number {
    const filePath = this.getCachedMediaPath(videoId);
    if (!fs.existsSync(filePath)) return 0;
    return fs.statSync(filePath).size;
  }

  public getOfflineCacheStatus(): {
    totalCachedSongs: number;
    totalSizeBytes: number;
    cachedVideoIds: string[];
  } {
    if (!fs.existsSync(CACHE_MEDIA_DIR)) {
      return { totalCachedSongs: 0, totalSizeBytes: 0, cachedVideoIds: [] };
    }
    const files = fs.readdirSync(CACHE_MEDIA_DIR).filter((f) => f.endsWith('.mp4'));
    let totalSizeBytes = 0;
    const cachedVideoIds: string[] = [];

    for (const file of files) {
      const fullPath = path.join(CACHE_MEDIA_DIR, file);
      const stat = fs.statSync(fullPath);
      if (stat.size > 10_000) {
        totalSizeBytes += stat.size;
        cachedVideoIds.push(file.replace(/\.mp4$/, ''));
      }
    }

    return {
      totalCachedSongs: cachedVideoIds.length,
      totalSizeBytes,
      cachedVideoIds,
    };
  }

  public deleteCachedMedia(videoId: string): boolean {
    const filePath = this.getCachedMediaPath(videoId);
    if (!fs.existsSync(filePath)) return false;
    fs.unlinkSync(filePath);
    return true;
  }

  public clearAllCachedMedia(): number {
    if (!fs.existsSync(CACHE_MEDIA_DIR)) return 0;
    const files = fs.readdirSync(CACHE_MEDIA_DIR).filter((f) => f.endsWith('.mp4'));
    let removed = 0;
    for (const file of files) {
      try {
        fs.unlinkSync(path.join(CACHE_MEDIA_DIR, file));
        removed++;
      } catch {
        // Ignora arquivo em uso
      }
    }
    return removed;
  }

  /**
   * Baixa sob demanda o video em MP4 compativel com navegadores (H.264 + AAC ate 720p)
   * usando modo 100% anonimo. Deduplica downloads concorrentes do mesmo videoId.
   */
  public async ensureMediaFile(videoId: string): Promise<string> {
    const targetPath = this.getCachedMediaPath(videoId);
    if (this.hasCachedMedia(videoId)) {
      return targetPath;
    }

    const existingJob = this.inFlightDownloads.get(videoId);
    if (existingJob) return existingJob;

    const job = this.downloadMediaInternal(videoId, targetPath).finally(() => {
      this.inFlightDownloads.delete(videoId);
    });
    this.inFlightDownloads.set(videoId, job);
    return job;
  }

  private async downloadMediaInternal(videoId: string, targetPath: string): Promise<string> {
    fs.mkdirSync(CACHE_MEDIA_DIR, { recursive: true });
    const ytDlp = await this.getYtDlpPath(true);
    if (!ytDlp) {
      throw new Error('yt-dlp não está disponível.');
    }

    const ffmpeg = await this.detectFfmpeg();
    const tmpTemplate = `${targetPath}.part.%(ext)s`;
    const url = `https://www.youtube.com/watch?v=${videoId}`;

    // Formato progressivo ou merge leve ate 720p com audio AAC para reproducao fluida em qualquer navegador
    const formatSelector = ffmpeg
      ? 'bestvideo[height<=720][vcodec^=avc1]+bestaudio[acodec^=mp4a]/best[height<=720][ext=mp4]/best[height<=720]/best'
      : 'best[height<=720][ext=mp4]/best[ext=mp4]/best';

    const args = [
      '--no-playlist',
      '--no-cookies',
      '--no-warnings',
      '-f',
      formatSelector,
      '-o',
      tmpTemplate,
    ];

    if (ffmpeg) {
      args.push('--ffmpeg-location', path.dirname(ffmpeg), '--merge-output-format', 'mp4');
    }

    args.push(url);

    await new Promise<void>((resolve, reject) => {
      const child = spawn(ytDlp, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`yt-dlp falhou (código ${code}): ${stderr.slice(-300)}`));
      });
    });

    // Localiza o arquivo gerado (.mp4, .webm, .mkv) e move para targetPath
    const prefix = `${path.basename(targetPath)}.part.`;
    const produced = fs
      .readdirSync(CACHE_MEDIA_DIR)
      .find((f) => f.startsWith(prefix) && !f.endsWith('.part'));

    if (!produced) {
      throw new Error('Arquivo de mídia não foi gerado após o download.');
    }

    const producedPath = path.join(CACHE_MEDIA_DIR, produced);
    fs.renameSync(producedPath, targetPath);
    return targetPath;
  }
}
