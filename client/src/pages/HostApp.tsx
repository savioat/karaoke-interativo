import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  CheckCircle2,
  Maximize2,
  Mic,
  Pause,
  Play,
  QrCode,
  SkipForward,
  Smartphone,
  Sparkles,
  Trash2,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  CatalogSong,
  DuetScoreResult,
  QueueItem,
  RoomStateSnapshot,
  ServerNetworkInfo,
  UserProfile,
} from '../../../shared/types';
import {
  DEFAULT_MIXER_SETTINGS,
  KaraokeAudioEngine,
  type LiveMeters,
  type MixerSettings,
} from '../audio/audioEngine';
import { api } from '../services/api';
import { KaraokeWsClient } from '../services/wsClient';
import { ProfileManager } from '../components/ProfileManager';
import { SongSearchPanel } from '../components/SongSearchPanel';
import { MixerAndSyncPanel } from '../components/MixerAndSyncPanel';
import { ChampionshipPanel } from '../components/ChampionshipPanel';
import { ModalDialog } from '../components/ModalDialog';

const EMPTY_METERS: LiveMeters = {
  musicLevel: 0,
  notebookMicLevel: 0,
  mobileMicLevel: 0,
  autoDuckingActive: false,
  audioSuspended: false,
  fillerMusicPlaying: false,
  isVoiced: false,
  liveScore: 0,
  liveScore2: null,
  inTuneScore: 0,
};

