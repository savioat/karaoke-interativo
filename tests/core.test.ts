import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatWhatsAppDisplay,
  isValidWhatsApp,
  normalizeSongSignature,
  normalizeWhatsApp,
  parseYouTubeTitle,
} from '../shared/normalization.js';
import { CatalogStore } from '../server/src/services/catalogStore.js';
import { QueueManager } from '../server/src/services/queueManager.js';
import { KaraokeDatabase } from '../server/src/services/database.js';
import { analyzePcmSamples } from '../server/src/services/dspAnalyzer.js';
import { detectPitchYin, VocalScoringSession } from '../client/src/audio/scoringEngine.js';
import { combineDuetScores } from '../client/src/audio/audioEngine.js';
import { startKaraokeServer } from '../server/src/index.js';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'karaoke-test-'));
}

function generateSineWave(freqHz: number, sampleRate: number, durationSec: number, amp = 0.25): Float32Array {
  const len = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

describe('Normalização de músicas e WhatsApp', () => {
  it('normaliza assinaturas removendo sufixos de karaokê e detecta versões iguais', () => {
    const sig1 = normalizeSongSignature('Evidências (Karaokê Oficial HD)', 'Chitãozinho & Xororó');
    const sig2 = normalizeSongSignature('Chitaozinho e Xororo - Evidencias [Sem Voz]', '');
    expect(sig1).toContain('evidencias');
    expect(sig2).toContain('evidencias');
  });

  it('extrai artista e título de títulos do YouTube', () => {
    const parsed = parseYouTubeTitle('Queen - Bohemian Rhapsody (Karaoke with Lyrics HD)', 'Karaoke Channel');
    expect(parsed.artist).toBe('Queen');
    expect(parsed.title).toBe('Bohemian Rhapsody');
  });

  it('valida e formata WhatsApp brasileiro e internacional', () => {
    expect(isValidWhatsApp('(11) 99999-8888')).toBe(true);
    expect(normalizeWhatsApp('(11) 99999-8888')).toBe('+5511999998888');
    expect(formatWhatsAppDisplay('+5511999998888')).toBe('+55 (11) 99999-8888');
    expect(isValidWhatsApp('12345')).toBe(false);
  });
});

describe('Catálogo compartilhado (Git) e deduplicação', () => {
  it('persiste música em JSON e sugere versão já catalogada ao encontrar similar', () => {
    const dir = createTempDir();
    const store = new CatalogStore(dir);

    store.upsertSong({
      videoId: 'abc12345678',
      url: 'https://www.youtube.com/watch?v=abc12345678',
      title: 'Tempo Perdido',
      artist: 'Legião Urbana',
      durationSec: 300,
      incrementPlayCount: true,
    });

    // Recarrega do disco para garantir persistencia
    const reloaded = new CatalogStore(dir);
    const match = reloaded.findSimilarVersion('Tempo Perdido (Karaokê HD)', 'Legiao Urbana', 'xyz99999999');
    expect(match?.videoId).toBe('abc12345678');
    expect(match?.playCount).toBe(1);
  });
});

describe('Rotação justa da fila', () => {
  it('intercala cantores para impedir monopólio da fila', () => {
    const qm = new QueueManager();
    const ana = {
      id: 'u1',
      name: 'Ana',
      whatsapp: '+5511999991111',
      whatsappOptIn: true,
      avatarColor: '#ec4899',
      avatarEmoji: '🎤',
      createdAt: new Date().toISOString(),
    };
    const bruno = {
      id: 'u2',
      name: 'Bruno',
      whatsapp: '+5511999992222',
      whatsappOptIn: true,
      avatarColor: '#06b6d4',
      avatarEmoji: '🎸',
      createdAt: new Date().toISOString(),
    };

    qm.addToQueue({ videoId: 'v1', url: '', title: 'Ana 1', artist: 'A', thumbnailUrl: '', durationSec: 180, user: ana });
    qm.addToQueue({ videoId: 'v2', url: '', title: 'Ana 2', artist: 'A', thumbnailUrl: '', durationSec: 180, user: ana });
    qm.addToQueue({ videoId: 'v3', url: '', title: 'Ana 3', artist: 'A', thumbnailUrl: '', durationSec: 180, user: ana });
    qm.addToQueue({ videoId: 'v4', url: '', title: 'Bruno 1', artist: 'B', thumbnailUrl: '', durationSec: 180, user: bruno });

    // Ana ja esta no palco (Ana 1); na fila, Bruno 1 deve passar na frente de Ana 2
    const pending = qm.getQueue();
    expect(pending[0].title).toBe('Bruno 1');
    expect(pending[1].title).toBe('Ana 2');
    expect(pending[2].title).toBe('Ana 3');
  });
});

describe('Análise DSP e Motor de Notas Vocais', () => {
  it('detecta tonalidade C Maior em acorde sintético e calcula ganho de normalização', () => {
    const sr = 16_000;
    const len = sr * 3;
    const samples = new Float32Array(len);
    // Acorde de Do Maior (C4=261.63, E4=329.63, G4=392.00)
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      samples[i] =
        0.15 * Math.sin(2 * Math.PI * 261.63 * t) +
        0.12 * Math.sin(2 * Math.PI * 329.63 * t) +
        0.14 * Math.sin(2 * Math.PI * 392.0 * t);
    }

    const analysis = analyzePcmSamples(samples, sr);
    expect(analysis.scalePitchClasses).toContain(0); // C
    expect(analysis.scalePitchClasses).toContain(4); // E
    expect(analysis.scalePitchClasses).toContain(7); // G
    expect(analysis.recommendedGainDb).toBeGreaterThanOrEqual(-12);
    expect(analysis.recommendedGainDb).toBeLessThanOrEqual(12);
  });

  it('detecta pitch exato com YIN e dá nota alta para voz afinada vs zero para silêncio', () => {
    const sr = 44_100;
    const a4Frame = generateSineWave(440, sr, 2048 / sr, 0.25);
    const pitch = detectPitchYin(a4Frame, sr);
    expect(pitch.frequencyHz).not.toBeNull();
    expect(Math.abs((pitch.frequencyHz ?? 0) - 440)).toBeLessThan(3);

    const analysis = {
      version: 1,
      keyIndex: 0,
      keyName: 'C Maior',
      mode: 'major' as const,
      scalePitchClasses: [0, 2, 4, 5, 7, 9, 11],
      chromaProfile: new Array(12).fill(0.5),
      bpm: 120,
      integratedLufs: -14,
      recommendedGainDb: 0,
      peakDbfs: -2,
      durationSec: 10,
      windowSec: 0.5,
      energyProfile: new Array(20).fill(0.8),
      activeThreshold: 0.22,
      analyzedAt: new Date().toISOString(),
    };

    // Voz afinada em A4 (pertence a C Maior)
    const goodSession = new VocalScoringSession(analysis, 0);
    for (let i = 0; i < 30; i++) {
      goodSession.ingestFrame(a4Frame, sr, i * 0.1, 0);
    }
    const goodScore = goodSession.finalize();
    expect(goodScore.total).toBeGreaterThanOrEqual(85);
    expect(['S', 'A']).toContain(goodScore.grade);

    // Silencio
    const silentSession = new VocalScoringSession(analysis, 0);
    const silence = new Float32Array(2048);
    for (let i = 0; i < 30; i++) {
      silentSession.ingestFrame(silence, sr, i * 0.1, 0);
    }
    expect(silentSession.finalize().total).toBe(0);
  });
});

