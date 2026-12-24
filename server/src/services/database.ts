import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import type {
  Championship,
  ChampionshipFormat,
  ChampionshipMatch,
  ChampionshipStanding,
  PerformanceRecord,
  RankingEntry,
  ScoreBreakdown,
  UserBadge,
  UserDetailedStats,
  UserFavorite,
  UserProfile,
  UserRecording,
} from '../../../shared/types.js';
import { isValidWhatsApp, normalizeWhatsApp } from '../../../shared/normalization.js';
import { DB_PATH } from '../config/paths.js';

const AVATAR_COLORS = [
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#3b82f6',
  '#14b8a6',
];
const AVATAR_EMOJIS = ['🎤', '🎸', '🌟', '🔥', '🎧', '👑', '🎶', '⚡', '🦋', '🚀'];

export class KaraokeDatabase {
  private db!: SqlJsDatabase;
  private readonly dbPath: string;

  constructor(dbPath: string = DB_PATH) {
    this.dbPath = dbPath;
  }

  public async init(): Promise<void> {
    const SQL = await initSqlJs();
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });

    if (fs.existsSync(this.dbPath)) {
      const buffer = fs.readFileSync(this.dbPath);
      this.db = new SQL.Database(buffer);
    } else {
      this.db = new SQL.Database();
    }

    this.migrate();
    this.save();
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        whatsapp TEXT NOT NULL,
        whatsapp_opt_in INTEGER NOT NULL DEFAULT 1,
        is_admin INTEGER NOT NULL DEFAULT 0,
        avatar_color TEXT NOT NULL,
        avatar_emoji TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS performances (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        song_title TEXT NOT NULL,
        song_artist TEXT NOT NULL,
        pitch_semitones INTEGER NOT NULL DEFAULT 0,
        mic_source TEXT NOT NULL DEFAULT 'notebook',
        score_total REAL NOT NULL,
        score_pitch_accuracy REAL NOT NULL,
        score_pitch_stability REAL NOT NULL,
        score_rhythm_presence REAL NOT NULL,
        score_dynamics_control REAL NOT NULL,
        score_grade TEXT NOT NULL,
        score_feedback TEXT NOT NULL,
        active_frames INTEGER NOT NULL DEFAULT 0,
        voiced_ratio REAL NOT NULL DEFAULT 0,
        championship_id TEXT,
        championship_match_id TEXT,
        performed_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS championships (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        format TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS championship_participants (
        championship_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        PRIMARY KEY(championship_id, user_id),
        FOREIGN KEY(championship_id) REFERENCES championships(id) ON DELETE CASCADE,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS championship_matches (
        id TEXT PRIMARY KEY,
        championship_id TEXT NOT NULL,
        round_number INTEGER NOT NULL,
        match_order INTEGER NOT NULL,
        player_a_id TEXT NOT NULL,
        player_b_id TEXT,
        player_a_score REAL,
        player_b_score REAL,
        winner_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        FOREIGN KEY(championship_id) REFERENCES championships(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS user_favorites (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        thumbnail_url TEXT NOT NULL,
        preferred_pitch INTEGER NOT NULL DEFAULT 0,
        preferred_tempo REAL NOT NULL DEFAULT 1.0,
        created_at TEXT NOT NULL,
        UNIQUE(user_id, video_id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS user_recordings (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        song_title TEXT NOT NULL,
        song_artist TEXT NOT NULL,
        score_total REAL NOT NULL DEFAULT 0,
        duration_sec REAL NOT NULL DEFAULT 0,
        file_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);

    // Migracao idempotente para bancos ja criados antes do suporte a Admin
    const cols = this.queryAll<{ name: string }>(`PRAGMA table_info(users)`);
    if (!cols.some((c) => c.name === 'is_admin')) {
      this.db.run(`ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0`);
    }
  }

  private save(): void {
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
  }

  private queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    stmt.bind(params as (string | number | null | Uint8Array)[]);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    stmt.free();
    return rows;
  }

  private queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | null {
    const rows = this.queryAll<T>(sql, params);
    return rows[0] ?? null;
  }

  // ==================== USERS ====================

  public listUsers(): UserProfile[] {
    const rows = this.queryAll<{
      id: string;
      name: string;
      whatsapp: string;
      whatsapp_opt_in: number;
      is_admin: number;
      avatar_color: string;
      avatar_emoji: string;
      created_at: string;
      songs_sung: number;
      avg_score: number | null;
      best_score: number | null;
    }>(`
      SELECT
        u.*,
        COUNT(p.id) AS songs_sung,
        ROUND(AVG(p.score_total), 1) AS avg_score,
        ROUND(MAX(p.score_total), 1) AS best_score
      FROM users u
      LEFT JOIN performances p ON p.user_id = u.id
      GROUP BY u.id
      ORDER BY u.created_at ASC
    `);

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      whatsapp: r.whatsapp,
      whatsappOptIn: Boolean(r.whatsapp_opt_in),
      isAdmin: Boolean(r.is_admin),
      avatarColor: r.avatar_color,
      avatarEmoji: r.avatar_emoji,
      createdAt: r.created_at,
      stats: {
        songsSung: Number(r.songs_sung ?? 0),
        avgScore: Number(r.avg_score ?? 0),
        bestScore: Number(r.best_score ?? 0),
      },
    }));
  }

  public getUserById(id: string): UserProfile | null {
    return this.listUsers().find((u) => u.id === id) ?? null;
  }

  public createUser(input: {
    name: string;
    whatsapp: string;
    whatsappOptIn?: boolean;
    isAdmin?: boolean;
    avatarColor?: string;
    avatarEmoji?: string;
  }): UserProfile {
    const name = input.name.trim();
    if (!name) throw new Error('Nome do perfil é obrigatório.');
    if (!isValidWhatsApp(input.whatsapp)) {
      throw new Error('WhatsApp inválido. Informe DDD + número (ex.: 11999998888 ou +5511999998888).');
    }

    const whatsapp = normalizeWhatsApp(input.whatsapp);
    const id = crypto.randomUUID();
    const existingCount = this.listUsers().length;
    const avatarColor = input.avatarColor || AVATAR_COLORS[existingCount % AVATAR_COLORS.length];
    const avatarEmoji = input.avatarEmoji || AVATAR_EMOJIS[existingCount % AVATAR_EMOJIS.length];
    const createdAt = new Date().toISOString();
    const optIn = input.whatsappOptIn !== false ? 1 : 0;
    // Primeiro perfil criado nasce como Admin se nao especificado explicitamente
    const isAdmin = input.isAdmin !== undefined ? (input.isAdmin ? 1 : 0) : existingCount === 0 ? 1 : 0;

    this.db.run(
      `INSERT INTO users (id, name, whatsapp, whatsapp_opt_in, is_admin, avatar_color, avatar_emoji, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, name, whatsapp, optIn, isAdmin, avatarColor, avatarEmoji, createdAt],
    );
    this.save();

    return {
      id,
      name,
      whatsapp,
      whatsappOptIn: Boolean(optIn),
      isAdmin: Boolean(isAdmin),
      avatarColor,
      avatarEmoji,
      createdAt,
      stats: { songsSung: 0, avgScore: 0, bestScore: 0 },
    };
  }

  public updateUser(
    id: string,
    input: {
      name?: string;
      whatsapp?: string;
      whatsappOptIn?: boolean;
      isAdmin?: boolean;
      avatarColor?: string;
      avatarEmoji?: string;
    },
  ): UserProfile {
    const current = this.getUserById(id);
    if (!current) throw new Error('Perfil não encontrado.');

    const name = input.name !== undefined ? input.name.trim() : current.name;
    if (!name) throw new Error('Nome do perfil não pode ficar vazio.');

    let whatsapp = current.whatsapp;
    if (input.whatsapp !== undefined) {
      if (!isValidWhatsApp(input.whatsapp)) {
        throw new Error('WhatsApp inválido. Informe DDD + número.');
      }
      whatsapp = normalizeWhatsApp(input.whatsapp);
    }

    const whatsappOptIn =
      input.whatsappOptIn !== undefined ? (input.whatsappOptIn ? 1 : 0) : current.whatsappOptIn ? 1 : 0;
    const isAdmin =
      input.isAdmin !== undefined ? (input.isAdmin ? 1 : 0) : current.isAdmin ? 1 : 0;
    const avatarColor = input.avatarColor ?? current.avatarColor;
    const avatarEmoji = input.avatarEmoji ?? current.avatarEmoji;

    this.db.run(
      `UPDATE users SET name = ?, whatsapp = ?, whatsapp_opt_in = ?, is_admin = ?, avatar_color = ?, avatar_emoji = ? WHERE id = ?`,
      [name, whatsapp, whatsappOptIn, isAdmin, avatarColor, avatarEmoji, id],
    );
    this.save();

    return this.getUserById(id)!;
  }

  public deleteUser(id: string): void {
    this.db.run(`DELETE FROM performances WHERE user_id = ?`, [id]);
    this.db.run(`DELETE FROM championship_participants WHERE user_id = ?`, [id]);
    this.db.run(`DELETE FROM users WHERE id = ?`, [id]);
    this.save();
  }

  // ==================== PERFORMANCES & RANKING ====================

  public recordPerformance(input: {
    userId: string;
    videoId: string;
    songTitle: string;
    songArtist: string;
    pitchSemitones: number;
    micSource: 'notebook' | 'smartphone' | 'both';
    score: ScoreBreakdown;
    championshipId?: string | null;
    championshipMatchId?: string | null;
  }): PerformanceRecord {
    const user = this.getUserById(input.userId);
    if (!user) throw new Error('Usuário não encontrado para registrar nota.');

    // Se houver um campeonato ativo e a musica nao veio vinculada a um confronto especifico,
    // vincula automaticamente ao proximo confronto pendente do participante nesse campeonato!
    let resolvedChampionshipId = input.championshipId ?? null;
    let resolvedMatchId = input.championshipMatchId ?? null;

    if (!resolvedMatchId) {
      const activeChamp = this.getActiveChampionship();
      if (activeChamp && activeChamp.participantIds.includes(input.userId)) {
        const pendingMatch = activeChamp.matches.find(
          (m) =>
            m.status !== 'completed' &&
            ((m.playerAId === input.userId && m.playerAScore === null) ||
              (m.playerBId === input.userId && m.playerBScore === null)),
        );
        if (pendingMatch) {
          resolvedChampionshipId = activeChamp.id;
          resolvedMatchId = pendingMatch.id;
        }
      }
    }

    const id = crypto.randomUUID();
    const performedAt = new Date().toISOString();

    this.db.run(
      `INSERT INTO performances (
        id, user_id, video_id, song_title, song_artist, pitch_semitones, mic_source,
        score_total, score_pitch_accuracy, score_pitch_stability, score_rhythm_presence,
        score_dynamics_control, score_grade, score_feedback, active_frames, voiced_ratio,
        championship_id, championship_match_id, performed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.userId,
        input.videoId,
        input.songTitle,
        input.songArtist,
        input.pitchSemitones,
        input.micSource,
        input.score.total,
        input.score.pitchAccuracy,
        input.score.pitchStability,
        input.score.rhythmPresence,
        input.score.dynamicsControl,
        input.score.grade,
        input.score.feedback,
        input.score.activeFrames,
        input.score.voicedRatio,
        resolvedChampionshipId,
        resolvedMatchId,
        performedAt,
      ],
    );

    if (resolvedMatchId) {
      this.applyPerformanceToMatch(resolvedMatchId, input.userId, input.score.total);
    }

    this.save();

    return {
      id,
      userId: user.id,
      userName: user.name,
      userAvatarEmoji: user.avatarEmoji,
      userAvatarColor: user.avatarColor,
      videoId: input.videoId,
      songTitle: input.songTitle,
      songArtist: input.songArtist,
      pitchSemitones: input.pitchSemitones,
      micSource: input.micSource,
      score: input.score,
      championshipId: resolvedChampionshipId,
      championshipMatchId: resolvedMatchId,
      performedAt,
    };
  }

  public listPerformances(userId?: string, limit = 50): PerformanceRecord[] {
    const sql = userId
      ? `SELECT p.*, u.name AS user_name, u.avatar_emoji, u.avatar_color
         FROM performances p JOIN users u ON u.id = p.user_id
         WHERE p.user_id = ?
         ORDER BY p.performed_at DESC LIMIT ?`
      : `SELECT p.*, u.name AS user_name, u.avatar_emoji, u.avatar_color
         FROM performances p JOIN users u ON u.id = p.user_id
         ORDER BY p.performed_at DESC LIMIT ?`;

    const rows = this.queryAll<Record<string, unknown>>(sql, userId ? [userId, limit] : [limit]);
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userAvatarEmoji: String(r.avatar_emoji),
      userAvatarColor: String(r.avatar_color),
      videoId: String(r.video_id),
      songTitle: String(r.song_title),
      songArtist: String(r.song_artist),
      pitchSemitones: Number(r.pitch_semitones),
      micSource: String(r.mic_source) as 'notebook' | 'smartphone' | 'both',
      score: {
        total: Number(r.score_total),
        pitchAccuracy: Number(r.score_pitch_accuracy),
        pitchStability: Number(r.score_pitch_stability),
        rhythmPresence: Number(r.score_rhythm_presence),
        dynamicsControl: Number(r.score_dynamics_control),
        grade: String(r.score_grade) as ScoreBreakdown['grade'],
        feedback: String(r.score_feedback),
        activeFrames: Number(r.active_frames),
        voicedRatio: Number(r.voiced_ratio),
      },
      championshipId: r.championship_id ? String(r.championship_id) : null,
      championshipMatchId: r.championship_match_id ? String(r.championship_match_id) : null,
      performedAt: String(r.performed_at),
    }));
  }

  public getRanking(): RankingEntry[] {
    const rows = this.queryAll<{
      user_id: string;
      user_name: string;
      avatar_emoji: string;
      avatar_color: string;
      songs_sung: number;
      avg_score: number;
      best_score: number;
      total_points: number;
    }>(`
      SELECT
        u.id AS user_id,
        u.name AS user_name,
        u.avatar_emoji,
        u.avatar_color,
        COUNT(p.id) AS songs_sung,
        ROUND(COALESCE(AVG(p.score_total), 0), 1) AS avg_score,
        ROUND(COALESCE(MAX(p.score_total), 0), 1) AS best_score,
        ROUND(COALESCE(SUM(p.score_total), 0), 1) AS total_points
      FROM users u
      LEFT JOIN performances p ON p.user_id = u.id
      GROUP BY u.id
      ORDER BY avg_score DESC, best_score DESC, songs_sung DESC
    `);

    return rows.map((r) => ({
      userId: r.user_id,
      userName: r.user_name,
      avatarEmoji: r.avatar_emoji,
      avatarColor: r.avatar_color,
      songsSung: Number(r.songs_sung),
      avgScore: Number(r.avg_score),
      bestScore: Number(r.best_score),
      totalPoints: Number(r.total_points),
    }));
  }

  // ==================== CHAMPIONSHIPS ====================

  public createChampionship(input: {
    name: string;
    format: ChampionshipFormat;
    participantIds: string[];
  }): Championship {
    const name = input.name.trim();
    const uniqueParticipants = Array.from(new Set(input.participantIds));
    if (!name) throw new Error('Nome do campeonato é obrigatório.');
    if (uniqueParticipants.length < 2) {
      throw new Error('Selecione pelo menos 2 participantes para o mini campeonato.');
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    this.db.run(
      `INSERT INTO championships (id, name, format, status, created_at) VALUES (?, ?, ?, 'active', ?)`,
      [id, name, input.format, createdAt],
    );

    for (const userId of uniqueParticipants) {
      this.db.run(
        `INSERT INTO championship_participants (championship_id, user_id) VALUES (?, ?)`,
        [id, userId],
      );
    }

    if (input.format === 'round_robin') {
      let matchOrder = 1;
      for (let i = 0; i < uniqueParticipants.length; i++) {
        for (let j = i + 1; j < uniqueParticipants.length; j++) {
          const matchId = crypto.randomUUID();
          this.db.run(
            `INSERT INTO championship_matches
             (id, championship_id, round_number, match_order, player_a_id, player_b_id, status)
             VALUES (?, ?, 1, ?, ?, ?, 'pending')`,
            [matchId, id, matchOrder++, uniqueParticipants[i], uniqueParticipants[j]],
          );
        }
      }
    } else {
      // Mata-mata: embaralha participantes e cria a rodada 1
      const shuffled = [...uniqueParticipants].sort(() => Math.random() - 0.5);
      let matchOrder = 1;
      for (let i = 0; i < shuffled.length; i += 2) {
        const playerA = shuffled[i];
        const playerB = shuffled[i + 1] ?? null;
        const matchId = crypto.randomUUID();
        if (playerB === null) {
          // Bye automatico
          this.db.run(
            `INSERT INTO championship_matches
             (id, championship_id, round_number, match_order, player_a_id, player_b_id, winner_id, status)
             VALUES (?, ?, 1, ?, ?, NULL, ?, 'completed')`,
            [matchId, id, matchOrder++, playerA, playerA],
          );
        } else {
          this.db.run(
            `INSERT INTO championship_matches
             (id, championship_id, round_number, match_order, player_a_id, player_b_id, status)
             VALUES (?, ?, 1, ?, ?, ?, 'pending')`,
            [matchId, id, matchOrder++, playerA, playerB],
          );
        }
      }
    }

    this.save();
    return this.getChampionship(id)!;
  }

  public applyPerformanceToMatch(matchId: string, userId: string, score: number): void {
    const match = this.queryOne<{
      id: string;
      championship_id: string;
      round_number: number;
      player_a_id: string;
      player_b_id: string | null;
      player_a_score: number | null;
      player_b_score: number | null;
      status: string;
    }>(`SELECT * FROM championship_matches WHERE id = ?`, [matchId]);

    if (!match || match.status === 'completed') return;

    let scoreA = match.player_a_score;
    let scoreB = match.player_b_score;

    if (match.player_a_id === userId) {
      scoreA = score;
    } else if (match.player_b_id === userId) {
      scoreB = score;
    } else {
      return;
    }

    let winnerId: string | null = null;
    let status: 'pending' | 'in_progress' | 'completed' = 'in_progress';

    if (scoreA !== null && (match.player_b_id === null || scoreB !== null)) {
      status = 'completed';
      if (match.player_b_id === null) {
        winnerId = match.player_a_id;
      } else if (scoreA > scoreB!) {
        winnerId = match.player_a_id;
      } else if (scoreB! > scoreA) {
        winnerId = match.player_b_id;
      } else {
        winnerId = null; // Empate (em mata-mata, desempate vai para player_a ou pode refazer; aqui mantem empate no round_robin)
      }
    }

    this.db.run(
      `UPDATE championship_matches
       SET player_a_score = ?, player_b_score = ?, winner_id = ?, status = ?
       WHERE id = ?`,
      [scoreA, scoreB, winnerId, status, matchId],
    );

    if (status === 'completed') {
      this.checkChampionshipProgression(match.championship_id, match.round_number);
    }
  }

  private checkChampionshipProgression(championshipId: string, completedRound: number): void {
    const champ = this.queryOne<{ format: ChampionshipFormat }>(
      `SELECT format FROM championships WHERE id = ?`,
      [championshipId],
    );
    if (!champ) return;

    const roundMatches = this.queryAll<{
      status: string;
      winner_id: string | null;
      player_a_id: string;
      player_b_id: string | null;
      player_a_score: number | null;
      player_b_score: number | null;
    }>(
      `SELECT status, winner_id, player_a_id, player_b_id, player_a_score, player_b_score
       FROM championship_matches WHERE championship_id = ? AND round_number = ?
       ORDER BY match_order ASC`,
      [championshipId, completedRound],
    );

    if (roundMatches.some((m) => m.status !== 'completed')) return;

    if (champ.format === 'round_robin') {
      this.db.run(`UPDATE championships SET status = 'completed' WHERE id = ?`, [championshipId]);
      return;
    }

    // Mata-mata: avanca vencedores para proxima rodada
    const winners = roundMatches.map((m) => {
      if (m.winner_id) return m.winner_id;
      // Em caso de empate exato no mata-mata, avanca quem teve nota >= (ou player A)
      return (m.player_a_score ?? 0) >= (m.player_b_score ?? 0)
        ? m.player_a_id
        : (m.player_b_id ?? m.player_a_id);
    });

    if (winners.length <= 1) {
      this.db.run(`UPDATE championships SET status = 'completed' WHERE id = ?`, [championshipId]);
      return;
    }

    const nextRound = completedRound + 1;
    let matchOrder = 1;
    for (let i = 0; i < winners.length; i += 2) {
      const pA = winners[i];
      const pB = winners[i + 1] ?? null;
      const matchId = crypto.randomUUID();
      if (pB === null) {
        this.db.run(
          `INSERT INTO championship_matches
           (id, championship_id, round_number, match_order, player_a_id, player_b_id, winner_id, status)
           VALUES (?, ?, ?, ?, ?, NULL, ?, 'completed')`,
          [matchId, championshipId, nextRound, matchOrder++, pA, pA],
        );
      } else {
        this.db.run(
          `INSERT INTO championship_matches
           (id, championship_id, round_number, match_order, player_a_id, player_b_id, status)
           VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
          [matchId, championshipId, nextRound, matchOrder++, pA, pB],
        );
      }
    }
  }

  public listChampionships(): Championship[] {
    const rows = this.queryAll<{ id: string }>(
      `SELECT id FROM championships ORDER BY created_at DESC`,
    );
    return rows.map((r) => this.getChampionship(r.id)!).filter(Boolean);
  }

  public getActiveChampionship(): Championship | null {
    const row = this.queryOne<{ id: string }>(
      `SELECT id FROM championships WHERE status = 'active' ORDER BY created_at DESC LIMIT 1`,
    );
    return row ? this.getChampionship(row.id) : null;
  }

  public getChampionship(id: string): Championship | null {
    const row = this.queryOne<{
      id: string;
      name: string;
      format: ChampionshipFormat;
      status: 'active' | 'completed';
      created_at: string;
    }>(`SELECT * FROM championships WHERE id = ?`, [id]);

    if (!row) return null;

    const participantRows = this.queryAll<{ user_id: string }>(
      `SELECT user_id FROM championship_participants WHERE championship_id = ?`,
      [id],
    );
    const participantIds = participantRows.map((p) => p.user_id);

    const matchRows = this.queryAll<{
      id: string;
      championship_id: string;
      round_number: number;
      match_order: number;
      player_a_id: string;
      player_b_id: string | null;
      player_a_score: number | null;
      player_b_score: number | null;
      winner_id: string | null;
      status: 'pending' | 'in_progress' | 'completed';
    }>(
      `SELECT * FROM championship_matches WHERE championship_id = ? ORDER BY round_number ASC, match_order ASC`,
      [id],
    );

    const matches: ChampionshipMatch[] = matchRows.map((m) => ({
      id: m.id,
      championshipId: m.championship_id,
      roundNumber: m.round_number,
      matchOrder: m.match_order,
      playerAId: m.player_a_id,
      playerBId: m.player_b_id,
      playerAScore: m.player_a_score,
      playerBScore: m.player_b_score,
      winnerId: m.winner_id,
      status: m.status,
    }));

    const usersById = new Map(this.listUsers().map((u) => [u.id, u]));
    const standingsMap = new Map<string, ChampionshipStanding & { scores: number[] }>();

    for (const userId of participantIds) {
      const user = usersById.get(userId);
      if (!user) continue;
      standingsMap.set(userId, {
        userId,
        userName: user.name,
        avatarEmoji: user.avatarEmoji,
        avatarColor: user.avatarColor,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        points: 0,
        avgScore: 0,
        bestScore: 0,
        scores: [],
      });
    }

    for (const m of matches) {
      const sA = standingsMap.get(m.playerAId);
      const sB = m.playerBId ? standingsMap.get(m.playerBId) : undefined;

      if (m.playerAScore !== null && sA) {
        sA.scores.push(m.playerAScore);
      }
      if (m.playerBScore !== null && sB) {
        sB.scores.push(m.playerBScore);
      }

      if (m.status === 'completed' && m.playerBId !== null && sA && sB) {
        sA.played++;
        sB.played++;
        if (m.winnerId === m.playerAId) {
          sA.wins++;
          sA.points += 3;
          sB.losses++;
        } else if (m.winnerId === m.playerBId) {
          sB.wins++;
          sB.points += 3;
          sA.losses++;
        } else {
          sA.draws++;
          sB.draws++;
          sA.points += 1;
          sB.points += 1;
        }
      }
    }

    const standings: ChampionshipStanding[] = Array.from(standingsMap.values())
      .map(({ scores, ...st }) => ({
        ...st,
        avgScore:
          scores.length > 0
            ? Math.round((scores.reduce((acc, v) => acc + v, 0) / scores.length) * 10) / 10
            : 0,
        bestScore: scores.length > 0 ? Math.round(Math.max(...scores) * 10) / 10 : 0,
      }))
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.avgScore !== a.avgScore) return b.avgScore - a.avgScore;
        return b.bestScore - a.bestScore;
      });

    return {
      id: row.id,
      name: row.name,
      format: row.format,
      status: row.status,
      participantIds,
      matches,
      standings,
      createdAt: row.created_at,
    };
  }

  public finishChampionship(id: string): void {
    this.db.run(`UPDATE championships SET status = 'completed' WHERE id = ?`, [id]);
    this.save();
  }

  // ==================== FAVORITOS E TOM SALVO POR PERFIL ====================

  public listFavorites(userId: string): UserFavorite[] {
    const rows = this.queryAll<{
      id: string;
      user_id: string;
      video_id: string;
      title: string;
      artist: string;
      thumbnail_url: string;
      preferred_pitch: number;
      preferred_tempo: number;
      created_at: string;
    }>(`SELECT * FROM user_favorites WHERE user_id = ? ORDER BY created_at DESC`, [userId]);

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      videoId: r.video_id,
      title: r.title,
      artist: r.artist,
      thumbnailUrl: r.thumbnail_url,
      preferredPitch: Number(r.preferred_pitch),
      preferredTempo: Number(r.preferred_tempo),
      createdAt: r.created_at,
    }));
  }

  public getFavorite(userId: string, videoId: string): UserFavorite | null {
    return this.listFavorites(userId).find((f) => f.videoId === videoId) ?? null;
  }

  public upsertFavorite(input: {
    userId: string;
    videoId: string;
    title: string;
    artist: string;
    thumbnailUrl?: string;
    preferredPitch?: number;
    preferredTempo?: number;
  }): UserFavorite {
    const existing = this.getFavorite(input.userId, input.videoId);
    const pitch = Math.max(-6, Math.min(6, Math.round(input.preferredPitch ?? 0)));
    const tempo = Math.round(Math.max(0.75, Math.min(1.25, input.preferredTempo ?? 1.0)) * 100) / 100;
    const thumb = input.thumbnailUrl || `https://i.ytimg.com/vi/${input.videoId}/hqdefault.jpg`;

    if (existing) {
      this.db.run(
        `UPDATE user_favorites SET title = ?, artist = ?, thumbnail_url = ?, preferred_pitch = ?, preferred_tempo = ?
         WHERE user_id = ? AND video_id = ?`,
        [input.title, input.artist, thumb, pitch, tempo, input.userId, input.videoId],
      );
      this.save();
      return this.getFavorite(input.userId, input.videoId)!;
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db.run(
      `INSERT INTO user_favorites (id, user_id, video_id, title, artist, thumbnail_url, preferred_pitch, preferred_tempo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.userId, input.videoId, input.title, input.artist, thumb, pitch, tempo, createdAt],
    );
    this.save();
    return this.getFavorite(input.userId, input.videoId)!;
  }

  public removeFavorite(userId: string, videoId: string): void {
    this.db.run(`DELETE FROM user_favorites WHERE user_id = ? AND video_id = ?`, [userId, videoId]);
    this.save();
  }

  // ==================== GRAVACOES LOCAIS POR PERFIL ====================

  public createRecording(input: {
    userId: string;
    videoId: string;
    songTitle: string;
    songArtist: string;
    scoreTotal: number;
    durationSec: number;
    fileName: string;
  }): UserRecording {
    const user = this.getUserById(input.userId);
    if (!user) throw new Error('Usuário não encontrado para salvar gravação.');

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db.run(
      `INSERT INTO user_recordings (id, user_id, video_id, song_title, song_artist, score_total, duration_sec, file_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.userId,
        input.videoId,
        input.songTitle,
        input.songArtist,
        input.scoreTotal,
        input.durationSec,
        input.fileName,
        createdAt,
      ],
    );
    this.save();

    return {
      id,
      userId: user.id,
      userName: user.name,
      videoId: input.videoId,
      songTitle: input.songTitle,
      songArtist: input.songArtist,
      scoreTotal: input.scoreTotal,
      durationSec: input.durationSec,
      audioUrl: `/api/recordings/${id}/audio`,
      createdAt,
    };
  }

  public getRecordingFile(id: string): string | null {
    const row = this.queryOne<{ file_name: string }>(
      `SELECT file_name FROM user_recordings WHERE id = ?`,
      [id],
    );
    return row?.file_name ?? null;
  }

  public listRecordings(userId?: string): UserRecording[] {
    const sql = userId
      ? `SELECT r.*, u.name AS user_name FROM user_recordings r JOIN users u ON u.id = r.user_id WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 30`
      : `SELECT r.*, u.name AS user_name FROM user_recordings r JOIN users u ON u.id = r.user_id ORDER BY r.created_at DESC LIMIT 30`;
    const rows = this.queryAll<Record<string, unknown>>(sql, userId ? [userId] : []);
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      videoId: String(r.video_id),
      songTitle: String(r.song_title),
      songArtist: String(r.song_artist),
      scoreTotal: Number(r.score_total),
      durationSec: Number(r.duration_sec),
      audioUrl: `/api/recordings/${String(r.id)}/audio`,
      createdAt: String(r.created_at),
    }));
  }

  public deleteRecording(id: string): string | null {
    const fileName = this.getRecordingFile(id);
    this.db.run(`DELETE FROM user_recordings WHERE id = ?`, [id]);
    this.save();
    return fileName;
  }

  // ==================== MEDALHAS E ESTATISTICAS POR PERFIL ====================

  public getUserDetailedStats(userId: string): UserDetailedStats | null {
    const user = this.getUserById(userId);
    if (!user) return null;

    const performances = this.listPerformances(userId, 100);
    const totalSongs = performances.length;
    const avgScore =
      totalSongs > 0
        ? Math.round((performances.reduce((acc, p) => acc + p.score.total, 0) / totalSongs) * 10) / 10
        : 0;
    const bestScore =
      totalSongs > 0 ? Math.round(Math.max(...performances.map((p) => p.score.total)) * 10) / 10 : 0;
    const bestPitchAccuracy =
      totalSongs > 0
        ? Math.round(Math.max(...performances.map((p) => p.score.pitchAccuracy)) * 10) / 10
        : 0;

    // Artistas mais cantados
    const artistMap = new Map<string, { count: number; total: number }>();
    for (const p of performances) {
      const a = p.songArtist || 'Desconhecido';
      const prev = artistMap.get(a) ?? { count: 0, total: 0 };
      artistMap.set(a, { count: prev.count + 1, total: prev.total + p.score.total });
    }
    const topArtists = Array.from(artistMap.entries())
      .map(([artist, v]) => ({
        artist,
        count: v.count,
        avgScore: Math.round((v.total / v.count) * 10) / 10,
      }))
      .sort((a, b) => b.count - a.count || b.avgScore - a.avgScore)
      .slice(0, 5);

    const scoreHistory = [...performances]
      .reverse()
      .slice(-15)
      .map((p) => ({
        songTitle: p.songTitle,
        score: p.score.total,
        performedAt: p.performedAt,
      }));

    // Verifica vitorias em campeonatos encerrados
    const championships = this.listChampionships();
    const wonChampionship = championships.some(
      (c) => c.status === 'completed' && c.standings[0]?.userId === userId,
    );
    const usedMobileMic = performances.some(
      (p) => p.micSource === 'smartphone' || p.micSource === 'both',
    );
    const improvedRecently =
      scoreHistory.length >= 2 &&
      scoreHistory[scoreHistory.length - 1].score > scoreHistory[0].score;

    const favorites = this.listFavorites(userId);
    const recordings = this.listRecordings(userId);

    const badges: UserBadge[] = [
      {
        id: 'first-song',
        title: 'Estreia no Palco',
        emoji: '🎤',
        description: 'Concluiu sua primeira apresentação pontuada',
        unlocked: totalSongs >= 1,
      },
      {
        id: 'grade-s',
        title: 'Nota S (Estrela)',
        emoji: '🌟',
        description: 'Alcançou nota igual ou superior a 90',
        unlocked: bestScore >= 90,
      },
      {
        id: 'golden-pitch',
        title: 'Afinação de Ouro',
        emoji: '🎯',
        description: 'Atingiu 92+ em Afinação na Escala',
        unlocked: bestPitchAccuracy >= 92,
      },
      {
        id: 'marathon',
        title: 'Maratonista do Palco',
        emoji: '🔥',
        description: 'Cantou 5 ou mais músicas',
        unlocked: totalSongs >= 5,
      },
      {
        id: 'champion',
        title: 'Campeão da Noite',
        emoji: '🏆',
        description: 'Venceu um mini campeonato',
        unlocked: wonChampionship,
      },
      {
        id: 'mobile-singer',
        title: 'Cantor Conectado',
        emoji: '📱',
        description: 'Cantou usando microfone do smartphone',
        unlocked: usedMobileMic,
      },
      {
        id: 'evolving',
        title: 'Em Evolução',
        emoji: '📈',
        description: 'Superou a nota da sua primeira apresentação',
        unlocked: improvedRecently,
      },
      {
        id: 'collector',
        title: 'Repertório Próprio',
        emoji: '❤️',
        description: 'Salvou pelo menos 1 música nos favoritos',
        unlocked: favorites.length >= 1,
      },
    ];

    return {
      user,
      totalSongs,
      avgScore,
      bestScore,
      bestPitchAccuracy,
      topArtists,
      scoreHistory,
      badges,
      favorites,
      recordings,
    };
  }
}