export function HostApp() {
  const [info, setInfo] = useState<ServerNetworkInfo | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomStateSnapshot>({
    currentItem: null,
    queue: [],
    nextUpUserId: null,
    isPlaying: false,
    connectedMics: [],
    ranking: [],
    activeChampionship: null,
  });

  const [wsConnected, setWsConnected] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Estado do player e audio
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioEngineRef = useRef<KaraokeAudioEngine | null>(null);
  const wsClientRef = useRef<KaraokeWsClient | null>(null);
  const rtcPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteHandlersRef = useRef<{
    play: () => Promise<void>;
    pause: () => void;
    togglePlay: () => Promise<void>;
    next: () => Promise<void>;
    finishScore: () => Promise<void>;
    restart: () => Promise<void>;
  } | null>(null);

  const [mixerSettings, setMixerSettings] = useState<MixerSettings>(DEFAULT_MIXER_SETTINGS);
  const [meters, setMeters] = useState<LiveMeters>(EMPTY_METERS);
  const [notebookMicEnabled, setNotebookMicEnabled] = useState(false);

  const [preparedSong, setPreparedSong] = useState<{
    videoId: string;
    mediaUrl: string;
    song: CatalogSong | null;
  } | null>(null);
  const [preparingMedia, setPreparingMedia] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const [lastScoreModal, setLastScoreModal] = useState<{
    userName: string;
    duetUserName?: string | null;
    songTitle: string;
    result: DuetScoreResult;
  } | null>(null);

  const [pendingChampionshipMatch, setPendingChampionshipMatch] = useState<{
    championshipId: string;
    matchId: string;
    label: string;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  const refreshData = useCallback(async () => {
    const [fetchedUsers, fetchedRoom, fetchedInfo] = await Promise.all([
      api.listUsers(),
      api.getRoomState(),
      api.getInfo(),
    ]);
    setUsers(fetchedUsers);
    setRoom(fetchedRoom);
    setInfo(fetchedInfo);
    setSelectedUserId((prev) => prev ?? fetchedUsers[0]?.id ?? null);
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Desbloqueia AudioContext e elementos <audio> WebRTC no primeiro clique/tecla do usuario
  useEffect(() => {
    const unlock = () => {
      void audioEngineRef.current?.resume();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Inicializa engine de audio + WebSocket + receptor WebRTC dos smartphones
  useEffect(() => {
    const engine = new KaraokeAudioEngine();
    engine.setMetersCallback(setMeters);
    audioEngineRef.current = engine;

    const hostPeerId = `host-${Math.random().toString(36).slice(2, 8)}`;
    const ws = new KaraokeWsClient('host', hostPeerId);
    wsClientRef.current = ws;

    const unsubConn = ws.onConnectionChange(setWsConnected);
    const unsubMsg = ws.onMessage(async (msg) => {
      if (msg.type === 'room:state') {
        setRoom(msg.payload);
        return;
      }

      if (msg.type === 'remote:command') {
        const h = remoteHandlersRef.current;
        if (!h) return;
        const { action, byUserName } = msg.payload;
        if (action === 'play') {
          showToast(`📱 Admin ${byUserName} iniciou a música.`);
          await h.play();
        } else if (action === 'pause') {
          showToast(`📱 Admin ${byUserName} pausou a música.`);
          h.pause();
        } else if (action === 'toggle_play') {
          await h.togglePlay();
        } else if (action === 'next') {
          showToast(`📱 Admin ${byUserName} pulou para a próxima música.`);
          await h.next();
        } else if (action === 'finish_score') {
          showToast(`📱 Admin ${byUserName} finalizou para calcular a nota.`);
          await h.finishScore();
        } else if (action === 'restart') {
          showToast(`📱 Admin ${byUserName} reiniciou a música.`);
          await h.restart();
        }
        return;
      }

      if (msg.type === 'rtc:offer') {
        try {
          if (videoRef.current) {
            await engine.init(videoRef.current);
          }
          const existing = rtcPeersRef.current.get(msg.from);
          existing?.close();

          const pc = new RTCPeerConnection({ iceServers: [] });
          rtcPeersRef.current.set(msg.from, pc);

          pc.ontrack = (event) => {
            const stream = event.streams[0];
            if (stream) {
              engine.attachMobileStream(msg.from, stream);
              showToast(`📱 Microfone de ${msg.userName || 'Smartphone'} conectado ao vivo!`);
            }
          };

          pc.onicecandidate = (event) => {
            if (event.candidate) {
              ws.send({
                type: 'rtc:ice',
                from: hostPeerId,
                to: msg.from,
                candidate: event.candidate.toJSON(),
              });
            }
          };

          pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
              engine.detachMobileStream(msg.from);
              rtcPeersRef.current.delete(msg.from);
            }
          };

          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          ws.send({
            type: 'rtc:answer',
            from: hostPeerId,
            to: msg.from,
            sdp: answer,
          });
        } catch (err) {
          console.error('[Host WebRTC] Erro ao aceitar microfone do smartphone:', err);
        }
        return;
      }

      if (msg.type === 'rtc:ice') {
        const pc = rtcPeersRef.current.get(msg.from);
        if (pc && msg.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit)).catch(() => {});
        }
      }
    });

    ws.connect();

    return () => {
      unsubConn();
      unsubMsg();
      ws.close();
      for (const pc of rtcPeersRef.current.values()) {
        pc.close();
      }
      rtcPeersRef.current.clear();
      engine.dispose();
    };
  }, [showToast]);

  // Prepara automaticamente a midia e a analise DSP sempre que a musica atual muda
  const currentItemId = room.currentItem?.id ?? null;
  const currentVideoId = room.currentItem?.videoId ?? null;

  useEffect(() => {
    if (!room.currentItem || !currentVideoId) {
      setPreparedSong(null);
      setMediaError(null);
      setIsPlaying(false);
      return;
    }

    let cancelled = false;
    setPreparingMedia(true);
    setMediaError(null);

    api
      .prepareSong(currentVideoId, {
        title: room.currentItem.title,
        artist: room.currentItem.artist,
        durationSec: room.currentItem.durationSec,
        thumbnailUrl: room.currentItem.thumbnailUrl,
      })
      .then((res) => {
        if (cancelled) return;
        setPreparedSong({
          videoId: currentVideoId,
          mediaUrl: res.mediaUrl,
          song: res.song,
        });
        audioEngineRef.current?.setSongAnalysis(res.song?.analysis ?? null);
        setMixerSettings((prev) => {
          const next = {
            ...prev,
            pitchSemitones: room.currentItem?.pitchSemitones ?? 0,
            tempoRate: room.currentItem?.tempoRate ?? 1.0,
          };
          audioEngineRef.current?.updateSettings(next);
          return next;
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setMediaError((err as Error).message);
        }
      })
      .finally(() => {
        if (!cancelled) setPreparingMedia(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentItemId, currentVideoId]);

  // Controla musica ambiente (Filler Music) automaticamente nos intervalos
  useEffect(() => {
    audioEngineRef.current?.setStagePlaying(isPlaying);
  }, [isPlaying]);

  const handleMixerChange = (patch: Partial<MixerSettings>) => {
    setMixerSettings((prev) => {
      const next = { ...prev, ...patch };
      audioEngineRef.current?.updateSettings(next);
      return next;
    });
    if (patch.pitchSemitones !== undefined && room.currentItem) {
      void api.updateQueuePitch(room.currentItem.id, patch.pitchSemitones).catch(() => {});
    }
    if (patch.tempoRate !== undefined && room.currentItem) {
      void api.updateQueueTempo(room.currentItem.id, patch.tempoRate).catch(() => {});
    }
  };

  const handleToggleNotebookMic = async () => {
    const engine = audioEngineRef.current;
    if (!engine || !videoRef.current) return;
    try {
      await engine.init(videoRef.current);
      const active = await engine.enableNotebookMic(!notebookMicEnabled);
      setNotebookMicEnabled(active);
      showToast(active ? '🎤 Microfone do notebook ativado!' : 'Microfone do notebook desligado.');
    } catch (err) {
      showToast(`Não foi possível acessar o microfone: ${(err as Error).message}`);
    }
  };

  const syncPlaybackToServer = useCallback((playing: boolean) => {
    const video = videoRef.current;
    wsClientRef.current?.send({
      type: 'playback:sync',
      payload: {
        isPlaying: playing,
        currentTimeSec: video?.currentTime ?? 0,
        durationSec: video?.duration || 0,
        videoId: room.currentItem?.videoId ?? null,
      },
    });
  }, [room.currentItem?.videoId]);

  const handlePlay = async () => {
    const video = videoRef.current;
    const engine = audioEngineRef.current;
    if (!video || !engine || !room.currentItem || !preparedSong) return;

    await engine.init(video);
    await engine.resume();

    if (video.paused) {
      if (video.currentTime < 1) {
        engine.startScoring(
          preparedSong.song?.analysis ?? null,
          mixerSettings.pitchSemitones,
          Boolean(room.currentItem.duetUserId),
        );
      }
      engine.setStagePlaying(true);
      await video.play();
      setIsPlaying(true);
      syncPlaybackToServer(true);
    }
  };

  const handlePause = () => {
    const video = videoRef.current;
    if (!video || video.paused) return;
    video.pause();
    setIsPlaying(false);
    audioEngineRef.current?.setStagePlaying(false);
    syncPlaybackToServer(false);
  };

  const handlePlayPause = async () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      await handlePlay();
    } else {
      handlePause();
    }
  };

  const handleRestartSong = async () => {
    const video = videoRef.current;
    const engine = audioEngineRef.current;
    if (!video || !engine || !room.currentItem || !preparedSong) return;
    await engine.init(video);
    await engine.resume();
    video.currentTime = 0;
    engine.startScoring(
      preparedSong.song?.analysis ?? null,
      mixerSettings.pitchSemitones,
      Boolean(room.currentItem.duetUserId),
    );
    engine.setStagePlaying(true);
    await video.play();
    setIsPlaying(true);
    syncPlaybackToServer(true);
  };

  const handleFinishAndScore = async (itemOverride?: QueueItem) => {
    const targetItem = itemOverride ?? room.currentItem;
    const video = videoRef.current;
    const engine = audioEngineRef.current;
    if (!targetItem || !engine) return;

    video?.pause();
    setIsPlaying(false);
    engine.setStagePlaying(false);

    const duetResult = engine.finishDuetScoring();
    if (duetResult) {
      try {
        // Registra a nota do cantor principal
        await api.recordPerformance({
          userId: targetItem.userId,
          videoId: targetItem.videoId,
          songTitle: targetItem.title,
          songArtist: targetItem.artist,
          pitchSemitones: mixerSettings.pitchSemitones,
          micSource: engine.getActiveMicSource(),
          score: duetResult.isDuet ? duetResult.singer1 : duetResult.combined,
          championshipId: targetItem.championshipId ?? null,
          championshipMatchId: targetItem.championshipMatchId ?? null,
        });

        // Se for Dueto, registra tambem a nota do segundo cantor no ranking
        if (duetResult.isDuet && targetItem.duetUserId && duetResult.singer2) {
          await api.recordPerformance({
            userId: targetItem.duetUserId,
            videoId: targetItem.videoId,
            songTitle: targetItem.title,
            songArtist: targetItem.artist,
            pitchSemitones: mixerSettings.pitchSemitones,
            micSource: engine.getActiveMicSource(),
            score: duetResult.singer2,
            championshipId: targetItem.championshipId ?? null,
            championshipMatchId: targetItem.championshipMatchId ?? null,
          });
        }

        setLastScoreModal({
          userName: targetItem.userName,
          duetUserName: targetItem.duetUserName ?? null,
          songTitle: targetItem.title,
          result: duetResult,
        });
      } catch (err) {
        showToast(`Erro ao salvar nota: ${(err as Error).message}`);
      }
    }

    await api.nextInQueue();
    await refreshData();
  };

  const handleSkipSong = async () => {
    videoRef.current?.pause();
    setIsPlaying(false);
    syncPlaybackToServer(false);
    audioEngineRef.current?.finishScoring();
    await api.nextInQueue();
    await refreshData();
  };

  remoteHandlersRef.current = {
    play: handlePlay,
    pause: handlePause,
    togglePlay: handlePlayPause,
    next: handleSkipSong,
    finishScore: () => handleFinishAndScore(),
    restart: handleRestartSong,
  };

  const handleNudgeVideoSync = (deltaMs: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, video.currentTime + deltaMs / 1000);
    showToast(`Sincronização ajustada em ${deltaMs > 0 ? `+${deltaMs}` : deltaMs} ms.`);
  };

  const handleAssignSinger = async (
    itemId: string,
    userId: string,
    options?: {
      duetUserId?: string | null;
      championshipId?: string | null;
      championshipMatchId?: string | null;
    },
  ) => {
    try {
      await api.assignQueueSinger(itemId, {
        userId,
        duetUserId: options?.duetUserId,
        championshipId: options?.championshipId,
        championshipMatchId: options?.championshipMatchId,
      });
      await refreshData();
      const singer = users.find((u) => u.id === userId);
      const partner = options?.duetUserId ? users.find((u) => u.id === options.duetUserId) : null;
      if (singer) {
        showToast(
          partner
            ? `🎤 Dueto definido: ${singer.name} + ${partner.name}.`
            : `🎤 Cantor atualizado para ${singer.name}.`,
        );
      }
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handleReorderQueue = async (itemId: string, action: 'up' | 'down' | 'top') => {
    try {
      await api.reorderQueue({ itemId, action });
      await refreshData();
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const selectedUser = users.find((u) => u.id === selectedUserId) ?? null;

  return (
    <div className="min-h-dvh pb-10">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-600 to-cyan-500 text-xl shadow-lg shadow-fuchsia-600/25">
              🎤
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">Karaokê Interativo</h1>
              <p className="text-xs text-slate-400">
                YouTube • Microfone LAN via Smartphone • Notas Confiáveis • Campeonatos
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${
                wsConnected
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/40 bg-red-500/10 text-red-300'
              }`}
            >
              {wsConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {wsConnected ? 'Tempo real ativo' : 'Reconectando...'}
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300">
              <Smartphone className="h-3.5 w-3.5 text-fuchsia-400" aria-hidden="true" />
              {room.connectedMics.length} celular(es) conectado(s)
            </span>

            <button
              type="button"
              onClick={() => setQrModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-cyan-600 px-3.5 py-2 text-xs font-semibold text-white shadow-md transition hover:brightness-110"
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              Conectar Celular (QR Code)
            </button>
          </div>
        </div>
      </header>

      {/* Toast acessivel */}
      {toast && (
        <div
          aria-live="polite"
          className="fixed right-4 bottom-4 z-40 max-w-md rounded-2xl border border-cyan-500/40 bg-slate-900/95 px-4 py-3 text-sm text-cyan-100 shadow-2xl backdrop-blur"
        >
          {toast}
        </div>
      )}

      {/* Conteudo Principal */}
      <main className="mx-auto grid max-w-[1600px] gap-4 px-4 pt-4 xl:grid-cols-12">
        {/* Coluna Esquerda + Centro (8 colunas): Palco, Mixer, Perfis, Busca */}
        <div className="space-y-4 xl:col-span-8">
          {/* Palco Principal (Video Player) */}
          <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80 shadow-xl">
            <div className="relative aspect-video w-full bg-black">
              <video
                ref={videoRef}
                src={preparedSong?.mediaUrl}
                crossOrigin="anonymous"
                playsInline
                onEnded={() => void handleFinishAndScore()}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                className="h-full w-full object-contain"
              />

              {!room.currentItem && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-slate-950 via-slate-900 to-fuchsia-950/40 p-6 text-center">
                  <Sparkles className="mb-3 h-10 w-10 text-fuchsia-400" aria-hidden="true" />
                  <h2 className="text-xl font-bold text-white">Palco pronto para cantar!</h2>
                  <p className="mt-1 max-w-md text-sm text-slate-400">
                    Crie um perfil, pesquise uma música do YouTube ou escaneie o QR Code no celular para adicionar músicas na fila.
                  </p>
                  {info && (
                    <button
                      type="button"
                      onClick={() => setQrModalOpen(true)}
                      className="mt-4 inline-flex items-center gap-2 rounded-xl border border-fuchsia-500/50 bg-fuchsia-500/15 px-4 py-2 text-xs font-semibold text-fuchsia-200 hover:bg-fuchsia-500/25"
                    >
                      <QrCode className="h-4 w-4" aria-hidden="true" />
                      Abrir QR Code para Smartphones
                    </button>
                  )}
                </div>
              )}

              {preparingMedia && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/85 p-6 text-center backdrop-blur-sm">
                  <div className="mb-3 h-9 w-9 animate-spin rounded-full border-4 border-fuchsia-500 border-t-transparent" />
                  <p className="text-sm font-semibold text-white">
                    Preparando vídeo e analisando tonalidade/volume...
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Na primeira vez o sistema cataloga a música no banco compartilhado do Git.
                  </p>
                </div>
              )}

              {mediaError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 p-6 text-center">
                  <p className="text-sm font-semibold text-red-300">Erro ao preparar a música</p>
                  <p className="mt-1 max-w-md text-xs text-slate-400">{mediaError}</p>
                  <button
                    type="button"
                    onClick={handleSkipSong}
                    className="mt-4 rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
                  >
                    Pular para próxima
                  </button>
                </div>
              )}

              {/* HUD superior ao vivo durante a apresentacao */}
              {room.currentItem && !preparingMedia && (
                <div className="pointer-events-none absolute top-3 right-3 left-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 rounded-xl bg-slate-950/80 px-3 py-1.5 text-xs backdrop-blur">
                    <span
                      className="flex h-6 w-6 items-center justify-center rounded-full"
                      style={{ backgroundColor: `${room.currentItem.userAvatarColor}44` }}
                    >
                      {room.currentItem.userAvatarEmoji}
                    </span>
                    <div>
                      <span className="font-semibold text-white">
                        {room.currentItem.userName}
                        {room.currentItem.duetUserName ? ` + ${room.currentItem.duetUserName}` : ''}
                      </span>
                      <span className="mx-1.5 text-slate-500">•</span>
                      <span className="text-slate-300">{room.currentItem.title}</span>
                    </div>
                  </div>

                  {isPlaying && (
                    <div className="flex items-center gap-2 rounded-xl bg-slate-950/80 px-3 py-1.5 text-xs backdrop-blur">
                      <Mic
                        className={`h-3.5 w-3.5 ${meters.isVoiced ? 'text-emerald-400' : 'text-slate-500'}`}
                      />
                      {room.currentItem.duetUserName && meters.liveScore2 !== null ? (
                        <span className="font-mono text-xs font-bold text-cyan-300">
                          {room.currentItem.userName}: {meters.liveScore.toFixed(1)} |{' '}
                          {room.currentItem.duetUserName}: {meters.liveScore2.toFixed(1)}
                        </span>
                      ) : (
                        <>
                          <span className="text-slate-400">Nota parcial:</span>
                          <span className="font-mono text-sm font-bold text-cyan-300">
                            {meters.liveScore.toFixed(1)}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Barra de controles do palco */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/90 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!preparedSong || preparingMedia}
                  onClick={() => void handlePlayPause()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-fuchsia-500 disabled:opacity-40"
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  {isPlaying ? 'Pausar' : 'Cantar / Play'}
                </button>

                <button
                  type="button"
                  disabled={!room.currentItem}
                  onClick={() => void handleFinishAndScore()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Finalizar & Dar Nota
                </button>

                <button
                  type="button"
                  disabled={!room.currentItem}
                  onClick={() => void handleSkipSong()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                >
                  <SkipForward className="h-4 w-4" />
                  Pular
                </button>

                {room.currentItem && users.length > 0 && (
                  <>
                    <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300">
                      <span className="text-[11px] text-slate-400">Cantor:</span>
                      <select
                        aria-label="Selecionar quem está cantando no palco"
                        value={room.currentItem.userId}
                        onChange={(e) => void handleAssignSinger(room.currentItem!.id, e.target.value)}
                        className="bg-transparent text-xs font-semibold text-white focus:outline-none"
                      >
                        {users.map((u) => (
                          <option key={u.id} value={u.id} className="bg-slate-900 text-white">
                            {u.avatarEmoji} {u.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    {users.length >= 2 && (
                      <label className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-500/30 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300">
                        <span className="text-[11px] text-fuchsia-300">Dueto:</span>
                        <select
                          aria-label="Selecionar segundo cantor para Modo Dueto"
                          value={room.currentItem.duetUserId ?? ''}
                          onChange={(e) =>
                            void handleAssignSinger(room.currentItem!.id, room.currentItem!.userId, {
                              duetUserId: e.target.value || null,
                            })
                          }
                          className="bg-transparent text-xs font-semibold text-white focus:outline-none"
                        >
                          <option value="" className="bg-slate-900 text-slate-300">
                            Solo
                          </option>
                          {users
                            .filter((u) => u.id !== room.currentItem!.userId)
                            .map((u) => (
                              <option key={u.id} value={u.id} className="bg-slate-900 text-white">
                                + {u.avatarEmoji} {u.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                  </>
                )}

                {room.currentItem &&
                  room.activeChampionship &&
                  room.activeChampionship.status === 'active' &&
                  room.activeChampionship.participantIds.includes(room.currentItem.userId) && (
                    <span className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200">
                      <Trophy className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                      Valendo no campeonato
                    </span>
                  )}
              </div>

              <button
                type="button"
                onClick={() => void videoRef.current?.requestFullscreen?.().catch(() => {})}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                Tela Cheia
              </button>
            </div>
          </section>

          {/* Mixer + Tom + Sync */}
          <MixerAndSyncPanel
            settings={mixerSettings}
            meters={meters}
            notebookMicEnabled={notebookMicEnabled}
            connectedMics={room.connectedMics}
            analysis={preparedSong?.song?.analysis ?? null}
            onChangeSettings={handleMixerChange}
            onToggleNotebookMic={() => void handleToggleNotebookMic()}
            onNudgeVideoSync={handleNudgeVideoSync}
            onPlaySyncBeep={() => audioEngineRef.current?.playSyncBeep()}
            onResumeAudio={() => void audioEngineRef.current?.resume()}
          />

          {/* Perfis */}
          <ProfileManager
            users={users}
            selectedUserId={selectedUserId}
            onSelectUser={setSelectedUserId}
            onUsersChanged={refreshData}
          />

          {/* Pesquisa YouTube, Historico Git e Sugestoes */}
          <SongSearchPanel
            users={users}
            selectedUser={selectedUser}
            activeChampionshipMatch={pendingChampionshipMatch}
            onClearChampionshipMatch={() => setPendingChampionshipMatch(null)}
            onSongAdded={(msg) => {
              showToast(msg);
              void refreshData();
            }}
          />
        </div>

        {/* Coluna Direita (4 colunas): Fila Justa, Ranking e Mini Campeonato */}
        <div className="space-y-4 xl:col-span-4">
          {/* Fila com Rotacao Justa */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 backdrop-blur">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
                  Fila de Músicas ({room.queue.length})
                </h2>
                <p className="text-[11px] text-slate-400">Rotação justa ativada automaticamente</p>
              </div>
            </div>

            {room.queue.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
                Fila vazia. Adicione músicas pelo computador ou pelo smartphone.
              </p>
            ) : (
              <ol className="max-h-80 space-y-2 overflow-y-auto pr-1">
                {room.queue.map((item, idx) => (
                  <li
                    key={item.id}
                    className={`rounded-xl border p-2.5 ${
                      idx === 0
                        ? 'border-fuchsia-500/50 bg-fuchsia-500/10'
                        : 'border-slate-800 bg-slate-950/70'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-800 font-mono text-xs font-bold text-slate-300">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-white">{item.title}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <select
                            aria-label={`Alterar cantor da música ${item.title}`}
                            value={item.userId}
                            onChange={(e) => void handleAssignSinger(item.id, e.target.value)}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200 focus:border-fuchsia-500 focus:outline-none"
                          >
                            {users.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.avatarEmoji} {u.name}
                              </option>
                            ))}
                          </select>
                          {item.duetUserName && (
                            <span className="rounded-full bg-fuchsia-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-fuchsia-200">
                              + {item.duetUserAvatarEmoji} {item.duetUserName}
                            </span>
                          )}
                          {idx === 0 && (
                            <span className="text-[11px] font-semibold text-fuchsia-300">• Próxima</span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {idx > 0 && (
                          <>
                            <button
                              type="button"
                              title="Colocar como próxima (topo)"
                              aria-label={`Colocar ${item.title} no topo da fila`}
                              onClick={() => void handleReorderQueue(item.id, 'top')}
                              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                            >
                              <ArrowUpToLine className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              title="Subir na fila"
                              aria-label={`Subir ${item.title} na fila`}
                              onClick={() => void handleReorderQueue(item.id, 'up')}
                              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                            >
                              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </>
                        )}
                        {idx < room.queue.length - 1 && (
                          <button
                            type="button"
                            title="Descer na fila"
                            aria-label={`Descer ${item.title} na fila`}
                            onClick={() => void handleReorderQueue(item.id, 'down')}
                            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                          >
                            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Remover ${item.title} da fila`}
                          onClick={() => void api.removeFromQueue(item.id).then(refreshData)}
                          className="rounded-lg p-1 text-slate-500 hover:bg-red-500/20 hover:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* Ranking Geral de Notas */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 backdrop-blur">
            <div className="mb-3 flex items-center gap-2">
              <Trophy className="h-4 w-4 text-cyan-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
                Ranking de Notas
              </h2>
            </div>

            {room.ranking.length === 0 ? (
              <p className="text-center text-xs text-slate-400">Nenhuma apresentação pontuada ainda.</p>
            ) : (
              <ol className="space-y-2">
                {room.ranking.map((entry, idx) => (
                  <li
                    key={entry.userId}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="w-5 font-mono font-bold text-slate-400">#{idx + 1}</span>
                      <span className="text-base">{entry.avatarEmoji}</span>
                      <div>
                        <p className="font-semibold text-white">{entry.userName}</p>
                        <p className="text-[11px] text-slate-400">
                          {entry.songsSung} música(s) • Melhor: {entry.bestScore}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-base font-bold text-cyan-300">{entry.avgScore}</p>
                      <p className="text-[10px] text-slate-500">média</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* Mini Campeonatos */}
          <ChampionshipPanel
            users={users}
            championship={room.activeChampionship}
            currentItem={room.currentItem}
            onChanged={refreshData}
            onSelectMatchForSong={(matchInfo) => {
              setSelectedUserId(matchInfo.userId);
              if (matchInfo.applyToCurrentStage && room.currentItem) {
                void handleAssignSinger(room.currentItem.id, matchInfo.userId, {
                  championshipId: matchInfo.championshipId,
                  championshipMatchId: matchInfo.matchId,
                });
                showToast(`🏆 Música do palco atribuída a ${matchInfo.label}!`);
              } else {
                setPendingChampionshipMatch({
                  championshipId: matchInfo.championshipId,
                  matchId: matchInfo.matchId,
                  label: matchInfo.label,
                });
                showToast(`Selecione uma música para ${matchInfo.label}.`);
              }
            }}
          />
        </div>
      </main>

      {/* Modal: QR Code para Smartphones na Rede Local */}
      <ModalDialog open={qrModalOpen} title="Conectar Smartphone na Rede Local" onClose={() => setQrModalOpen(false)}>
        {info ? (
          <div className="flex flex-col items-center text-center">
            <img
              src={info.qrCodeDataUrl}
              alt="QR Code para abrir o aplicativo mobile do karaokê"
              className="mb-4 h-56 w-56 rounded-2xl border-4 border-white bg-white p-1 shadow-xl"
            />
            <p className="text-sm font-semibold text-white">Aponte a câmera do celular para o QR Code</p>
            <code className="mt-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-cyan-300">
              {info.mobileUrl}
            </code>
            <div className="mt-4 w-full rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-left text-xs text-slate-300 space-y-1.5">
              <p>1. Conecte o smartphone na mesma rede Wi-Fi deste computador.</p>
              <p>
                2. Ao abrir pela primeira vez, aceite o aviso de certificado local HTTPS (necessário para o navegador liberar o microfone).
              </p>
              <p>
                3. No celular você pode cantar ao vivo, adicionar músicas na fila, receber alertas de sua vez e ver o ranking.
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-400">Carregando informações de rede...</p>
        )}
      </ModalDialog>

      {/* Modal: Resultado da Pontuacao (Solo ou Dueto) */}
      <ModalDialog
        open={Boolean(lastScoreModal)}
        title={lastScoreModal?.result.isDuet ? 'Resultado do Dueto' : 'Resultado da Apresentação'}
        onClose={() => setLastScoreModal(null)}
      >
        {lastScoreModal && (
          <div className="space-y-4 text-center">
            <div>
              <p className="text-xs uppercase tracking-wider text-slate-400">{lastScoreModal.songTitle}</p>
              <p className="text-lg font-bold text-white">
                {lastScoreModal.userName}
                {lastScoreModal.duetUserName ? ` + ${lastScoreModal.duetUserName}` : ''}
              </p>
            </div>

            <div className="mx-auto flex h-28 w-28 flex-col items-center justify-center rounded-full border-4 border-fuchsia-500 bg-fuchsia-500/15 shadow-lg shadow-fuchsia-500/20">
              <span className="font-mono text-3xl font-extrabold text-white">
                {lastScoreModal.result.combined.total.toFixed(1)}
              </span>
              <span className="text-xs font-bold text-fuchsia-300">
                Conceito {lastScoreModal.result.combined.grade}
              </span>
            </div>

            <p className="text-sm text-slate-200">{lastScoreModal.result.combined.feedback}</p>

            {/* Notas individuais quando em Modo Dueto */}
            {lastScoreModal.result.isDuet && lastScoreModal.result.singer2 && (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 p-3">
                  <p className="text-slate-300">{lastScoreModal.userName}</p>
                  <p className="mt-1 font-mono text-xl font-extrabold text-cyan-300">
                    {lastScoreModal.result.singer1.total.toFixed(1)}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Conceito {lastScoreModal.result.singer1.grade}
                  </p>
                </div>
                <div className="rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/10 p-3">
                  <p className="text-slate-300">{lastScoreModal.duetUserName}</p>
                  <p className="mt-1 font-mono text-xl font-extrabold text-fuchsia-300">
                    {lastScoreModal.result.singer2.total.toFixed(1)}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Conceito {lastScoreModal.result.singer2.grade}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-left text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5">
                <span className="text-slate-400">Afinação na Escala (40%)</span>
                <p className="mt-0.5 font-mono text-base font-bold text-cyan-300">
                  {lastScoreModal.result.combined.pitchAccuracy}
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5">
                <span className="text-slate-400">Estabilidade Vocal (25%)</span>
                <p className="mt-0.5 font-mono text-base font-bold text-emerald-300">
                  {lastScoreModal.result.combined.pitchStability}
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5">
                <span className="text-slate-400">Sincronia & Presença (20%)</span>
                <p className="mt-0.5 font-mono text-base font-bold text-fuchsia-300">
                  {lastScoreModal.result.combined.rhythmPresence}
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5">
                <span className="text-slate-400">Dinâmica & Controle (15%)</span>
                <p className="mt-0.5 font-mono text-base font-bold text-amber-300">
                  {lastScoreModal.result.combined.dynamicsControl}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setLastScoreModal(null)}
              className="w-full rounded-xl bg-fuchsia-600 py-2.5 text-sm font-semibold text-white hover:bg-fuchsia-500"
            >
              Continuar Festa
            </button>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