describe('SQLite: Perfis com WhatsApp, Ranking e Mini Campeonatos', () => {
  it('gerencia campeonato mata-mata com progressão automática de rodadas', async () => {
    const dir = createTempDir();
    const db = new KaraokeDatabase(path.join(dir, 'test.sqlite'));
    await db.init();

    const u1 = db.createUser({ name: 'Carla', whatsapp: '11988887777' });
    const u2 = db.createUser({ name: 'Diego', whatsapp: '11977776666' });
    expect(u1.whatsapp).toBe('+5511988887777');

    const champ = db.createChampionship({
      name: 'Copa Teste',
      format: 'knockout',
      participantIds: [u1.id, u2.id],
    });
    expect(champ.matches.length).toBe(1);
    const match = champ.matches[0];

    const baseScore = {
      pitchAccuracy: 90,
      pitchStability: 88,
      rhythmPresence: 85,
      dynamicsControl: 90,
      grade: 'A' as const,
      feedback: 'Ótimo',
      activeFrames: 120,
      voicedRatio: 0.7,
    };

    db.recordPerformance({
      userId: match.playerAId,
      videoId: 'vid1',
      songTitle: 'Música 1',
      songArtist: 'Artista 1',
      pitchSemitones: 0,
      micSource: 'smartphone',
      score: { ...baseScore, total: 91 },
      championshipId: champ.id,
      championshipMatchId: match.id,
    });

    db.recordPerformance({
      userId: match.playerBId!,
      videoId: 'vid2',
      songTitle: 'Música 2',
      songArtist: 'Artista 2',
      pitchSemitones: 0,
      micSource: 'notebook',
      score: { ...baseScore, total: 82 },
      championshipId: champ.id,
      championshipMatchId: match.id,
    });

    const finished = db.getChampionship(champ.id)!;
    expect(finished.status).toBe('completed');
    expect(finished.matches[0].winnerId).toBe(match.playerAId);
    expect(finished.standings[0].userId).toBe(match.playerAId);
  });
});

