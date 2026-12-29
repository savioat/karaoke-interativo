import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  BookOpen,
  CheckCircle2,
  Circle,
  Dices,
  FastForward,
  Heart,
  Maximize2,
  Mic,
  Monitor,
  Pause,
  Play,
  QrCode,
  SkipForward,
  Smartphone,
  Sparkles,
  Square,
  Star,
  Trash2,
  Trophy,
  Wand2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  CatalogSong,
  DuetScoreResult,
  QueueItem,
  RoomStateSnapshot,
  ServerNetworkInfo,
  StageReactionEvent,
  UserProfile,
  VocalRemovalStatus,
} from '../../../shared/types';
import {
  DEFAULT_MIXER_SETTINGS,
  KaraokeAudioEngine,
  type AudioInputDeviceOption,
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
import { PitchVisualizer } from '../components/PitchVisualizer';
import { ReactionOverlay } from '../components/ReactionOverlay';
import { ProfileStatsModal } from '../components/ProfileStatsModal';
import { RouletteModal } from '../components/RouletteModal';

const EMPTY_METERS: LiveMeters = {
  musicLevel: 0,
  notebookMicLevel: 0,
  mobileMicLevel: 0,
  autoDuckingActive: false,
  audioSuspended: false,
  fillerMusicPlaying: false,
  isRecording: false,
  isVoiced: false,
  liveScore: 0,
  liveScore2: null,
  inTuneScore: 0,
  pitchFeedback: { noteName: null, centsOff: 0, inTuneScore: 0, isVoiced: false },
};

function detectIntroEndSec(song: CatalogSong | null): number {
  const analysis = song?.analysis;
  if (!analysis || !analysis.energyProfile.length) return 15;
  const threshold = Math.max(0.25, analysis.activeThreshold);
  for (let i = 0; i < analysis.energyProfile.length; i++) {
    if (analysis.energyProfile[i] >= threshold) {
      const sec = Math.max(0, i * analysis.windowSec - 1);
      return sec > 3 ? sec : 12;
    }
  }
  return 15;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      // Envia so o conteudo base64: o prefixo "data:audio/webm;codecs=opus;base64," contem
      // "=" e corrompia a gravacao ao ser decodificado no servidor
      const dataUrl = String(reader.result || '');
      resolve(dataUrl.slice(dataUrl.indexOf(',') + 1));
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

interface HostRtcPeer {
  pc: RTCPeerConnection;
  negId: string | undefined;
  dropTimer: number | null;
}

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
  const [rouletteOpen, setRouletteOpen] = useState(false);
  const [statsUserId, setStatsUserId] = useState<string | null>(null);
  const [catalogList, setCatalogList] = useState<CatalogSong[]>([]);
  const [reactions, setReactions] = useState<StageReactionEvent[]>([]);
  const [includeAudienceScore, setIncludeAudienceScore] = useState(true);
  const [vocalRemoval, setVocalRemoval] = useState<VocalRemovalStatus | null>(null);
  const [useInstrumentalTrack, setUseInstrumentalTrack] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Estado do player e audio
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioEngineRef = useRef<KaraokeAudioEngine | null>(null);
  const wsClientRef = useRef<KaraokeWsClient | null>(null);
  const rtcPeersRef = useRef<Map<string, HostRtcPeer>>(new Map());
  const scoringItemIdRef = useRef<string | null>(null);
  const advancingQueueRef = useRef(false);
  // Item escolhido em "Tocar agora": toca sozinho assim que a midia terminar de preparar
  const autoPlayItemIdRef = useRef<string | null>(null);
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
  const [audioInputDevices, setAudioInputDevices] = useState<AudioInputDeviceOption[]>([]);
  const [selectedMicDeviceId, setSelectedMicDeviceId] = useState<string>(
    () => window.localStorage.getItem('karaoke_selected_mic_device') || 'default',
  );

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
    audienceAvg?: number | null;
    audienceVotes?: number;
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
    const [fetchedUsers, fetchedRoom, fetchedInfo, fetchedCatalog] = await Promise.all([
      api.listUsers(),
      api.getRoomState(),
      api.getInfo(),
      api.listCatalog().catch(() => []),
    ]);
    setUsers(fetchedUsers);
    setRoom(fetchedRoom);
    setInfo(fetchedInfo);
    setCatalogList(fetchedCatalog);
    setSelectedUserId((prev) => prev ?? fetchedUsers[0]?.id ?? null);
  }, []);

  const refreshMicDevices = useCallback(async () => {
    const list = await KaraokeAudioEngine.listAudioInputDevices().catch(() => []);
    setAudioInputDevices(list);
    return list;
  }, []);

  useEffect(() => {
    void refreshData();
    void refreshMicDevices();
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) return;
    const onDeviceChange = () => {
      void refreshMicDevices();
    };
    mediaDevices.addEventListener('devicechange', onDeviceChange);
    return () => mediaDevices.removeEventListener('devicechange', onDeviceChange);
  }, [refreshData, refreshMicDevices]);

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

      if (msg.type === 'audience:votes') {
        setRoom((prev) => ({ ...prev, audienceVotes: msg.payload }));
        return;
      }

      if (msg.type === 'stage:reaction') {
        setReactions((prev) => [...prev.slice(-10), msg.payload]);
        engine.playReactionSound(msg.payload.sound ?? 'none');
        window.setTimeout(() => {
          setReactions((prev) => prev.filter((r) => r.id !== msg.payload.id));
        }, 3200);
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
        const peerId = msg.from;
        const negId = msg.negId;

        // Fecha a conexao anterior deste celular sem deixar seus eventos derrubarem a nova
        const previous = rtcPeersRef.current.get(peerId);
        if (previous) {
          previous.pc.onconnectionstatechange = null;
          previous.pc.ontrack = null;
          previous.pc.onicecandidate = null;
          previous.pc.close();
          if (previous.dropTimer !== null) window.clearTimeout(previous.dropTimer);
        }

        const pc = new RTCPeerConnection({ iceServers: [] });
        const entry: HostRtcPeer = { pc, negId, dropTimer: null };
        // Registrado de forma sincrona: candidatos ICE que chegarem logo apos a oferta ja encontram o pc
        rtcPeersRef.current.set(peerId, entry);
        const isCurrent = () => rtcPeersRef.current.get(peerId) === entry;

        const engineReady = videoRef.current ? engine.init(videoRef.current) : Promise.resolve();

        pc.ontrack = (event) => {
          const stream = event.streams[0] ?? new MediaStream([event.track]);
          // Buffer de jitter minimo: reduz o atraso da voz na rede local
          try {
            (event.receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null }).jitterBufferTarget = 0;
          } catch {
            // Navegador sem suporte a jitterBufferTarget
          }
          void engineReady
            .then(() => {
              if (!isCurrent()) return;
              const isReconnect = engine.hasMobileStream(peerId);
              engine.attachMobileStream(peerId, stream);
              if (!isReconnect) {
                showToast(`📱 Microfone de ${msg.userName || 'Smartphone'} conectado ao vivo!`);
              }
            })
            .catch((err) => console.error('[Host WebRTC] Falha ao iniciar motor de áudio:', err));
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            ws.send({
              type: 'rtc:ice',
              from: hostPeerId,
              to: peerId,
              candidate: event.candidate.toJSON(),
              negId,
            });
          }
        };

        pc.onconnectionstatechange = () => {
          if (!isCurrent()) return;
          const state = pc.connectionState;
          if (entry.dropTimer !== null) {
            window.clearTimeout(entry.dropTimer);
            entry.dropTimer = null;
          }
          if (state === 'failed' || state === 'closed') {
            engine.detachMobileStream(peerId);
            rtcPeersRef.current.delete(peerId);
          } else if (state === 'disconnected') {
            // "disconnected" e transitorio (oscilacao do Wi-Fi) e costuma se recuperar sozinho.
            // So libera o microfone se a conexao nao voltar nem for renegociada pelo celular.
            entry.dropTimer = window.setTimeout(() => {
              if (isCurrent() && pc.connectionState !== 'connected') {
                engine.detachMobileStream(peerId);
                rtcPeersRef.current.delete(peerId);
                pc.close();
              }
            }, 12_000);
          }
        };

        try {
          // Sem await antes do setRemoteDescription: addIceCandidate posteriores entram na fila do pc
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (!isCurrent()) return;

          ws.send({
            type: 'rtc:answer',
            from: hostPeerId,
            to: peerId,
            sdp: answer,
            negId,
          });
        } catch (err) {
          console.error('[Host WebRTC] Erro ao aceitar microfone do smartphone:', err);
          if (isCurrent()) {
            engine.detachMobileStream(peerId);
            rtcPeersRef.current.delete(peerId);
            pc.close();
          }
        }
        return;
      }

      if (msg.type === 'rtc:ice') {
        const entry = rtcPeersRef.current.get(msg.from);
        // Ignora candidatos de uma negociacao anterior (negId diferente)
        if (entry && msg.candidate && (msg.negId === undefined || msg.negId === entry.negId)) {
          await entry.pc
            .addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit))
            .catch(() => {});
        }
      }
    });

    ws.connect();

    return () => {
      unsubConn();
      unsubMsg();
      ws.close();
      for (const entry of rtcPeersRef.current.values()) {
        if (entry.dropTimer !== null) window.clearTimeout(entry.dropTimer);
        entry.pc.onconnectionstatechange = null;
        entry.pc.close();
      }
      rtcPeersRef.current.clear();
      engine.dispose();
    };
  }, [showToast]);

  // Prepara automaticamente a midia e a analise DSP sempre que a musica atual muda
  const currentItemId = room.currentItem?.id ?? null;
  const currentVideoId = room.currentItem?.videoId ?? null;

  useEffect(() => {
    setUseInstrumentalTrack(false);
    setVocalRemoval(null);
    if (!room.currentItem || !currentVideoId) {
      setPreparedSong(null);
      setMediaError(null);
      setIsPlaying(false);
      setPreparingMedia(false);
      return;
    }

    let cancelled = false;
    // Descarta a midia da musica anterior: sem isso um "play" remoto durante o download
    // tocava (e pontuava) a musica antiga para o novo cantor
    setPreparedSong((prev) => (prev && prev.videoId === currentVideoId ? prev : null));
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
        void api.getVocalRemovalStatus(currentVideoId).then((st) => {
          if (!cancelled) setVocalRemoval(st);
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

  // "Tocar agora": inicia a reproducao quando a musica escolhida estiver no palco e pronta
  const preparedVideoId = preparedSong?.videoId ?? null;
  useEffect(() => {
    const wanted = autoPlayItemIdRef.current;
    if (!wanted) return;
    if (currentItemId !== wanted) {
      // O palco mudou para outra musica (pulo, remocao): cancela o play automatico
      if (currentItemId !== null && !advancingQueueRef.current) autoPlayItemIdRef.current = null;
      return;
    }
    if (preparingMedia || !preparedVideoId || preparedVideoId !== currentVideoId) return;
    autoPlayItemIdRef.current = null;
    // Mesma musica da anterior (mesmo arquivo): volta ao inicio em vez de continuar do meio
    const video = videoRef.current;
    if (video && video.currentTime > 0) video.currentTime = 0;
    void remoteHandlersRef.current?.play();
  }, [currentItemId, currentVideoId, preparedVideoId, preparingMedia]);

  // Controla musica ambiente (Filler Music) automaticamente nos intervalos
  useEffect(() => {
    audioEngineRef.current?.setStagePlaying(isPlaying);
  }, [isPlaying]);

  // Sincroniza barra de afinacao e tempo do video para a janela TV (/tv)
  useEffect(() => {
    if (!isPlaying) return;
    const syncTimer = window.setInterval(() => {
      const video = videoRef.current;
      const activeUrl =
        useInstrumentalTrack && vocalRemoval?.instrumentalUrl
          ? vocalRemoval.instrumentalUrl
          : preparedSong?.mediaUrl ?? null;
      wsClientRef.current?.send({
        type: 'playback:sync',
        payload: {
          isPlaying: Boolean(video && !video.paused && !video.ended),
          currentTimeSec: video?.currentTime ?? 0,
          durationSec: video?.duration || 0,
          videoId: room.currentItem?.videoId ?? null,
          mediaUrl: activeUrl,
          tempoRate: mixerSettings.tempoRate,
        },
      });
    }, 1200);
    return () => window.clearInterval(syncTimer);
  }, [
    isPlaying,
    mixerSettings.tempoRate,
    preparedSong?.mediaUrl,
    room.currentItem?.videoId,
    useInstrumentalTrack,
    vocalRemoval?.instrumentalUrl,
  ]);

  useEffect(() => {
    if (!isPlaying) return;
    wsClientRef.current?.send({
      type: 'tv:pitch',
      payload: {
        liveScore: meters.liveScore,
        liveScore2: meters.liveScore2,
        pitch: meters.pitchFeedback,
      },
    });
  }, [isPlaying, meters.liveScore, meters.liveScore2, meters.pitchFeedback]);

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
      const selectedDev = audioInputDevices.find((d) => d.deviceId === selectedMicDeviceId);
      const active = await engine.enableNotebookMic(
        !notebookMicEnabled,
        selectedMicDeviceId,
        Boolean(selectedDev?.isVirtualMic),
      );
      setNotebookMicEnabled(active);
      if (active) {
        // Apos conceder permissao do microfone, re-enumera dispositivos para exibir nomes reais (ex.: AudioRelay)
        const list = await refreshMicDevices();
        const virtualFound = list.find((d) => d.isAudioRelay);
        if (virtualFound && selectedMicDeviceId === 'default') {
          showToast(`📱 ${virtualFound.label} detectado! Você pode selecioná-lo no Mixer.`);
          return;
        }
      }
      showToast(active ? '🎤 Microfone ativado!' : 'Microfone desligado.');
    } catch (err) {
      showToast(`Não foi possível acessar o microfone: ${(err as Error).message}`);
    }
  };

  const handleSelectMicDevice = async (deviceId: string) => {
    setSelectedMicDeviceId(deviceId);
    window.localStorage.setItem('karaoke_selected_mic_device', deviceId);
    const dev = audioInputDevices.find((d) => d.deviceId === deviceId);

    if (notebookMicEnabled && audioEngineRef.current && videoRef.current) {
      try {
        await audioEngineRef.current.init(videoRef.current);
        await audioEngineRef.current.enableNotebookMic(true, deviceId, Boolean(dev?.isVirtualMic));
        showToast(
          dev?.isVirtualMic
            ? `📱 Microfone trocado para ${dev.label} (modo canto limpo)!`
            : `🎤 Microfone trocado para ${dev?.label || 'padrão do sistema'}.`,
        );
      } catch (err) {
        showToast(`Erro ao trocar microfone: ${(err as Error).message}`);
      }
    }
  };

  const syncPlaybackToServer = useCallback(
    (playing: boolean) => {
      const video = videoRef.current;
      const activeUrl =
        useInstrumentalTrack && vocalRemoval?.instrumentalUrl
          ? vocalRemoval.instrumentalUrl
          : preparedSong?.mediaUrl ?? null;
      wsClientRef.current?.send({
        type: 'playback:sync',
        payload: {
          isPlaying: playing,
          currentTimeSec: video?.currentTime ?? 0,
          durationSec: video?.duration || 0,
          videoId: room.currentItem?.videoId ?? null,
          mediaUrl: activeUrl,
          tempoRate: mixerSettings.tempoRate,
        },
      });
    },
    [
      mixerSettings.tempoRate,
      preparedSong?.mediaUrl,
      room.currentItem?.videoId,
      useInstrumentalTrack,
      vocalRemoval?.instrumentalUrl,
    ],
  );

  const handlePlay = async () => {
    const video = videoRef.current;
    const engine = audioEngineRef.current;
    if (!video || !engine || !room.currentItem || !preparedSong) return;

    await engine.init(video);
    await engine.resume();

    if (video.paused) {
      // Inicia a pontuacao no comeco da musica OU quando o item da fila mudou (mesma musica
      // cantada duas vezes seguidas, ou "Pular Intro" antes do play)
      if (video.currentTime < 1 || scoringItemIdRef.current !== room.currentItem.id) {
        scoringItemIdRef.current = room.currentItem.id;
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
    scoringItemIdRef.current = room.currentItem.id;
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
    // Evita reentrada (duplo clique, ou fim do video + comando remoto): a segunda chamada
    // avancava a fila de novo e descartava a musica do proximo cantor
    if (advancingQueueRef.current) return;
    advancingQueueRef.current = true;
    try {
      await finishAndScore(targetItem, video, engine);
    } finally {
      advancingQueueRef.current = false;
    }
  };

  const finishAndScore = async (
    targetItem: QueueItem,
    video: HTMLVideoElement | null,
    engine: KaraokeAudioEngine,
  ) => {
    video?.pause();
    setIsPlaying(false);
    engine.setStagePlaying(false);
    // Avisa a TV (/tv) para parar o video junto com o computador
    syncPlaybackToServer(false);
    scoringItemIdRef.current = null;

    const duetResult = engine.finishDuetScoring();
    const capturedRecording = await engine.stopRecording();

    if (duetResult) {
      // Combina Nota da Plateia (25%) com Nota Tecnica (75%) quando ativado e houver votos
      const votes = room.audienceVotes;
      const hasVotes =
        includeAudienceScore && votes && votes.queueItemId === targetItem.id && votes.voteCount > 0;
      const blendScore = (tech: typeof duetResult.combined) => {
        if (!hasVotes || !votes) return tech;
        const blendedTotal = Math.round((tech.total * 0.75 + votes.avgScore * 0.25) * 10) / 10;
        const grade: typeof tech.grade =
          blendedTotal >= 90
            ? 'S'
            : blendedTotal >= 80
              ? 'A'
              : blendedTotal >= 68
                ? 'B'
                : blendedTotal >= 52
                  ? 'C'
                  : 'D';
        return { ...tech, total: blendedTotal, grade };
      };

      const finalCombined = blendScore(duetResult.combined);
      const finalSinger1 = blendScore(duetResult.singer1);
      const finalSinger2 = duetResult.singer2 ? blendScore(duetResult.singer2) : null;
      const finalResult: DuetScoreResult = {
        isDuet: duetResult.isDuet,
        combined: finalCombined,
        singer1: finalSinger1,
        singer2: finalSinger2,
      };

      try {
        await api.recordPerformance({
          userId: targetItem.userId,
          videoId: targetItem.videoId,
          songTitle: targetItem.title,
          songArtist: targetItem.artist,
          pitchSemitones: mixerSettings.pitchSemitones,
          micSource: engine.getActiveMicSource(),
          score: finalResult.isDuet ? finalResult.singer1 : finalResult.combined,
          championshipId: targetItem.championshipId ?? null,
          championshipMatchId: targetItem.championshipMatchId ?? null,
        });

        if (finalResult.isDuet && targetItem.duetUserId && finalResult.singer2) {
          await api.recordPerformance({
            userId: targetItem.duetUserId,
            videoId: targetItem.videoId,
            songTitle: targetItem.title,
            songArtist: targetItem.artist,
            pitchSemitones: mixerSettings.pitchSemitones,
            micSource: engine.getActiveMicSource(),
            score: finalResult.singer2,
            championshipId: targetItem.championshipId ?? null,
            championshipMatchId: targetItem.championshipMatchId ?? null,
          });
        }

        // Salva gravacao da apresentacao no perfil se o usuario gravou
        if (capturedRecording) {
          const base64 = await blobToBase64(capturedRecording.blob);
          await api.uploadRecording({
            userId: targetItem.userId,
            videoId: targetItem.videoId,
            songTitle: targetItem.title,
            songArtist: targetItem.artist,
            scoreTotal: finalResult.combined.total,
            durationSec: capturedRecording.durationSec,
            audioBase64: base64,
            mimeType: capturedRecording.mimeType,
          });
          showToast(`🎙️ Gravação salva no perfil de ${targetItem.userName}!`);
        }

        const scorePayload = {
          userName: targetItem.userName,
          duetUserName: targetItem.duetUserName ?? null,
          songTitle: targetItem.title,
          result: finalResult,
          audienceAvg: hasVotes && votes ? votes.avgScore : null,
          audienceVotes: hasVotes && votes ? votes.voteCount : 0,
        };
        setLastScoreModal(scorePayload);

        // Exibe placar gigante tambem na Tela da TV (/tv)
        wsClientRef.current?.send({
          type: 'tv:score-modal',
          payload: {
            userName: targetItem.userName,
            duetUserName: targetItem.duetUserName ?? null,
            songTitle: targetItem.title,
            total: finalResult.combined.total,
            grade: finalResult.combined.grade,
            feedback: finalResult.combined.feedback,
            audienceAvg: hasVotes && votes ? votes.avgScore : null,
          },
        });
      } catch (err) {
        showToast(`Erro ao salvar nota: ${(err as Error).message}`);
      }
    }

    await api.nextInQueue();
    await refreshData();
  };

  const handleToggleRecording = async () => {
    const engine = audioEngineRef.current;
    const video = videoRef.current;
    if (!engine || !video) return;
    await engine.init(video);
    if (engine.isRecordingActive()) {
      const rec = await engine.stopRecording();
      if (rec && room.currentItem) {
        const base64 = await blobToBase64(rec.blob);
        await api.uploadRecording({
          userId: room.currentItem.userId,
          videoId: room.currentItem.videoId,
          songTitle: room.currentItem.title,
          songArtist: room.currentItem.artist,
          scoreTotal: meters.liveScore,
          durationSec: rec.durationSec,
          audioBase64: base64,
          mimeType: rec.mimeType,
        });
        showToast(`🎙️ Trecho gravado salvo no perfil de ${room.currentItem.userName}!`);
      }
    } else {
      const started = engine.startRecording();
      showToast(started ? '🔴 Gravação iniciada! Será salva ao finalizar.' : 'Gravação indisponível neste navegador.');
    }
  };

  const handleSkipIntro = () => {
    const video = videoRef.current;
    if (!video) return;
    const targetSec = detectIntroEndSec(preparedSong?.song ?? null);
    if (video.currentTime < targetSec) {
      video.currentTime = targetSec;
      syncPlaybackToServer(!video.paused);
      showToast(`⏩ Introdução pulada para ${Math.round(targetSec)}s.`);
    } else {
      video.currentTime = Math.min(video.duration || video.currentTime + 10, video.currentTime + 10);
      syncPlaybackToServer(!video.paused);
    }
  };

  const handleToggleVocalRemoval = async () => {
    if (!room.currentItem) return;
    if (vocalRemoval?.status === 'ready') {
      const nextUse = !useInstrumentalTrack;
      const curTime = videoRef.current?.currentTime ?? 0;
      const wasPlaying = Boolean(videoRef.current && !videoRef.current.paused);
      setUseInstrumentalTrack(nextUse);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.currentTime = curTime;
          if (wasPlaying) void videoRef.current.play().catch(() => {});
        }
      }, 150);
      showToast(nextUse ? '✨ Modo Instrumental IA ativado!' : 'Áudio original restaurado.');
      return;
    }

    setVocalRemoval({ videoId: room.currentItem.videoId, status: 'processing' });
    showToast('✨ Removendo voz do vídeo... aguarde alguns segundos.');
    try {
      const st = await api.generateInstrumental(room.currentItem.videoId);
      setVocalRemoval(st);
      if (st.status === 'ready') {
        const curTime = videoRef.current?.currentTime ?? 0;
        const wasPlaying = Boolean(videoRef.current && !videoRef.current.paused);
        setUseInstrumentalTrack(true);
        window.setTimeout(() => {
          if (videoRef.current) {
            videoRef.current.currentTime = curTime;
            if (wasPlaying) void videoRef.current.play().catch(() => {});
          }
        }, 150);
        showToast(
          `✨ Faixa instrumental pronta (${st.engine === 'demucs-ai' ? 'IA Demucs' : 'FFmpeg DSP'})!`,
        );
      } else {
        showToast(`Falha na remoção vocal: ${st.error || 'erro desconhecido'}`);
      }
    } catch (err) {
      setVocalRemoval({
        videoId: room.currentItem.videoId,
        status: 'error',
        error: (err as Error).message,
      });
      showToast((err as Error).message);
    }
  };

  const handleSaveCurrentFavorite = async () => {
    if (!room.currentItem) return;
    try {
      await api.saveFavorite(room.currentItem.userId, {
        videoId: room.currentItem.videoId,
        title: room.currentItem.title,
        artist: room.currentItem.artist,
        thumbnailUrl: room.currentItem.thumbnailUrl,
        preferredPitch: mixerSettings.pitchSemitones,
        preferredTempo: mixerSettings.tempoRate,
      });
      showToast(
        `❤️ Salvo nos favoritos de ${room.currentItem.userName} (tom ${
          mixerSettings.pitchSemitones > 0 ? `+${mixerSettings.pitchSemitones}` : mixerSettings.pitchSemitones
        } st, ${Math.round(mixerSettings.tempoRate * 100)}%)!`,
      );
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handleSkipSong = async () => {
    if (advancingQueueRef.current) return;
    advancingQueueRef.current = true;
    try {
      videoRef.current?.pause();
      setIsPlaying(false);
      syncPlaybackToServer(false);
      scoringItemIdRef.current = null;
      audioEngineRef.current?.finishScoring();
      // Descarta a gravacao em andamento: senao ela continuava e era salva no perfil do proximo cantor
      await audioEngineRef.current?.stopRecording();
      await api.nextInQueue();
      await refreshData();
    } finally {
      advancingQueueRef.current = false;
    }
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

  // Interrompe a musica do palco (sem nota) e coloca a escolhida para tocar imediatamente
  const handlePlayNow = async (item: QueueItem) => {
    if (advancingQueueRef.current) return;
    try {
      await api.reorderQueue({ itemId: item.id, action: 'top' });
    } catch (err) {
      showToast((err as Error).message);
      return;
    }
    autoPlayItemIdRef.current = item.id;
    try {
      await handleSkipSong();
      showToast(`▶️ Tocando agora: ${item.title}`);
    } catch (err) {
      autoPlayItemIdRef.current = null;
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

            <a
              href="/tutorial"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              <BookOpen className="h-4 w-4 text-fuchsia-400" aria-hidden="true" />
              Tutorial
            </a>

            <button
              type="button"
              onClick={() => setRouletteOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
            >
              <Dices className="h-4 w-4" aria-hidden="true" />
              Roleta
            </button>

            <button
              type="button"
              onClick={() => window.open('/tv', 'karaoke-tv', 'noopener')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
            >
              <Monitor className="h-4 w-4" aria-hidden="true" />
              Tela TV
            </button>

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
                src={
                  useInstrumentalTrack && vocalRemoval?.instrumentalUrl
                    ? vocalRemoval.instrumentalUrl
                    : preparedSong?.mediaUrl
                }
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
              {/* Barra visual de afinacao em tempo real (Fase 3) */}
              {room.currentItem && isPlaying && (
                <div className="pointer-events-none absolute right-4 bottom-3 left-4 mx-auto max-w-md">
                  <PitchVisualizer pitch={meters.pitchFeedback} compact />
                </div>
              )}

              {/* Reacoes ao vivo da plateia flutuando */}
              <ReactionOverlay reactions={reactions} />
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
                  disabled={!preparedSong || preparingMedia}
                  onClick={handleSkipIntro}
                  title="Avançar introdução silenciosa"
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  <FastForward className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                  Pular Intro
                </button>

                <button
                  type="button"
                  disabled={!room.currentItem}
                  onClick={() => void handleFinishAndScore()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Encerrar & Nota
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

                <button
                  type="button"
                  disabled={!preparedSong || vocalRemoval?.status === 'processing'}
                  onClick={() => void handleToggleVocalRemoval()}
                  title="Remover voz de vídeos comuns do YouTube (IA / DSP)"
                  className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold transition disabled:opacity-40 ${
                    useInstrumentalTrack
                      ? 'border-fuchsia-500 bg-fuchsia-500/20 text-fuchsia-200'
                      : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {vocalRemoval?.status === 'processing'
                    ? 'Separando...'
                    : useInstrumentalTrack
                      ? 'Instrumental ON'
                      : 'Remover Voz'}
                </button>

                <button
                  type="button"
                  disabled={!room.currentItem}
                  onClick={() => void handleToggleRecording()}
                  title="Gravar áudio da apresentação no perfil"
                  className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold transition disabled:opacity-40 ${
                    meters.isRecording
                      ? 'animate-pulse border-red-500 bg-red-500/25 text-red-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {meters.isRecording ? (
                    <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  ) : (
                    <Circle className="h-3.5 w-3.5 fill-red-500 text-red-500" aria-hidden="true" />
                  )}
                  {meters.isRecording ? 'Gravando' : 'Gravar'}
                </button>

                <button
                  type="button"
                  disabled={!room.currentItem}
                  onClick={() => void handleSaveCurrentFavorite()}
                  title="Salvar música + tom atual nos favoritos do cantor"
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-2.5 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
                >
                  <Heart className="h-3.5 w-3.5" aria-hidden="true" />
                  Salvar Tom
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
                {room.audienceVotes && room.audienceVotes.voteCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200">
                    <input
                      type="checkbox"
                      checked={includeAudienceScore}
                      onChange={(e) => setIncludeAudienceScore(e.target.checked)}
                      className="accent-amber-500"
                    />
                    <Star className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    Plateia: {room.audienceVotes.avgScore} ({room.audienceVotes.voteCount})
                  </label>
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
            audioInputDevices={audioInputDevices}
            selectedMicDeviceId={selectedMicDeviceId}
            connectedMics={room.connectedMics}
            analysis={preparedSong?.song?.analysis ?? null}
            onChangeSettings={handleMixerChange}
            onToggleNotebookMic={() => void handleToggleNotebookMic()}
            onSelectMicDevice={(id) => void handleSelectMicDevice(id)}
            onRefreshMicDevices={() => void refreshMicDevices()}
            onNudgeVideoSync={handleNudgeVideoSync}
            onPlaySyncBeep={() => audioEngineRef.current?.playSyncBeep()}
            onResumeAudio={() => void audioEngineRef.current?.resume()}
          />

          {/* Perfis */}
          <ProfileManager
            users={users}
            selectedUserId={selectedUserId}
            onSelectUser={setSelectedUserId}
            onOpenStats={setStatsUserId}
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
                        <button
                          type="button"
                          title={
                            room.currentItem
                              ? 'Tocar esta agora (interrompe a música atual, sem nota)'
                              : 'Tocar esta agora'
                          }
                          aria-label={`Tocar ${item.title} agora`}
                          onClick={() => void handlePlayNow(item)}
                          className="rounded-lg p-1 text-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-200"
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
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
        onClose={() => {
          setLastScoreModal(null);
          wsClientRef.current?.send({ type: 'tv:score-modal', payload: null });
        }}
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

            {lastScoreModal.audienceAvg != null && (
              <p className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs text-amber-200">
                <Star className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                Inclui Nota da Plateia (25%): <strong>{lastScoreModal.audienceAvg}</strong> ({lastScoreModal.audienceVotes} voto(s))
              </p>
            )}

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
              onClick={() => {
                setLastScoreModal(null);
                wsClientRef.current?.send({ type: 'tv:score-modal', payload: null });
              }}
              className="w-full rounded-xl bg-fuchsia-600 py-2.5 text-sm font-semibold text-white hover:bg-fuchsia-500"
            >
              Continuar Festa
            </button>
          </div>
        )}
      </ModalDialog>

      {/* Modal: Estatisticas, Medalhas, Favoritos e Gravacoes */}
      <ProfileStatsModal
        userId={statsUserId}
        onClose={() => setStatsUserId(null)}
        onPlayFavorite={(fav) => {
          if (!statsUserId) return;
          void api
            .addToQueue({
              videoId: fav.videoId,
              title: fav.title,
              artist: fav.artist,
              thumbnailUrl: fav.thumbnailUrl,
              userId: statsUserId,
              pitchSemitones: fav.preferredPitch,
              tempoRate: fav.preferredTempo,
            })
            .then(() => {
              showToast(`❤️ "${fav.title}" adicionada com seu tom salvo!`);
              void refreshData();
            });
        }}
      />

      {/* Modal: Roleta / Modo Desafio */}
      <RouletteModal
        open={rouletteOpen}
        catalogSongs={catalogList}
        selectedUser={selectedUser}
        onClose={() => setRouletteOpen(false)}
        onAcceptChallenge={({ song, pitchSemitones, tempoRate, challengeLabel }) => {
          if (!selectedUser) return;
          void api
            .addToQueue({
              videoId: song.videoId,
              url: song.url,
              title: song.title,
              artist: song.artist,
              thumbnailUrl: song.thumbnailUrl,
              durationSec: song.durationSec,
              userId: selectedUser.id,
              pitchSemitones,
              tempoRate,
            })
            .then(() => {
              showToast(`🎲 Desafio aceito (${challengeLabel}): "${song.title}"!`);
              setRouletteOpen(false);
              void refreshData();
            });
        }}
      />
    </div>
  );
}
