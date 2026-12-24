export interface UserProfile {
  id: string;
  name: string;
  whatsapp: string;
  whatsappOptIn: boolean;
  isAdmin: boolean;
  avatarColor: string;
  avatarEmoji: string;
  createdAt: string;
  stats?: {
    songsSung: number;
    avgScore: number;
    bestScore: number;
  };
}

export interface SongAnalysis {
  version: number;
  keyIndex: number; // 0=C, 1=C#, ..., 11=B
  keyName: string;
  mode: 'major' | 'minor';
  scalePitchClasses: number[];
  chromaProfile: number[]; // length 12
  bpm: number;
  integratedLufs: number;
  recommendedGainDb: number;
  peakDbfs: number;
  durationSec: number;
  windowSec: number;
  energyProfile: number[]; // 0..1 per windowSec
  activeThreshold: number;
  analyzedAt: string;
}

export interface CatalogSong {
  videoId: string;
  url: string;
  title: string;
  artist: string;
  channel: string;
  durationSec: number;
  thumbnailUrl: string;
  normalizedSignature: string;
  tags: string[];
  playCount: number;
  lastPlayedAt: string | null;
  createdAt: string;
  analysis: SongAnalysis | null;
  offlineCached?: boolean;
  offlineSizeBytes?: number;
}

export interface YouTubeSearchResult {
  videoId: string;
  url: string;
  title: string;
  artist: string;
  channel: string;
  durationSec: number;
  thumbnailUrl: string;
  isCataloged: boolean;
  offlineCached?: boolean;
  existingCatalogMatch?: CatalogSong;
}

export interface OfflineCacheStatus {
  totalCachedSongs: number;
  totalSizeBytes: number;
  cachedVideoIds: string[];
}

export type QueueItemStatus =
  | 'queued'
  | 'preparing'
  | 'ready'
  | 'playing'
  | 'completed'
  | 'skipped';

export interface QueueItem {
  id: string;
  videoId: string;
  url: string;
  title: string;
  artist: string;
  thumbnailUrl: string;
  durationSec: number;
  userId: string;
  userName: string;
  userAvatarEmoji: string;
  userAvatarColor: string;
  duetUserId?: string | null;
  duetUserName?: string | null;
  duetUserAvatarEmoji?: string | null;
  duetUserAvatarColor?: string | null;
  pitchSemitones: number;
  tempoRate: number; // 0.75 .. 1.25
  offlineCached?: boolean;
  status: QueueItemStatus;
  championshipId?: string | null;
  championshipMatchId?: string | null;
  addedAt: string;
}

export interface DuetScoreResult {
  isDuet: boolean;
  combined: ScoreBreakdown;
  singer1: ScoreBreakdown;
  singer2?: ScoreBreakdown | null;
}

export interface ScoreBreakdown {
  total: number;
  pitchAccuracy: number;
  pitchStability: number;
  rhythmPresence: number;
  dynamicsControl: number;
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  feedback: string;
  activeFrames: number;
  voicedRatio: number;
}

export interface PerformanceRecord {
  id: string;
  userId: string;
  userName: string;
  userAvatarEmoji: string;
  userAvatarColor: string;
  videoId: string;
  songTitle: string;
  songArtist: string;
  pitchSemitones: number;
  micSource: 'notebook' | 'smartphone' | 'both';
  score: ScoreBreakdown;
  championshipId?: string | null;
  championshipMatchId?: string | null;
  performedAt: string;
}

export interface RankingEntry {
  userId: string;
  userName: string;
  avatarEmoji: string;
  avatarColor: string;
  songsSung: number;
  avgScore: number;
  bestScore: number;
  totalPoints: number;
}

export type ChampionshipFormat = 'round_robin' | 'knockout';

export interface ChampionshipMatch {
  id: string;
  championshipId: string;
  roundNumber: number;
  matchOrder: number;
  playerAId: string;
  playerBId: string | null; // null = bye ou rodada individual
  playerAScore: number | null;
  playerBScore: number | null;
  winnerId: string | null;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface ChampionshipStanding {
  userId: string;
  userName: string;
  avatarEmoji: string;
  avatarColor: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  avgScore: number;
  bestScore: number;
}

export interface Championship {
  id: string;
  name: string;
  format: ChampionshipFormat;
  status: 'active' | 'completed';
  participantIds: string[];
  matches: ChampionshipMatch[];
  standings: ChampionshipStanding[];
  createdAt: string;
}

export interface SongRecommendation {
  query: string;
  title: string;
  artist: string;
  reason: string;
  videoId?: string;
  thumbnailUrl?: string;
  fromCatalog: boolean;
}

export interface ConnectedMobileMic {
  peerId: string;
  userId: string | null;
  userName: string;
  connectedAt: string;
  latencyMs: number;
  micActive: boolean;
}

export interface ServerNetworkInfo {
  protocol: 'https' | 'http';
  port: number;
  localIp: string;
  hostUrl: string;
  mobileUrl: string;
  qrCodeDataUrl: string;
  ytDlpReady: boolean;
  ffmpegReady: boolean;
}

export interface RoomStateSnapshot {
  currentItem: QueueItem | null;
  queue: QueueItem[];
  nextUpUserId: string | null;
  isPlaying: boolean;
  connectedMics: ConnectedMobileMic[];
  ranking: RankingEntry[];
  activeChampionship: Championship | null;
}

export type RemoteControlAction =
  | 'play'
  | 'pause'
  | 'toggle_play'
  | 'next'
  | 'finish_score'
  | 'restart';

export type WsMessage =
  | { type: 'register'; role: 'host' | 'mobile'; peerId: string; userId?: string; userName?: string }
  | { type: 'room:state'; payload: RoomStateSnapshot }
  | { type: 'turn:alert'; payload: { userId: string; userName: string; songTitle: string; position: number; isNow: boolean } }
  | { type: 'mobile:mic-status'; payload: { peerId: string; micActive: boolean; latencyMs?: number; userId?: string; userName?: string } }
  | { type: 'remote:command'; payload: { action: RemoteControlAction; byUserId: string; byUserName: string } }
  | { type: 'rtc:offer'; from: string; to: string; sdp: unknown; userId?: string; userName?: string }
  | { type: 'rtc:answer'; from: string; to: string; sdp: unknown }
  | { type: 'rtc:ice'; from: string; to: string; candidate: unknown }
  | { type: 'rtc:ping'; from: string; sentAt: number }
  | { type: 'rtc:pong'; to: string; sentAt: number; serverTime: number }
  | { type: 'playback:sync'; payload: { isPlaying: boolean; currentTimeSec: number; durationSec: number; videoId: string | null } };