describe('Integração HTTP do servidor', () => {
  it('responde endpoints de info, usuários, fila, notas e recomendações', async () => {
    const dir = createTempDir();
    const srv = await startKaraokeServer({
      port: 0,
      useHttps: false,
      dbPath: path.join(dir, 'int.sqlite'),
      catalogDir: path.join(dir, 'catalog'),
    });

    try {
      const base = `http://127.0.0.1:${srv.port}`;

      const infoRes = await fetch(`${base}/api/info`);
      expect(infoRes.status).toBe(200);
      const info = (await infoRes.json()) as { qrCodeDataUrl: string };
      expect(info.qrCodeDataUrl).toContain('data:image/png;base64,');

      const userRes = await fetch(`${base}/api/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Marina', whatsapp: '21999990000' }),
      });
      expect(userRes.status).toBe(201);
      const user = (await userRes.json()) as { id: string; whatsapp: string };
      expect(user.whatsapp).toBe('+5521999990000');

      const queueRes = await fetch(`${base}/api/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: 'testvid1234',
          title: 'Evidências',
          artist: 'Chitãozinho & Xororó',
          userId: user.id,
        }),
      });
      expect(queueRes.status).toBe(201);

      const recsRes = await fetch(`${base}/api/recommendations?userId=${user.id}`);
      expect(recsRes.status).toBe(200);
      const recs = (await recsRes.json()) as unknown[];
      expect(recs.length).toBeGreaterThan(0);

      // Primeiro perfil nasce Admin e pode enviar comandos remotos
      const adminCmdRes = await fetch(`${base}/api/remote/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, action: 'toggle_play' }),
      });
      expect(adminCmdRes.status).toBe(200);

      // Segundo perfil nasce comum (nao-admin) e recebe 403 ao tentar controlar reproducao
      const guestRes = await fetch(`${base}/api/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Convidado', whatsapp: '21988881111' }),
      });
      const guest = (await guestRes.json()) as { id: string; isAdmin: boolean };
      expect(guest.isAdmin).toBe(false);

      const deniedCmdRes = await fetch(`${base}/api/remote/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: guest.id, action: 'next' }),
      });
      expect(deniedCmdRes.status).toBe(403);

      // Adiciona mais 2 musicas na fila para testar reordenacao Admin e troca de cantor
      const q2Res = await fetch(`${base}/api/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: 'vid22222222', title: 'Música B', artist: 'B', userId: user.id }),
      });
      const q2 = (await q2Res.json()) as { item: { id: string } };

      const q3Res = await fetch(`${base}/api/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: 'vid33333333', title: 'Música C', artist: 'C', userId: guest.id }),
      });
      const q3 = (await q3Res.json()) as { item: { id: string } };

      // Convidado nao-admin nao pode reordenar a fila
      const deniedReorder = await fetch(`${base}/api/queue/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: q3.item.id, action: 'top', requestedByUserId: guest.id }),
      });
      expect(deniedReorder.status).toBe(403);

      // Admin pode mover q2 para o topo da fila
      const okReorder = await fetch(`${base}/api/queue/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: q2.item.id, action: 'top', requestedByUserId: user.id }),
      });
      expect(okReorder.status).toBe(200);
      const reordered = (await okReorder.json()) as { queue: Array<{ id: string }> };
      expect(reordered.queue[0].id).toBe(q2.item.id);

      // Admin pode trocar o cantor de uma musica na fila
      const assignRes = await fetch(`${base}/api/queue/${q2.item.id}/singer`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: guest.id, requestedByUserId: user.id }),
      });
      expect(assignRes.status).toBe(200);
      const assigned = (await assignRes.json()) as { userId: string };
      expect(assigned.userId).toBe(guest.id);

      // Cria campeonato ativo e registra nota SEM championshipMatchId -> deve contar automaticamente!
      const champRes = await fetch(`${base}/api/championships`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Copa Automática',
          format: 'round_robin',
          participantIds: [user.id, guest.id],
        }),
      });
      expect(champRes.status).toBe(201);

      const perfRes = await fetch(`${base}/api/performances`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: user.id,
          videoId: 'testvid1234',
          songTitle: 'Evidências',
          songArtist: 'Chitãozinho & Xororó',
          pitchSemitones: 0,
          micSource: 'notebook',
          score: {
            total: 88.5,
            pitchAccuracy: 90,
            pitchStability: 87,
            rhythmPresence: 88,
            dynamicsControl: 89,
            grade: 'A',
            feedback: 'Muito bom',
            activeFrames: 90,
            voicedRatio: 0.65,
          },
        }),
      });
      expect(perfRes.status).toBe(201);
      const perf = (await perfRes.json()) as { championshipId: string | null; championshipMatchId: string | null };
      expect(perf.championshipId).not.toBeNull();
      expect(perf.championshipMatchId).not.toBeNull();

      // Fase 2: Modo Dueto, Tempo e Cache Offline
      const duetQueueRes = await fetch(`${base}/api/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: 'duetvid1234',
          title: 'Shallow',
          artist: 'Dueto',
          userId: user.id,
          duetUserId: guest.id,
          tempoRate: 0.9,
        }),
      });
      expect(duetQueueRes.status).toBe(201);
      const duetQueued = (await duetQueueRes.json()) as {
        item: { id: string; duetUserId: string | null; tempoRate: number };
      };
      expect(duetQueued.item.duetUserId).toBe(guest.id);
      expect(duetQueued.item.tempoRate).toBe(0.9);

      const tempoRes = await fetch(`${base}/api/queue/${duetQueued.item.id}/tempo`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tempoRate: 1.15 }),
      });
      expect(tempoRes.status).toBe(200);
      const tempoUpdated = (await tempoRes.json()) as { tempoRate: number };
      expect(tempoUpdated.tempoRate).toBe(1.15);

      const offlineStatusRes = await fetch(`${base}/api/offline/status`);
      expect(offlineStatusRes.status).toBe(200);
      const offlineStatus = (await offlineStatusRes.json()) as { totalCachedSongs: number };
      expect(typeof offlineStatus.totalCachedSongs).toBe('number');

      const offlineSearchRes = await fetch(`${base}/api/youtube/search?q=evidencias&offline=1`);
      expect(offlineSearchRes.status).toBe(200);

      // Valida combinacao de nota de Dueto
      const duetCombined = combineDuetScores(
        {
          total: 86,
          pitchAccuracy: 88,
          pitchStability: 84,
          rhythmPresence: 85,
          dynamicsControl: 87,
          grade: 'A',
          feedback: '',
          activeFrames: 60,
          voicedRatio: 0.6,
        },
        {
          total: 84,
          pitchAccuracy: 82,
          pitchStability: 86,
          rhythmPresence: 84,
          dynamicsControl: 84,
          grade: 'A',
          feedback: '',
          activeFrames: 55,
          voicedRatio: 0.58,
        },
      );
      expect(duetCombined.total).toBeGreaterThanOrEqual(85);
      expect(duetCombined.activeFrames).toBe(115);

      // Fase 3: Favoritos com tom salvo + aplicacao automatica ao adicionar na fila
      const favRes = await fetch(`${base}/api/users/${user.id}/favorites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: 'favvid12345',
          title: 'Aquarela',
          artist: 'Toquinho',
          preferredPitch: -2,
          preferredTempo: 0.9,
        }),
      });
      expect(favRes.status).toBe(201);

      const favQueueRes = await fetch(`${base}/api/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: 'favvid12345',
          title: 'Aquarela',
          artist: 'Toquinho',
          userId: user.id,
        }),
      });
      const favQueued = (await favQueueRes.json()) as {
        item: { pitchSemitones: number; tempoRate: number };
      };
      expect(favQueued.item.pitchSemitones).toBe(-2);
      expect(favQueued.item.tempoRate).toBe(0.9);

      // Fase 3: Reacoes ao vivo + Nota da Plateia
      const reactRes = await fetch(`${base}/api/stage/reaction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emoji: '🔥', label: 'Show', sound: 'cheer', byUserName: 'Marina' }),
      });
      expect(reactRes.status).toBe(201);

      const vote1 = await fetch(`${base}/api/audience/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ queueItemId: duetQueued.item.id, voterKey: 'v1', score: 100 }),
      });
      expect(vote1.status).toBe(201);
      const vote2 = await fetch(`${base}/api/audience/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ queueItemId: duetQueued.item.id, voterKey: 'v2', score: 80 }),
      });
      const voteSummary = (await vote2.json()) as { voteCount: number; avgScore: number };
      expect(voteSummary.voteCount).toBe(2);
      expect(voteSummary.avgScore).toBe(90);

      // Fase 3: Gravacao local + Medalhas/Estatisticas + Status IA Vocal
      const recRes = await fetch(`${base}/api/recordings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: user.id,
          videoId: 'testvid1234',
          songTitle: 'Evidências',
          songArtist: 'Chitãozinho & Xororó',
          scoreTotal: 88.5,
          durationSec: 12.4,
          audioBase64: `data:audio/webm;base64,${Buffer.from('fake-webm-audio-data-for-test').toString('base64')}`,
          mimeType: 'audio/webm',
        }),
      });
      expect(recRes.status).toBe(201);
      const createdRec = (await recRes.json()) as { id: string };

      const statsRes = await fetch(`${base}/api/users/${user.id}/stats`);
      expect(statsRes.status).toBe(200);
      const stats = (await statsRes.json()) as {
        badges: Array<{ id: string; unlocked: boolean }>;
        favorites: unknown[];
        recordings: unknown[];
      };
      expect(stats.badges.find((b) => b.id === 'first-song')?.unlocked).toBe(true);
      expect(stats.badges.find((b) => b.id === 'collector')?.unlocked).toBe(true);
      expect(stats.favorites.length).toBe(1);
      expect(stats.recordings.length).toBe(1);

      const delRecRes = await fetch(`${base}/api/recordings/${createdRec.id}`, { method: 'DELETE' });
      expect(delRecRes.status).toBe(204);

      const vrRes = await fetch(`${base}/api/songs/testvid1234/vocal-removal`);
      expect(vrRes.status).toBe(200);

      // Tutorial integrado (README.md com secao AudioRelay para todas plataformas)
      const docRes = await fetch(`${base}/api/docs/readme`);
      expect(docRes.status).toBe(200);
      const doc = (await docRes.json()) as { markdown: string };
      expect(doc.markdown).toContain('AudioRelay');
      expect(doc.markdown).toContain('Linux');
      expect(doc.markdown).toContain('Windows');
      expect(doc.markdown).toContain('macOS');
    } finally {
      await srv.close();
    }
  });
});
