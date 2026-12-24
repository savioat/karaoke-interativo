import type {
  AudienceVoteSummary,
  CatalogSong,
  Championship,
  ChampionshipFormat,
  OfflineCacheStatus,
  PerformanceRecord,
  QueueItem,
  RankingEntry,
  RoomStateSnapshot,
  ScoreBreakdown,
  ServerNetworkInfo,
  SongRecommendation,
  StageReactionEvent,
  UserDetailedStats,
  UserFavorite,
  UserProfile,
  UserRecording,
  VocalRemovalStatus,
  YouTubeSearchResult,
} from '../../../shared/types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erro HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  getInfo: () => requestJson<ServerNetworkInfo>('/api/info'),
  getRoomState: () => requestJson<RoomStateSnapshot>('/api/room'),
  getReadmeDoc: () => requestJson<{ markdown: string; updatedAt: string }>('/api/docs/readme'),

  // Usuarios
  listUsers: () => requestJson<UserProfile[]>('/api/users'),
  createUser: (payload: {
    name: string;
    whatsapp: string;
    whatsappOptIn?: boolean;
    isAdmin?: boolean;
    avatarColor?: string;
    avatarEmoji?: string;
  }) => requestJson<UserProfile>('/api/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (
    id: string,
    payload: Partial<{
      name: string;
      whatsapp: string;
      whatsappOptIn: boolean;
      isAdmin: boolean;
      avatarColor: string;
      avatarEmoji: string;
    }>,
  ) =>
    requestJson<UserProfile>(`/api/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteUser: (id: string) => requestJson<void>(`/api/users/${id}`, { method: 'DELETE' }),

  // Pesquisa YouTube, Catalogo Git e Cache Offline
  searchYouTube: (q: string, karaokeMode = true, offlineOnly = false) =>
    requestJson<{
      results: YouTubeSearchResult[];
      catalogMatches: CatalogSong[];
      offlineFallback?: boolean;
      offlineMode?: boolean;
    }>(
      `/api/youtube/search?q=${encodeURIComponent(q)}&karaoke=${karaokeMode ? '1' : '0'}&offline=${offlineOnly ? '1' : '0'}`,
    ),
  listCatalog: (q = '', offlineOnly = false) =>
    requestJson<CatalogSong[]>(
      `/api/catalog?${new URLSearchParams({
        ...(q ? { q } : {}),
        ...(offlineOnly ? { offline: '1' } : {}),
      }).toString()}`,
    ),
  getOfflineStatus: () => requestJson<OfflineCacheStatus>('/api/offline/status'),
  cacheSongOffline: (
    videoId: string,
    meta?: { title?: string; artist?: string; channel?: string; durationSec?: number; thumbnailUrl?: string },
  ) =>
    requestJson<{ cached: boolean; song: CatalogSong | null; status: OfflineCacheStatus }>(
      `/api/offline/cache/${encodeURIComponent(videoId)}`,
      { method: 'POST', body: JSON.stringify(meta ?? {}) },
    ),
  removeSongOffline: (videoId: string) =>
    requestJson<{ removed: boolean; status: OfflineCacheStatus }>(
      `/api/offline/cache/${encodeURIComponent(videoId)}`,
      { method: 'DELETE' },
    ),
  clearOfflineCache: () =>
    requestJson<{ removedCount: number; status: OfflineCacheStatus }>('/api/offline/cache', {
      method: 'DELETE',
    }),
  prepareSong: (
    videoId: string,
    meta?: { title?: string; artist?: string; channel?: string; durationSec?: number; thumbnailUrl?: string },
  ) =>
    requestJson<{ ready: boolean; mediaUrl: string; song: CatalogSong | null }>(
      `/api/songs/${encodeURIComponent(videoId)}/prepare`,
      { method: 'POST', body: JSON.stringify(meta ?? {}) },
    ),

  // Fila com Rotacao Justa e Modo Dueto
  addToQueue: (payload: {
    videoId: string;
    url?: string;
    title: string;
    artist?: string;
    channel?: string;
    thumbnailUrl?: string;
    durationSec?: number;
    userId: string;
    duetUserId?: string | null;
    pitchSemitones?: number;
    tempoRate?: number;
    championshipId?: string | null;
    championshipMatchId?: string | null;
  }) =>
    requestJson<{ item: QueueItem; startedImmediately: boolean; position: number }>('/api/queue', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateQueuePitch: (id: string, pitchSemitones: number) =>
    requestJson<QueueItem>(`/api/queue/${id}/pitch`, {
      method: 'PATCH',
      body: JSON.stringify({ pitchSemitones }),
    }),
  updateQueueTempo: (id: string, tempoRate: number) =>
    requestJson<QueueItem>(`/api/queue/${id}/tempo`, {
      method: 'PATCH',
      body: JSON.stringify({ tempoRate }),
    }),
  assignQueueSinger: (
    id: string,
    payload: {
      userId: string;
      duetUserId?: string | null;
      requestedByUserId?: string;
      championshipId?: string | null;
      championshipMatchId?: string | null;
    },
  ) =>
    requestJson<QueueItem>(`/api/queue/${id}/singer`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  reorderQueue: (payload: {
    itemId: string;
    action: 'up' | 'down' | 'top';
    requestedByUserId?: string;
  }) =>
    requestJson<{ queue: QueueItem[] }>('/api/queue/reorder', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removeFromQueue: (id: string, requestedByUserId?: string) =>
    requestJson<void>(
      `/api/queue/${id}${requestedByUserId ? `?requestedByUserId=${encodeURIComponent(requestedByUserId)}` : ''}`,
      { method: 'DELETE' },
    ),
  nextInQueue: () =>
    requestJson<{ currentItem: QueueItem | null; queue: QueueItem[] }>('/api/queue/next', {
      method: 'POST',
    }),

  // Notas, Historico, Ranking e Recomendacoes
  recordPerformance: (payload: {
    userId: string;
    videoId: string;
    songTitle: string;
    songArtist: string;
    pitchSemitones: number;
    micSource: 'notebook' | 'smartphone' | 'both';
    score: ScoreBreakdown;
    championshipId?: string | null;
    championshipMatchId?: string | null;
  }) =>
    requestJson<PerformanceRecord>('/api/performances', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listPerformances: (userId?: string) =>
    requestJson<PerformanceRecord[]>(
      `/api/performances${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`,
    ),
  getRanking: () => requestJson<RankingEntry[]>('/api/ranking'),
  getRecommendations: (userId?: string) =>
    requestJson<SongRecommendation[]>(
      `/api/recommendations${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`,
    ),

  // Mini Campeonatos
  listChampionships: () => requestJson<Championship[]>('/api/championships'),
  createChampionship: (payload: {
    name: string;
    format: ChampionshipFormat;
    participantIds: string[];
  }) =>
    requestJson<Championship>('/api/championships', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  finishChampionship: (id: string) =>
    requestJson<Championship>(`/api/championships/${id}/finish`, { method: 'POST' }),

  // Controle Remoto Admin (Smartphone)
  sendRemoteControl: (
    userId: string,
    action: 'play' | 'pause' | 'toggle_play' | 'next' | 'finish_score' | 'restart',
  ) =>
    requestJson<{ ok: boolean; action: string; by: string }>('/api/remote/control', {
      method: 'POST',
      body: JSON.stringify({ userId, action }),
    }),

  // Fase 3: Favoritos, Medalhas/Estatisticas, Reacoes, Nota da Plateia, Gravacoes e Remocao Vocal IA
  listFavorites: (userId: string) =>
    requestJson<UserFavorite[]>(`/api/users/${encodeURIComponent(userId)}/favorites`),
  saveFavorite: (
    userId: string,
    payload: {
      videoId: string;
      title: string;
      artist: string;
      thumbnailUrl?: string;
      preferredPitch?: number;
      preferredTempo?: number;
    },
  ) =>
    requestJson<UserFavorite>(`/api/users/${encodeURIComponent(userId)}/favorites`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removeFavorite: (userId: string, videoId: string) =>
    requestJson<void>(
      `/api/users/${encodeURIComponent(userId)}/favorites/${encodeURIComponent(videoId)}`,
      { method: 'DELETE' },
    ),
  getUserStats: (userId: string) =>
    requestJson<UserDetailedStats>(`/api/users/${encodeURIComponent(userId)}/stats`),

  sendReaction: (payload: {
    emoji: string;
    label: string;
    sound?: 'applause' | 'cheer' | 'sparkle' | 'none';
    byUserName: string;
  }) =>
    requestJson<StageReactionEvent>('/api/stage/reaction', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  sendAudienceVote: (payload: { queueItemId: string; voterKey: string; score: number }) =>
    requestJson<AudienceVoteSummary>('/api/audience/vote', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getVocalRemovalStatus: (videoId: string) =>
    requestJson<VocalRemovalStatus>(`/api/songs/${encodeURIComponent(videoId)}/vocal-removal`),
  generateInstrumental: (videoId: string) =>
    requestJson<VocalRemovalStatus>(`/api/songs/${encodeURIComponent(videoId)}/vocal-removal`, {
      method: 'POST',
    }),

  listRecordings: (userId?: string) =>
    requestJson<UserRecording[]>(
      `/api/recordings${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`,
    ),
  uploadRecording: (payload: {
    userId: string;
    videoId: string;
    songTitle: string;
    songArtist: string;
    scoreTotal: number;
    durationSec: number;
    audioBase64: string;
    mimeType: string;
  }) =>
    requestJson<UserRecording>('/api/recordings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteRecording: (id: string) =>
    requestJson<void>(`/api/recordings/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
