import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { pipeline } from 'node:stream';
import http from 'node:http';
import express from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { CLIENT_DIST_DIR, PROJECT_ROOT, RECORDINGS_DIR, ensureRuntimeDirs } from './config/paths.js';
import { ensureLocalTlsCertificate, getLocalNetworkIp } from './services/tls.js';
import { CatalogStore } from './services/catalogStore.js';
import { KaraokeDatabase } from './services/database.js';
import { QueueManager } from './services/queueManager.js';
import { YouTubeService } from './services/ytdlp.js';
import { VocalRemovalService } from './services/vocalRemoval.js';
import { analyzeMediaFile } from './services/dspAnalyzer.js';
import { buildRecommendations } from './services/recommendations.js';
import { RealtimeHub } from './services/wsHub.js';
import type { ServerNetworkInfo } from '../../shared/types.js';

export interface ServerInstance {
  httpServer: https.Server | http.Server;
  port: number;
  protocol: 'https' | 'http';
  localIp: string;
  close: () => Promise<void>;
}

const VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{5,32}$/;

const createUserSchema = z.object({
  name: z.string().min(1).max(60),
  whatsapp: z.string().min(8).max(25),
  whatsappOptIn: z.boolean().optional(),
  isAdmin: z.boolean().optional(),
  avatarColor: z.string().optional(),
  avatarEmoji: z.string().optional(),
});

const remoteControlSchema = z.object({
  userId: z.string().min(1),
  action: z.enum(['play', 'pause', 'toggle_play', 'next', 'finish_score', 'restart']),
});

const assignSingerSchema = z.object({
  userId: z.string().min(1),
  duetUserId: z.string().nullable().optional(),
  requestedByUserId: z.string().optional(),
  championshipId: z.string().nullable().optional(),
  championshipMatchId: z.string().nullable().optional(),
});

const reorderQueueSchema = z.object({
  itemId: z.string().min(1),
  action: z.enum(['up', 'down', 'top']),
  requestedByUserId: z.string().optional(),
});

const favoriteSchema = z.object({
  videoId: z.string().min(5).max(32),
  title: z.string().min(1).max(200),
  artist: z.string().max(150).default(''),
  thumbnailUrl: z.string().optional(),
  preferredPitch: z.number().int().min(-6).max(6).optional(),
  preferredTempo: z.number().min(0.75).max(1.25).optional(),
});

const audienceVoteSchema = z.object({
  queueItemId: z.string().min(1),
  voterKey: z.string().min(1).max(80),
  score: z.number().min(0).max(100),
});

const reactionSchema = z.object({
  emoji: z.string().min(1).max(12),
  label: z.string().max(40).default(''),
  sound: z.enum(['applause', 'cheer', 'sparkle', 'none']).default('none'),
  byUserName: z.string().max(60).default('Plateia'),
});

const recordingUploadSchema = z.object({
  userId: z.string().min(1),
  videoId: z.string().min(1),
  songTitle: z.string().min(1),
  songArtist: z.string().default(''),
  scoreTotal: z.number().min(0).max(100).default(0),
  durationSec: z.number().nonnegative().default(0),
  audioBase64: z.string().min(20),
  mimeType: z.string().default('audio/webm'),
});

const updateUserSchema = createUserSchema.partial();

const enqueueSchema = z.object({
  videoId: z.string().regex(VIDEO_ID_REGEX),
  url: z.string().optional(),
  title: z.string().min(1).max(200),
  artist: z.string().max(150).optional(),
  channel: z.string().max(150).optional(),
  thumbnailUrl: z.string().optional(),
  durationSec: z.number().nonnegative().optional(),
  userId: z.string().min(1),
  duetUserId: z.string().nullable().optional(),
  pitchSemitones: z.number().int().min(-6).max(6).optional(),
  tempoRate: z.number().min(0.75).max(1.25).optional(),
  championshipId: z.string().nullable().optional(),
  championshipMatchId: z.string().nullable().optional(),
});

