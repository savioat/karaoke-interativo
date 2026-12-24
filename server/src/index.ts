import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import express from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { CLIENT_DIST_DIR, ensureRuntimeDirs } from './config/paths.js';
import { ensureLocalTlsCertificate } from './services/tls.js';
import { CatalogStore } from './services/catalogStore.js';
import { KaraokeDatabase } from './services/database.js';
import { QueueManager } from './services/queueManager.js';
import { YouTubeService } from './services/ytdlp.js';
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

const updateUserSchema = createUserSchema.partial();

const enqueueSchema = z.object({
  videoId: z.string().min(5).max(32),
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

  const app = express();
  app.use(express.json({ limit: '2mb' }));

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
  app.get('/api/media/:videoId', (req, res) => {
    const { videoId } = req.params;
    const mediaPath = youtube.getCachedMediaPath(videoId);
    if (!fs.existsSync(mediaPath)) {
      res.status(404).json({ error: 'Mídia ainda não preparada. Chame /prepare primeiro.' });
      return;
    }

    const stat = fs.statSync(mediaPath);
    const fileSize = stat.size;
    const range = req.headers.range;

    if (range) {
      const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(startStr, 10);
      const end = endStr ? parseInt(endStr, 10) : fileSize - 1;
      const chunkSize = end - start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': 'video/mp4',
      });
      fs.createReadStream(mediaPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': 'video/mp4',
      });
      fs.createReadStream(mediaPath).pipe(res);
    }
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

    const { item, startedImmediately } = queueManager.addToQueue({
      videoId: catalogSong.videoId,
      url: catalogSong.url,
      title: catalogSong.title,
      artist: catalogSong.artist,
      thumbnailUrl: catalogSong.thumbnailUrl,
      durationSec: catalogSong.durationSec,
      user,
      duetUser,
      pitchSemitones: parsed.data.pitchSemitones ?? 0,
      tempoRate: parsed.data.tempoRate ?? 1.0,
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