const scoreSchema = z.object({
  userId: z.string().min(1),
  videoId: z.string().min(1),
  songTitle: z.string().min(1),
  songArtist: z.string().default(''),
  pitchSemitones: z.number().int().min(-6).max(6).default(0),
  micSource: z.enum(['notebook', 'smartphone', 'both']).default('notebook'),
  championshipId: z.string().nullable().optional(),
  championshipMatchId: z.string().nullable().optional(),
  score: z.object({
    total: z.number().min(0).max(100),
    pitchAccuracy: z.number().min(0).max(100),
    pitchStability: z.number().min(0).max(100),
    rhythmPresence: z.number().min(0).max(100),
    dynamicsControl: z.number().min(0).max(100),
    grade: z.enum(['S', 'A', 'B', 'C', 'D']),
    feedback: z.string(),
    activeFrames: z.number().int().nonnegative(),
    voicedRatio: z.number().min(0).max(1),
  }),
});

const createChampionshipSchema = z.object({
  name: z.string().min(1).max(80),
  format: z.enum(['round_robin', 'knockout']),
  participantIds: z.array(z.string().min(1)).min(2),
});

/**
 * Interpreta o cabecalho Range ("bytes=inicio-fim", "bytes=inicio-" ou "bytes=-sufixo").
 * Retorna null quando nao ha range valido a aplicar e 'unsatisfiable' quando esta fora do arquivo.
 */
export function parseByteRange(
  header: string | undefined,
  fileSize: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return null;
  if (fileSize === 0) return 'unsatisfiable';

  if (match[1] === '') {
    const suffix = Number(match[2]);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, fileSize - suffix), end: fileSize - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? fileSize - 1 : Math.min(Number(match[2]), fileSize - 1);
  if (start >= fileSize || start > end) return 'unsatisfiable';
  return { start, end };
}

export async function startKaraokeServer(options?: {
  port?: number;
  useHttps?: boolean;
  dbPath?: string;
  catalogDir?: string;
}): Promise<ServerInstance> {
  ensureRuntimeDirs();

  const port = options?.port ?? Number(process.env.PORT || 8443);
  const useHttps = options?.useHttps ?? process.env.DISABLE_HTTPS !== '1';

  const catalog = new CatalogStore(options?.catalogDir);
  const db = new KaraokeDatabase(options?.dbPath);
  await db.init();

  const queueManager = new QueueManager();
  const youtube = new YouTubeService(catalog);
  const vocalRemoval = new VocalRemovalService();

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // IDs do YouTube tem 11 caracteres [A-Za-z0-9_-]. Um ID fora do padrao era "limpo" em silencio
  // e podia sobrescrever a entrada de outra musica no catalogo.
  app.param('videoId', (_req, res, next, value) => {
    if (!VIDEO_ID_REGEX.test(String(value))) {
      res.status(400).json({ error: 'ID de vídeo inválido.' });
      return;
    }
    next();
  });

  // Servir servidor HTTP ou HTTPS local automatico
  let server: https.Server | http.Server;
  let localIp = '127.0.0.1';
  let protocol: 'https' | 'http' = 'https';

  if (useHttps) {
    const tls = ensureLocalTlsCertificate();
    localIp = tls.localIp;
    protocol = 'https';
    server = https.createServer({ key: tls.key, cert: tls.cert }, app);
  } else {
    protocol = 'http';
    // Sem isso o QR Code do modo HTTP apontava para 127.0.0.1 (o proprio celular)
    localIp = getLocalNetworkIp();
    server = http.createServer(app);
  }

  const hub = new RealtimeHub(server, queueManager, db);

  // Preparacao em background de midia + analise DSP
  const prepareSong = async (videoId: string) => {
    const mediaPath = await youtube.ensureMediaFile(videoId);
    const existing = catalog.getByVideoId(videoId);
    if (!existing?.analysis) {
      const ffmpeg = await youtube.detectFfmpeg();
      if (ffmpeg) {
        try {
          const analysis = await analyzeMediaFile(mediaPath, ffmpeg);
          catalog.saveAnalysis(videoId, analysis);
        } catch (err) {
          console.warn(`[DSP] Falha ao analisar ${videoId}:`, err);
        }
      }
    }
    return {
      mediaPath,
      song: catalog.getByVideoId(videoId),
    };
  };

  // ==================== API: INFO & REDE ====================

  app.get('/api/info', async (_req, res) => {
    const hostUrl = `${protocol}://localhost:${port}`;
    const mobileUrl = `${protocol}://${localIp}:${port}/mobile`;
    const qrCodeDataUrl = await QRCode.toDataURL(mobileUrl, {
      margin: 1,
      width: 260,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const ytDlpPath = await youtube.getYtDlpPath(false);
    const ffmpegPath = await youtube.detectFfmpeg();

    const info: ServerNetworkInfo = {
      protocol,
      port,
      localIp,
      hostUrl,
      mobileUrl,
      qrCodeDataUrl,
      ytDlpReady: Boolean(ytDlpPath),
      ffmpegReady: Boolean(ffmpegPath),
    };
    res.json(info);
  });

  app.get('/api/room', (_req, res) => {
    res.json(hub.getRoomState());
  });

  app.get('/api/docs/readme', (_req, res) => {
    const readmePath = path.join(PROJECT_ROOT, 'README.md');
    if (!fs.existsSync(readmePath)) {
      res.status(404).json({ error: 'README.md não encontrado.' });
      return;
    }
    const stat = fs.statSync(readmePath);
    const markdown = fs.readFileSync(readmePath, 'utf-8');
    res.json({
      markdown,
      updatedAt: stat.mtime.toISOString(),
    });
  });

  // ==================== API: USUARIOS (COM WHATSAPP) ====================

  app.get('/api/users', (_req, res) => {
    res.json(db.listUsers());
  });

  app.post('/api/users', (req, res) => {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dados inválidos. Informe nome e WhatsApp válidos.' });
      return;
    }
    try {
      const user = db.createUser(parsed.data);
      hub.broadcastRoomState();
      res.status(201).json(user);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/users/:id', (req, res) => {
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dados inválidos para atualização do perfil.' });
      return;
    }
    try {
      const updated = db.updateUser(req.params.id, parsed.data);
      hub.broadcastRoomState();
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/users/:id', (req, res) => {
    db.deleteUser(req.params.id);
    hub.broadcastRoomState();
    res.status(204).end();
  });

  // ==================== API: PESQUISA YOUTUBE & CATALOGO GIT ====================

  const decorateCatalogSong = (song: ReturnType<CatalogStore['getByVideoId']>) => {
    if (!song) return null;
    const size = youtube.getCachedMediaSize(song.videoId);
    return {
      ...song,
      offlineCached: size > 10_000,
      offlineSizeBytes: size,
    };
  };

  app.get('/api/youtube/search', async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const karaokeMode = req.query.karaoke !== '0';
    const offlineOnly = req.query.offline === '1';

    if (!q) {
      res.json({
        results: [],
        catalogMatches: catalog
          .listAll()
          .slice(0, 12)
          .map((s) => decorateCatalogSong(s)!),
      });
      return;
    }

    if (offlineOnly) {
      const offlineMatches = catalog
        .searchLocal(q)
        .map((s) => decorateCatalogSong(s)!)
        .filter((s) => s.offlineCached);
      res.json({
        results: offlineMatches.map((s) => ({
          videoId: s.videoId,
          url: s.url,
          title: s.title,
          artist: s.artist,
          channel: s.channel,
          durationSec: s.durationSec,
          thumbnailUrl: s.thumbnailUrl,
          isCataloged: true,
          offlineCached: true,
        })),
        catalogMatches: offlineMatches,
        offlineMode: true,
      });
      return;
    }

    try {
      const results = await youtube.search(q, karaokeMode);
      const catalogMatches = catalog
        .searchLocal(q)
        .slice(0, 8)
        .map((s) => decorateCatalogSong(s)!);
      res.json({ results, catalogMatches });
    } catch (err) {
      // Fallback automatico para o cache/catalogo offline se estiver sem internet
      const catalogMatches = catalog.searchLocal(q).map((s) => decorateCatalogSong(s)!);
      const offlineResults = catalogMatches
        .filter((s) => s.offlineCached)
        .map((s) => ({
          videoId: s.videoId,
          url: s.url,
          title: s.title,
          artist: s.artist,
          channel: s.channel,
          durationSec: s.durationSec,
          thumbnailUrl: s.thumbnailUrl,
          isCataloged: true,
          offlineCached: true,
        }));
      res.status(offlineResults.length > 0 ? 200 : 502).json({
        error: offlineResults.length > 0 ? undefined : (err as Error).message,
        offlineFallback: offlineResults.length > 0,
        results: offlineResults,
        catalogMatches,
      });
    }
  });

  app.get('/api/catalog', (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const offlineOnly = req.query.offline === '1';
    const songs = (q ? catalog.searchLocal(q) : catalog.listAll()).map((s) => decorateCatalogSong(s)!);
    res.json(offlineOnly ? songs.filter((s) => s.offlineCached) : songs);
  });

  app.get('/api/catalog/:videoId', (req, res) => {
    const song = decorateCatalogSong(catalog.getByVideoId(req.params.videoId));
    if (!song) {
      res.status(404).json({ error: 'Música não encontrada no catálogo.' });
      return;
    }
    res.json(song);
  });

  // ==================== API: CACHE LOCAL (MODO OFFLINE) ====================

  app.get('/api/offline/status', (_req, res) => {
    res.json(youtube.getOfflineCacheStatus());
  });

  app.post('/api/offline/cache/:videoId', async (req, res) => {
    const { videoId } = req.params;
    try {
      if (!catalog.getByVideoId(videoId)) {
        catalog.upsertSong({
          videoId,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          title: String(req.body?.title ?? videoId),
          artist: String(req.body?.artist ?? 'Artista desconhecido'),
          channel: String(req.body?.channel ?? ''),
          durationSec: Number(req.body?.durationSec ?? 0),
          thumbnailUrl: String(
            req.body?.thumbnailUrl ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          ),
        });
      }
      const { song } = await prepareSong(videoId);
      res.json({
        cached: true,
        song: decorateCatalogSong(song),
        status: youtube.getOfflineCacheStatus(),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/offline/cache/:videoId', (req, res) => {
    youtube.deleteCachedMedia(req.params.videoId);
    res.json({ removed: true, status: youtube.getOfflineCacheStatus() });
  });

  app.delete('/api/offline/cache', (_req, res) => {
    const removedCount = youtube.clearAllCachedMedia();
    res.json({ removedCount, status: youtube.getOfflineCacheStatus() });
  });

  // Prepara download + analise DSP de um video e retorna dados prontos
  app.post('/api/songs/:videoId/prepare', async (req, res) => {
    const { videoId } = req.params;
    try {
      if (!catalog.getByVideoId(videoId)) {
        catalog.upsertSong({
          videoId,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          title: String(req.body?.title ?? videoId),
          artist: String(req.body?.artist ?? 'Artista desconhecido'),
          channel: String(req.body?.channel ?? ''),
          durationSec: Number(req.body?.durationSec ?? 0),
          thumbnailUrl: String(
            req.body?.thumbnailUrl ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          ),
        });
      }
      const { song } = await prepareSong(videoId);
      const current = queueManager.getCurrentItem();
      if (current && current.videoId === videoId) {
        queueManager.setCurrentStatus('ready');
        hub.broadcastRoomState();
      }
      res.json({
        ready: true,
        mediaUrl: `/api/media/${videoId}`,
        song,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Stream HTTP com suporte a Range (seeking instantaneo no elemento <video>)
  const streamMediaFile = (filePath: string, req: express.Request, res: express.Response) => {
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Mídia ainda não preparada.' });
      return;
    }

    const fileSize = fs.statSync(filePath).size;
    const range = parseByteRange(req.headers.range, fileSize);

    if (range === 'unsatisfiable') {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }

    if (range) {
      res.writeHead(206, {
        'Content-Range': `bytes ${range.start}-${range.end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': range.end - range.start + 1,
        'Content-Type': 'video/mp4',
      });
    } else {
      res.writeHead(200, {
        'Accept-Ranges': 'bytes',
        'Content-Length': fileSize,
        'Content-Type': 'video/mp4',
      });
    }
    // pipeline fecha o arquivo quando o navegador aborta a requisicao (a cada seek do <video>);
    // com .pipe() cada aborto deixava um descritor de arquivo aberto
    pipeline(fs.createReadStream(filePath, range ? range : undefined), res, () => {});
  };

  app.get('/api/media/:videoId', (req, res) => {
    streamMediaFile(youtube.getCachedMediaPath(req.params.videoId), req, res);
  });

  // ==================== API: REMOCAO VOCAL IA (FASE 3) ====================

  app.get('/api/songs/:videoId/vocal-removal', (req, res) => {
    res.json(vocalRemoval.getStatus(req.params.videoId));
  });

  app.post('/api/songs/:videoId/vocal-removal', async (req, res) => {
    const { videoId } = req.params;
    try {
      const ffmpeg = await youtube.detectFfmpeg();
      if (!ffmpeg) {
        res.status(503).json({ error: 'FFmpeg não disponível para remoção vocal.' });
        return;
      }
      const sourcePath = await youtube.ensureMediaFile(videoId);
      const status = await vocalRemoval.generateInstrumental(videoId, sourcePath, ffmpeg);
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/media/:videoId/instrumental', (req, res) => {
    streamMediaFile(vocalRemoval.getInstrumentalPath(req.params.videoId), req, res);
  });

  // ==================== API: FILA COM ROTACAO JUSTA ====================

  app.get('/api/queue', (_req, res) => {
    res.json({
      currentItem: queueManager.getCurrentItem(),
      queue: queueManager.getQueue(),
    });
  });

  app.post('/api/queue', (req, res) => {
    const parsed = enqueueSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dados inválidos para adicionar música à fila.' });
      return;
    }

    const user = db.getUserById(parsed.data.userId);
    if (!user) {
      res.status(404).json({ error: 'Perfil de usuário não encontrado.' });
      return;
    }

    const url = parsed.data.url || `https://www.youtube.com/watch?v=${parsed.data.videoId}`;
    const thumbnailUrl =
      parsed.data.thumbnailUrl || `https://i.ytimg.com/vi/${parsed.data.videoId}/hqdefault.jpg`;

    // Registra no catalogo compartilhado do Git (incrementa playCount)
    const catalogSong = catalog.upsertSong({
      videoId: parsed.data.videoId,
      url,
      title: parsed.data.title,
      artist: parsed.data.artist || 'Artista desconhecido',
      channel: parsed.data.channel || '',
      durationSec: parsed.data.durationSec || 0,
      thumbnailUrl,
      incrementPlayCount: true,
    });

    const duetUser = parsed.data.duetUserId ? db.getUserById(parsed.data.duetUserId) : null;
    // Se o usuario favoritou esta musica com tom/andamento preferidos, aplica automaticamente!
    const savedFavorite = db.getFavorite(user.id, catalogSong.videoId);
    const resolvedPitch =
      parsed.data.pitchSemitones !== undefined
        ? parsed.data.pitchSemitones
        : (savedFavorite?.preferredPitch ?? 0);
    const resolvedTempo =
      parsed.data.tempoRate !== undefined
        ? parsed.data.tempoRate
        : (savedFavorite?.preferredTempo ?? 1.0);

    const { item, startedImmediately } = queueManager.addToQueue({
      videoId: catalogSong.videoId,
      url: catalogSong.url,
      title: catalogSong.title,
      artist: catalogSong.artist,
      thumbnailUrl: catalogSong.thumbnailUrl,
      durationSec: catalogSong.durationSec,
      user,
      duetUser,
      pitchSemitones: resolvedPitch,
      tempoRate: resolvedTempo,
      championshipId: parsed.data.championshipId ?? null,
      championshipMatchId: parsed.data.championshipMatchId ?? null,
    });

    hub.broadcastRoomState();
    hub.notifyTurnAlerts();

    // Pre-carrega em segundo plano a musica atual ou a proxima da fila
    if (startedImmediately || queueManager.getQueue()[0]?.id === item.id) {
      void prepareSong(item.videoId)
        .then(() => {
          const cur = queueManager.getCurrentItem();
          if (cur?.id === item.id) {
            queueManager.setCurrentStatus('ready');
            hub.broadcastRoomState();
          }
        })
        .catch(() => {
          // O host pode acionar /prepare explicitamente para exibir erro amigavel
        });
    }

    res.status(201).json({
      item,
      startedImmediately,
      position: queueManager.getUserPosition(user.id),
    });
  });

  app.patch('/api/queue/:id/pitch', (req, res) => {
    const pitch = Number(req.body?.pitchSemitones);
    if (!Number.isFinite(pitch)) {
      res.status(400).json({ error: 'Tom inválido.' });
      return;
    }
    const updated = queueManager.updatePitch(req.params.id, pitch);
    if (!updated) {
      res.status(404).json({ error: 'Item não encontrado na fila.' });
      return;
    }
    hub.broadcastRoomState();
    res.json(updated);
  });

  app.patch('/api/queue/:id/tempo', (req, res) => {
    const tempoRate = Number(req.body?.tempoRate);
    if (!Number.isFinite(tempoRate)) {
      res.status(400).json({ error: 'Andamento inválido.' });
      return;
    }
    const updated = queueManager.updateTempo(req.params.id, tempoRate);
    if (!updated) {
      res.status(404).json({ error: 'Item não encontrado na fila.' });
      return;
    }
    hub.broadcastRoomState();
    res.json(updated);
  });

  app.patch('/api/queue/:id/singer', (req, res) => {
    const parsed = assignSingerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dados inválidos para atribuir cantor.' });
      return;
    }

    if (parsed.data.requestedByUserId) {
      const requester = db.getUserById(parsed.data.requestedByUserId);
      if (!requester?.isAdmin) {
        res.status(403).json({ error: 'Apenas Admins podem alterar o cantor pelo smartphone.' });
        return;
      }
    }

    const singer = db.getUserById(parsed.data.userId);
    if (!singer) {
      res.status(404).json({ error: 'Perfil do cantor não encontrado.' });
      return;
    }

    const duetUser =
      parsed.data.duetUserId === undefined
        ? undefined
        : parsed.data.duetUserId === null || parsed.data.duetUserId === ''
          ? null
          : db.getUserById(parsed.data.duetUserId);

    const updated = queueManager.assignSinger(req.params.id, singer, {
      duetUser,
      clearDuet: parsed.data.duetUserId === null || parsed.data.duetUserId === '',
      championshipId: parsed.data.championshipId,
      championshipMatchId: parsed.data.championshipMatchId,
    });
    if (!updated) {
      res.status(404).json({ error: 'Música não encontrada no palco ou na fila.' });
      return;
    }

    hub.broadcastRoomState();
    hub.notifyTurnAlerts();
    res.json(updated);
  });

  app.post('/api/queue/reorder', (req, res) => {
    const parsed = reorderQueueSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dados inválidos para reordenar a fila.' });
      return;
    }

    if (parsed.data.requestedByUserId) {
      const requester = db.getUserById(parsed.data.requestedByUserId);
      if (!requester?.isAdmin) {
        res.status(403).json({ error: 'Apenas usuários Admin podem reorganizar a fila.' });
        return;
      }
    }

    const moved = queueManager.moveItem(parsed.data.itemId, parsed.data.action);
    if (!moved) {
      res.status(404).json({ error: 'Item não encontrado na fila.' });
      return;
    }

    hub.broadcastRoomState();
    hub.notifyTurnAlerts();
    res.json({ queue: queueManager.getQueue() });
  });

  app.delete('/api/queue/:id', (req, res) => {
    const requestedBy = req.query.requestedByUserId ? String(req.query.requestedByUserId) : null;
    if (requestedBy) {
      const requester = db.getUserById(requestedBy);
      if (!requester?.isAdmin) {
        res.status(403).json({ error: 'Apenas usuários Admin podem remover músicas pelo smartphone.' });
        return;
      }
    }

    const removed = queueManager.removeFromQueue(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Item não encontrado na fila.' });
      return;
    }
    hub.broadcastRoomState();
    hub.notifyTurnAlerts();
    res.status(204).end();
  });

  app.post('/api/queue/next', (_req, res) => {
    hub.clearAudienceVotes();
    const next = queueManager.advanceToNext();
    hub.broadcastRoomState();
    hub.notifyTurnAlerts();
    if (next) {
      void prepareSong(next.videoId)
        .then(() => {
          const cur = queueManager.getCurrentItem();
          if (cur?.id === next.id) {
            queueManager.setCurrentStatus('ready');
            hub.broadcastRoomState();
          }
        })
        .catch(() => {});
    }
    res.json({ currentItem: next, queue: queueManager.getQueue() });
  });

  // ==================== API: NOTAS, HISTORICO & RANKING ====================

  app.get('/api/performances', (req, res) => {
    const userId = req.query.userId ? String(req.query.userId) : undefined;
    res.json(db.listPerformances(userId, 50));
  });

  app.post('/api/performances', (req, res) => {
    const parsed = scoreSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Payload de pontuação inválido.' });
      return;
    }
    try {
      const record = db.recordPerformance(parsed.data);
      hub.broadcastRoomState();
      res.status(201).json(record);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/ranking', (_req, res) => {
    res.json(db.getRanking());
  });

  app.get('/api/recommendations', (req, res) => {
    const userId = req.query.userId ? String(req.query.userId) : undefined;
    res.json(buildRecommendations(db, catalog, userId, 8));
  });

  // ==================== API: MINI CAMPEONATOS ====================

  app.get('/api/championships', (_req, res) => {
    res.json(db.listChampionships());
  });

  app.post('/api/championships', (req, res) => {
    const parsed = createChampionshipSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Informe nome, formato e pelo menos 2 participantes.' });
      return;
    }
    try {
      const championship = db.createChampionship(parsed.data);
      hub.broadcastRoomState();
      res.status(201).json(championship);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/championships/:id/finish', (req, res) => {
    db.finishChampionship(req.params.id);
    hub.broadcastRoomState();
    res.json(db.getChampionship(req.params.id));
  });

  // ==================== API: CONTROLE REMOTO ADMIN (SMARTPHONE) ====================

  app.post('/api/remote/control', (req, res) => {
    const parsed = remoteControlSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Comando remoto inválido.' });
      return;
    }

    const user = db.getUserById(parsed.data.userId);
    if (!user) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }
    if (!user.isAdmin) {
      res.status(403).json({ error: 'Apenas usuários Admin podem controlar a reprodução pelo smartphone.' });
      return;
    }

    hub.sendToHosts({
      type: 'remote:command',
      payload: {
        action: parsed.data.action,
        byUserId: user.id,
        byUserName: user.name,
      },
    });

    res.json({ ok: true, action: parsed.data.action, by: user.name });
  });

  // ==================== API: FAVORITOS, ESTATISTICAS & MEDALHAS (FASE 3) ====================

  app.get('/api/users/:id/favorites', (req, res) => {
    res.json(db.listFavorites(req.params.id));
  });

  app.post('/api/users/:id/favorites', (req, res) => {
    const parsed = favoriteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dados inválidos para salvar favorito.' });
      return;
    }
    const fav = db.upsertFavorite({
      userId: req.params.id,
      ...parsed.data,
    });
    res.status(201).json(fav);
  });

  app.delete('/api/users/:id/favorites/:videoId', (req, res) => {
    db.removeFavorite(req.params.id, req.params.videoId);
    res.status(204).end();
  });

  app.get('/api/users/:id/stats', (req, res) => {
    const stats = db.getUserDetailedStats(req.params.id);
    if (!stats) {
      res.status(404).json({ error: 'Perfil não encontrado.' });
      return;
    }
    res.json(stats);
  });

  // ==================== API: REACOES AO VIVO & NOTA DA PLATEIA (FASE 3) ====================

  app.post('/api/stage/reaction', (req, res) => {
    const parsed = reactionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Reação inválida.' });
      return;
    }
    const event = {
      id: crypto.randomUUID(),
      ...parsed.data,
      createdAt: Date.now(),
    };
    hub.broadcast({ type: 'stage:reaction', payload: event });
    res.status(201).json(event);
  });

  app.get('/api/audience/votes', (_req, res) => {
    res.json(hub.getAudienceVotes());
  });

  app.post('/api/audience/vote', (req, res) => {
    const parsed = audienceVoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Voto inválido.' });
      return;
    }
    const summary = hub.recordAudienceVote(
      parsed.data.queueItemId,
      parsed.data.voterKey,
      parsed.data.score,
    );
    res.status(201).json(summary);
  });

  // ==================== API: GRAVACOES LOCAIS (FASE 3) ====================

  app.get('/api/recordings', (req, res) => {
    const userId = req.query.userId ? String(req.query.userId) : undefined;
    res.json(db.listRecordings(userId));
  });

  app.post('/api/recordings', (req, res) => {
    const parsed = recordingUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Payload de gravação inválido.' });
      return;
    }
    if (!db.getUserById(parsed.data.userId)) {
      res.status(404).json({ error: 'Perfil de usuário não encontrado.' });
      return;
    }
    try {
      fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
      const ext = parsed.data.mimeType.includes('ogg')
        ? 'ogg'
        : parsed.data.mimeType.includes('mp4')
          ? 'm4a'
          : 'webm';
      const fileName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      const base64Body = parsed.data.audioBase64.replace(/^data:[^,]*;base64,/, '');
      fs.writeFileSync(path.join(RECORDINGS_DIR, fileName), Buffer.from(base64Body, 'base64'));

      const record = db.createRecording({
        userId: parsed.data.userId,
        videoId: parsed.data.videoId,
        songTitle: parsed.data.songTitle,
        songArtist: parsed.data.songArtist,
        scoreTotal: parsed.data.scoreTotal,
        durationSec: parsed.data.durationSec,
        fileName,
      });
      res.status(201).json(record);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/recordings/:id/audio', (req, res) => {
    const fileName = db.getRecordingFile(req.params.id);
    if (!fileName) {
      res.status(404).json({ error: 'Gravação não encontrada.' });
      return;
    }
    const fullPath = path.join(RECORDINGS_DIR, fileName);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Arquivo de gravação ausente no disco.' });
      return;
    }
    const contentType = fileName.endsWith('.ogg')
      ? 'audio/ogg'
      : fileName.endsWith('.m4a')
        ? 'audio/mp4'
        : 'audio/webm';
    res.setHeader('Content-Type', contentType);
    fs.createReadStream(fullPath).pipe(res);
  });

  app.delete('/api/recordings/:id', (req, res) => {
    const fileName = db.deleteRecording(req.params.id);
    if (fileName) {
      const fullPath = path.join(RECORDINGS_DIR, fileName);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    }
    res.status(204).end();
  });

  // ==================== FRONTEND ESTATICO (PRODUCAO) ====================

  if (fs.existsSync(CLIENT_DIST_DIR)) {
    app.use(express.static(CLIENT_DIST_DIR));
    app.get(/^\/(?!api|ws).*/, (_req, res) => {
      res.sendFile(path.join(CLIENT_DIST_DIR, 'index.html'));
    });
  }

  await new Promise<void>((resolve) => {
    server.listen(port, '0.0.0.0', () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  return {
    httpServer: server,
    port: actualPort,
    protocol,
    localIp,
    close: async () => {
      hub.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

// Execucao direta via CLI (node dist/server/index.js ou tsx server/src/index.ts)
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'));

if (isDirectRun) {
  startKaraokeServer()
    .then(({ protocol, port, localIp }) => {
      console.log('');
      console.log('=======================================================');
      console.log('  🎤 KARAOKÊ INTERATIVO PRONTO!');
      console.log(`  💻 Computador : ${protocol}://localhost:${port}`);
      console.log(`  📱 Smartphone : ${protocol}://${localIp}:${port}/mobile`);
      console.log('=======================================================');
      console.log('');
    })
    .catch((err) => {
      console.error('Erro ao iniciar servidor do Karaokê Interativo:', err);
      process.exit(1);
    });
}
