import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Bell,
  BookOpen,
  CheckCircle2,
  ListMusic,
  Lock,
  LockOpen,
  Mic,
  MicOff,
  Music2,
  Pause,
  Play,
  PlusCircle,
  Power,
  RotateCcw,
  Search,
  ShieldCheck,
  SkipForward,
  Star,
  Trash2,
  Trophy,
  UserPlus,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  RemoteControlAction,
  RoomStateSnapshot,
  UserProfile,
  YouTubeSearchResult,
} from '../../../shared/types';
import { api } from '../services/api';
import { KaraokeWsClient } from '../services/wsClient';

function playTurnAlertTone(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.12;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  } catch {
    // Sem suporte ou bloqueado antes de interacao
  }
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

// Abaixo deste tempo o gesto conta como "toque" (liga e mantem); acima, como "segurar para cantar"
const TAP_TO_LOCK_MS = 350;

export function MobileApp() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(
    () => window.localStorage.getItem('karaoke_mobile_user_id'),
  );
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [regName, setRegName] = useState('');
  const [regWhatsapp, setRegWhatsapp] = useState('');
  const [regError, setRegError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'mic' | 'queue' | 'ranking'>('mic');
  const [wsConnected, setWsConnected] = useState(false);
  const [room, setRoom] = useState<RoomStateSnapshot>({
    currentItem: null,
    queue: [],
    nextUpUserId: null,
    isPlaying: false,
    connectedMics: [],
    ranking: [],
    activeChampionship: null,
  });

  // Alerta de sua vez
  const [turnBanner, setTurnBanner] = useState<{
    isNow: boolean;
    songTitle: string;
    position: number;
  } | null>(null);

  // Microfone: conectado em espera + toque para ligar/silenciar + segurar para transmitir
  const [micConnected, setMicConnected] = useState(false);
  const [isHoldingMic, setIsHoldingMic] = useState(false);
  const [isMicLocked, setIsMicLocked] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [rttMs, setRttMs] = useState<number>(45);
  // Modo Canto padrao: noiseSuppression OFF evita cortar notas sustentadas no Android/iOS
  const [echoCancellation, setEchoCancellation] = useState(true);
  const [noiseSuppression, setNoiseSuppression] = useState(false);
  const [rtcStatus, setRtcStatus] = useState<string>('Desconectado');
  // null = ainda nao tentou; false = o navegador nao consegue manter a tela ligada
  const [screenAwakeOk, setScreenAwakeOk] = useState<boolean | null>(null);
  const [adminFeedback, setAdminFeedback] = useState<string | null>(null);
  const [myVoteStars, setMyVoteStars] = useState<number>(0);
  const [reactionCooldown, setReactionCooldown] = useState(false);

  // Busca de musicas no celular + parceiro de Dueto opcional
  const [query, setQuery] = useState('');
  const [duetUserId, setDuetUserId] = useState('');
  const [searchResults, setSearchResults] = useState<YouTubeSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);

  const peerIdRef = useRef(`mobile-${Math.random().toString(36).slice(2, 9)}`);
  const wsRef = useRef<KaraokeWsClient | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const reconnectRtcTimerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const wakeLockRequestedAtRef = useRef(0);
  const mutedCheckTimerRef = useRef<number | null>(null);
  const recoveringMicRef = useRef(false);
  const negIdRef = useRef<string | null>(null);
  const answeredByRef = useRef<string | null>(null);
  const lastPongAtRef = useRef(Date.now());
  const rttMsRef = useRef(45);
  const holdStartedAtRef = useRef<number | null>(null);

  const micConnectedRef = useRef(false);
  const isTransmittingRef = useRef(false);
  const selectedUserIdRef = useRef<string | null>(selectedUserId);
  const selectedUserNameRef = useRef<string>('Smartphone');
  const negotiateWebRtcRef = useRef<(() => Promise<void>) | null>(null);
  const recoverMicrophoneRef = useRef<(() => Promise<void>) | null>(null);
  const disconnectMicrophoneRef = useRef<(() => void) | null>(null);
  const requestScreenWakeLockRef = useRef<(() => Promise<void>) | null>(null);
  const scheduleMutedCheckRef = useRef<(() => void) | null>(null);

  const nameId = useId();
  const waId = useId();
  const waHintId = useId();

  const isTransmitting = micConnected && (isHoldingMic || isMicLocked);
  isTransmittingRef.current = isTransmitting;
  rttMsRef.current = rttMs;

  useEffect(() => {
    selectedUserIdRef.current = selectedUserId;
    if (selectedUserId) {
      window.localStorage.setItem('karaoke_mobile_user_id', selectedUserId);
    }
  }, [selectedUserId]);

  const loadInitial = useCallback(async () => {
    const [u, r] = await Promise.all([api.listUsers(), api.getRoomState()]);
    setUsers(u);
    setRoom(r);
    if (u.length === 0) {
      setShowRegisterForm(true);
    } else if (!selectedUserIdRef.current || !u.some((x) => x.id === selectedUserIdRef.current)) {
      setSelectedUserId(u[0].id);
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const selectedUser = users.find((u) => u.id === selectedUserId) ?? null;
  selectedUserNameRef.current = selectedUser?.name ?? 'Smartphone';

  // Ativa/silencia instantaneamente a faixa de audio (0 ms de atraso ao segurar/soltar)
  useEffect(() => {
    const stream = micStreamRef.current;
    if (stream) {
      for (const track of stream.getAudioTracks()) {
        track.enabled = isTransmitting;
      }
    }
    if (micConnected) {
      wsRef.current?.send({
        type: 'mobile:mic-status',
        payload: {
          peerId: peerIdRef.current,
          micActive: isTransmitting,
          latencyMs: rttMs + 25,
          userId: selectedUserIdRef.current ?? undefined,
          userName: selectedUserNameRef.current,
        },
      });
    }
  }, [isTransmitting, micConnected, rttMs]);

  // Mantem a tela ligada enquanto o microfone esta conectado. Se a tela bloquear, o navegador
  // suspende a pagina e o sistema corta o microfone — por isso o lock e reobtido sempre que cai.
  const requestScreenWakeLock = useCallback(async () => {
    const navWithWake = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (!navWithWake.wakeLock) {
      setScreenAwakeOk(false);
      return;
    }
    if (wakeLockRef.current || document.visibilityState !== 'visible') return;
    wakeLockRequestedAtRef.current = Date.now();
    try {
      const sentinel = await navWithWake.wakeLock.request('screen');
      if (!micConnectedRef.current) {
        void sentinel.release().catch(() => {});
        return;
      }
      wakeLockRef.current = sentinel;
      setScreenAwakeOk(true);
      sentinel.addEventListener?.('release', () => {
        if (wakeLockRef.current !== sentinel) return;
        wakeLockRef.current = null;
        // O sistema pode liberar o lock sozinho (economia de bateria, troca de aba). Reobtem,
        // com um intervalo minimo para nao entrar em loop se o sistema recusar repetidamente.
        if (
          micConnectedRef.current &&
          document.visibilityState === 'visible' &&
          Date.now() - wakeLockRequestedAtRef.current > 2000
        ) {
          void requestScreenWakeLockRef.current?.();
        }
      });
    } catch {
      // Navegador ou economia de bateria recusou: o audio segue, mas a tela pode apagar
      setScreenAwakeOk(false);
    }
  }, []);
  requestScreenWakeLockRef.current = requestScreenWakeLock;

  const sendMicStatus = useCallback((micActive: boolean) => {
    wsRef.current?.send({
      type: 'mobile:mic-status',
      payload: {
        peerId: peerIdRef.current,
        micActive,
        latencyMs: rttMsRef.current + 25,
        userId: selectedUserIdRef.current ?? undefined,
        userName: selectedUserNameRef.current,
      },
    });
  }, []);

  // Conexao WebSocket + ping de latencia + alertas de sua vez + auto-reconexao WebRTC
  useEffect(() => {
    const ws = new KaraokeWsClient('mobile', peerIdRef.current, {
      userId: selectedUser?.id,
      userName: selectedUser?.name,
    });
    wsRef.current = ws;

    const unsubConn = ws.onConnectionChange((connected) => {
      setWsConnected(connected);
      if (!connected) return;
      lastPongAtRef.current = Date.now();
      if (micConnectedRef.current && micStreamRef.current) {
        // O servidor perdeu o estado deste aparelho na reconexao: reenvia
        wsRef.current?.send({
          type: 'mobile:mic-status',
          payload: {
            peerId: peerIdRef.current,
            micActive: isTransmittingRef.current,
            latencyMs: rttMsRef.current + 25,
            userId: selectedUserIdRef.current ?? undefined,
            userName: selectedUserNameRef.current,
          },
        });
        // O audio (WebRTC) e ponto a ponto e sobrevive a uma queda do WebSocket.
        // So renegocia se o audio realmente caiu, para nao cortar a voz a toa.
        if (pcRef.current?.connectionState !== 'connected') {
          void negotiateWebRtcRef.current?.();
        }
      }
    });

    const unsubMsg = ws.onMessage(async (msg) => {
      if (msg.type === 'room:state') {
        setRoom(msg.payload);
        return;
      }

      if (msg.type === 'audience:votes') {
        setRoom((prev) => ({ ...prev, audienceVotes: msg.payload }));
        return;
      }

      if (msg.type === 'turn:alert') {
        if (msg.payload.userId === selectedUserIdRef.current) {
          setTurnBanner({
            isNow: msg.payload.isNow,
            songTitle: msg.payload.songTitle,
            position: msg.payload.position,
          });
          playTurnAlertTone();
          navigator.vibrate?.(msg.payload.isNow ? [250, 120, 250, 120, 350] : [180, 100, 180]);
        }
        return;
      }

      if (msg.type === 'rtc:pong') {
        lastPongAtRef.current = Date.now();
        const measured = Math.max(5, Math.round((Date.now() - msg.sentAt) / 2));
        setRttMs(measured);
        return;
      }

      if (msg.type === 'rtc:answer' && pcRef.current) {
        // Resposta de uma tentativa antiga, ou de um segundo computador aberto como host
        if (msg.negId !== undefined && msg.negId !== negIdRef.current) return;
        if (answeredByRef.current !== null) return;
        answeredByRef.current = msg.from;
        await pcRef.current
          .setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit))
          .catch(() => {});
        return;
      }

      if (msg.type === 'rtc:ice' && pcRef.current && msg.candidate) {
        if (msg.negId !== undefined && msg.negId !== negIdRef.current) return;
        if (answeredByRef.current !== null && msg.from !== answeredByRef.current) return;
        await pcRef.current
          .addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit))
          .catch(() => {});
      }
    });

    ws.connect();

    let lastTickAt = Date.now();
    const pingInterval = window.setInterval(() => {
      const now = Date.now();
      // Se os timers ficaram suspensos (tela bloqueada / app em segundo plano), nao conta como silencio
      if (now - lastTickAt > 9000) lastPongAtRef.current = now;
      lastTickAt = now;

      // Socket "zumbi": aberto, mas o servidor nao responde ha mais de 10 s. Acontece quando o
      // celular troca de rede ou volta do bloqueio e a conexao morre sem evento de fechamento.
      if (ws.isOpen() && now - lastPongAtRef.current > 10_000) {
        lastPongAtRef.current = now;
        ws.reconnectNow();
        return;
      }
      ws.send({ type: 'rtc:ping', from: peerIdRef.current, sentAt: now });
    }, 3000);

    return () => {
      window.clearInterval(pingInterval);
      unsubConn();
      unsubMsg();
      ws.close();
    };
  }, []);

  useEffect(() => {
    wsRef.current?.updateUserInfo({
      userId: selectedUser?.id,
      userName: selectedUser?.name,
    });
  }, [selectedUser?.id, selectedUser?.name]);

  const disconnectMicrophone = useCallback(() => {
    const wasConnected = micConnectedRef.current;
    micConnectedRef.current = false;
    isTransmittingRef.current = false;
    holdStartedAtRef.current = null;
    if (reconnectRtcTimerRef.current !== null) {
      window.clearTimeout(reconnectRtcTimerRef.current);
      reconnectRtcTimerRef.current = null;
    }
    if (mutedCheckTimerRef.current !== null) {
      window.clearTimeout(mutedCheckTimerRef.current);
      mutedCheckTimerRef.current = null;
    }
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    const sentinel = wakeLockRef.current;
    wakeLockRef.current = null;
    void sentinel?.release().catch(() => {});
    micStreamRef.current?.getTracks().forEach((t) => {
      t.onended = null;
      t.onmute = null;
      t.onunmute = null;
      t.stop();
    });
    micStreamRef.current = null;
    const pc = pcRef.current;
    pcRef.current = null;
    if (pc) {
      pc.onconnectionstatechange = null;
      pc.onicecandidate = null;
      pc.close();
    }
    void audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;

    setMicConnected(false);
    setIsHoldingMic(false);
    setIsMicLocked(false);
    setMicLevel(0);
    setRtcStatus('Desconectado');

    if (wasConnected) sendMicStatus(false);
  }, [sendMicStatus]);

  disconnectMicrophoneRef.current = disconnectMicrophone;

  // Libera microfone e conexoes SOMENTE ao sair da pagina. (Antes este efeito dependia da
  // latencia medida e desligava o microfone toda vez que o ping variava.)
  useEffect(() => () => disconnectMicrophoneRef.current?.(), []);

  const negotiateWebRtc = useCallback(async () => {
    const stream = micStreamRef.current;
    if (!stream || !micConnectedRef.current) return;

    if (reconnectRtcTimerRef.current !== null) {
      window.clearTimeout(reconnectRtcTimerRef.current);
      reconnectRtcTimerRef.current = null;
    }
    const previous = pcRef.current;
    if (previous) {
      previous.onconnectionstatechange = null;
      previous.onicecandidate = null;
      previous.close();
    }

    const pc = new RTCPeerConnection({ iceServers: [] });
    pcRef.current = pc;
    const negId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    negIdRef.current = negId;
    answeredByRef.current = null;
    setRtcStatus('Conectando ao palco...');

    // Refaz a negociacao se, apos o prazo, esta mesma conexao ainda nao estiver de pe
    const scheduleRenegotiate = (delayMs: number) => {
      if (reconnectRtcTimerRef.current !== null) {
        window.clearTimeout(reconnectRtcTimerRef.current);
      }
      reconnectRtcTimerRef.current = window.setTimeout(() => {
        reconnectRtcTimerRef.current = null;
        if (!micConnectedRef.current || pcRef.current !== pc) return;
        if (pc.connectionState === 'connected') return;
        void negotiateWebRtcRef.current?.();
      }, delayMs);
    };

    stream.getAudioTracks().forEach((track) => {
      // Perfil musical: evita o codec/OS tratar notas sustentadas como ruido
      track.contentHint = 'music';
      track.enabled = isTransmittingRef.current;
      pc.addTrack(track, stream);
    });

    pc.onicecandidate = (event) => {
      if (event.candidate && pcRef.current === pc) {
        wsRef.current?.send({
          type: 'rtc:ice',
          from: peerIdRef.current,
          to: 'host',
          candidate: event.candidate.toJSON(),
          negId,
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc || !micConnectedRef.current) return;
      const state = pc.connectionState;
      if (state === 'connected') {
        if (reconnectRtcTimerRef.current !== null) {
          window.clearTimeout(reconnectRtcTimerRef.current);
          reconnectRtcTimerRef.current = null;
        }
        setRtcStatus('Conectado ao palco');
      } else if (state === 'failed') {
        setRtcStatus('Reconectando áudio...');
        scheduleRenegotiate(300);
      } else if (state === 'disconnected') {
        // Oscilacao de Wi-Fi: o WebRTC costuma se recuperar sozinho em poucos segundos.
        // Derrubar e refazer a conexao de imediato e o que causava cortes na voz.
        setRtcStatus('Sinal instável — recuperando...');
        scheduleRenegotiate(4000);
      }
    };

    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: false });
      await pc.setLocalDescription(offer);
      if (pcRef.current !== pc) return;

      wsRef.current?.send({
        type: 'rtc:offer',
        from: peerIdRef.current,
        to: 'host',
        sdp: offer,
        negId,
        userId: selectedUserIdRef.current ?? undefined,
        userName: selectedUserNameRef.current,
      });
    } catch {
      // Cai no temporizador abaixo e tenta de novo
    }

    // Se o computador nao responder (pagina do palco fechada/recarregando, oferta perdida), tenta de novo
    if (pcRef.current === pc && pc.connectionState !== 'connected') {
      scheduleRenegotiate(8000);
    }
  }, []);

  negotiateWebRtcRef.current = negotiateWebRtc;

  const setupLocalMeter = useCallback((stream: MediaStream) => {
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    void audioCtxRef.current?.close().catch(() => {});

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx({ latencyHint: 'playback' });
    audioCtxRef.current = ctx;
    void ctx.resume().catch(() => {});

    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);

    meterTimerRef.current = window.setInterval(() => {
      if (!isTransmittingRef.current) {
        setMicLevel(0);
        return;
      }
      analyser.getFloatTimeDomainData(buf);
      let sq = 0;
      for (let i = 0; i < buf.length; i++) sq += buf[i] * buf[i];
      setMicLevel(Math.min(1, Math.sqrt(sq / buf.length) * 4));
    }, 100);
  }, []);

  const captureAudioStream = useCallback(
    async (echo: boolean, noise: boolean): Promise<MediaStream> => {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: echo,
          noiseSuppression: noise,
          autoGainControl: false,
          channelCount: 1,
        },
        video: false,
      });

      const track = stream.getAudioTracks()[0];
      if (track) {
        track.contentHint = 'music';
        track.enabled = isTransmittingRef.current;

        // Auto-recuperacao se o sistema operacional encerrar o microfone (notificacao/tela/troca de aba)
        track.onended = () => {
          if (micConnectedRef.current) {
            setRtcStatus('Microfone pausado pelo sistema — reativando...');
            void recoverMicrophoneRef.current?.();
          }
        };
        track.onmute = () => {
          if (micConnectedRef.current) {
            setRtcStatus('Sistema silenciou o microfone temporariamente...');
            scheduleMutedCheckRef.current?.();
          }
        };
        track.onunmute = () => {
          if (micConnectedRef.current) {
            setRtcStatus(
              pcRef.current?.connectionState === 'connected' ? 'Conectado ao palco' : 'Conectando ao palco...',
            );
          }
        };
      }

      return stream;
    },
    [],
  );

  const recoverMicrophone = useCallback(async () => {
    if (!micConnectedRef.current || recoveringMicRef.current) return;
    recoveringMicRef.current = true;
    try {
      const newStream = await captureAudioStream(echoCancellation, noiseSuppression);
      if (!micConnectedRef.current) {
        newStream.getTracks().forEach((t) => t.stop());
        return;
      }
      const oldStream = micStreamRef.current;
      micStreamRef.current = newStream;
      oldStream?.getTracks().forEach((t) => {
        t.onended = null;
        t.onmute = null;
        t.onunmute = null;
        t.stop();
      });

      setupLocalMeter(newStream);

      const newTrack = newStream.getAudioTracks()[0];
      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'audio');
      if (sender && newTrack && pcRef.current?.connectionState === 'connected') {
        await sender.replaceTrack(newTrack);
        setRtcStatus('Microfone reativado automaticamente');
      } else {
        await negotiateWebRtc();
      }
    } catch {
      setRtcStatus('Toque no botão para reativar o microfone');
    } finally {
      recoveringMicRef.current = false;
    }
  }, [captureAudioStream, echoCancellation, negotiateWebRtc, noiseSuppression, setupLocalMeter]);

  // Em alguns aparelhos (principalmente iPhone) o sistema deixa a faixa "muda" depois de uma
  // interrupcao e nunca dispara o retorno. Se continuar muda, captura o microfone de novo.
  const scheduleMutedCheck = useCallback(() => {
    if (mutedCheckTimerRef.current !== null) {
      window.clearTimeout(mutedCheckTimerRef.current);
    }
    mutedCheckTimerRef.current = window.setTimeout(() => {
      mutedCheckTimerRef.current = null;
      if (!micConnectedRef.current || document.visibilityState !== 'visible') return;
      const track = micStreamRef.current?.getAudioTracks()[0];
      if (!track || track.readyState === 'ended' || track.muted) {
        void recoverMicrophoneRef.current?.();
      }
    }, 2500);
  }, []);
  scheduleMutedCheckRef.current = scheduleMutedCheck;

  recoverMicrophoneRef.current = recoverMicrophone;

  // Ao voltar para a aba apos trocar de app ou desbloquear a tela, recupera WakeLock e microfone
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !micConnectedRef.current) return;
      void requestScreenWakeLock();
      void audioCtxRef.current?.resume().catch(() => {});
      // Mede a conexao na hora, sem esperar o proximo ciclo de ping
      wsRef.current?.send({ type: 'rtc:ping', from: peerIdRef.current, sentAt: Date.now() });
      const track = micStreamRef.current?.getAudioTracks()[0];
      if (!track || track.readyState === 'ended') {
        void recoverMicrophoneRef.current?.();
      } else if (track.muted) {
        scheduleMutedCheckRef.current?.();
      }
      const state = pcRef.current?.connectionState;
      if (state !== 'connected' && state !== 'connecting') {
        void negotiateWebRtcRef.current?.();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [requestScreenWakeLock]);

  const connectMicrophone = async (startLocked = false) => {
    setMicError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError(
        'O navegador bloqueou o microfone. Confirme que você abriu o endereço HTTPS (com certificado local aceito).',
      );
      return;
    }

    try {
      micConnectedRef.current = true;
      isTransmittingRef.current = startLocked;

      const stream = await captureAudioStream(echoCancellation, noiseSuppression);
      micStreamRef.current = stream;

      await requestScreenWakeLock();
      setupLocalMeter(stream);
      await negotiateWebRtc();

      setMicConnected(true);
      setIsMicLocked(startLocked);
      setIsHoldingMic(false);
    } catch (err) {
      disconnectMicrophone();
      setMicError(`Não foi possível ligar o microfone: ${(err as Error).message}`);
    }
  };

  const applyAudioPreset = async (echo: boolean, noise: boolean) => {
    setEchoCancellation(echo);
    setNoiseSuppression(noise);
    if (!micConnectedRef.current) return;
    try {
      const newStream = await captureAudioStream(echo, noise);
      const oldStream = micStreamRef.current;
      micStreamRef.current = newStream;
      oldStream?.getTracks().forEach((t) => {
        t.onended = null;
        t.onmute = null;
        t.onunmute = null;
        t.stop();
      });
      setupLocalMeter(newStream);

      const newTrack = newStream.getAudioTracks()[0];
      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'audio');
      if (sender && newTrack) {
        await sender.replaceTrack(newTrack);
      } else {
        await negotiateWebRtc();
      }
    } catch (err) {
      setMicError(`Erro ao aplicar perfil de áudio: ${(err as Error).message}`);
    }
  };

  // Botao principal: toque rapido liga/desliga o microfone (fica ligado sem segurar);
  // manter pressionado transmite so enquanto o dedo estiver no botao.
  const handleHoldStart = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (!micConnected) {
      void connectMicrophone(true);
      return;
    }
    void audioCtxRef.current?.resume().catch(() => {});
    if (isMicLocked) {
      // Estava ligado direto: tocar silencia
      holdStartedAtRef.current = null;
      setIsMicLocked(false);
      setIsHoldingMic(false);
      navigator.vibrate?.(20);
      return;
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const track = micStreamRef.current?.getAudioTracks()[0];
    if (!track || track.readyState === 'ended') {
      void recoverMicrophone();
    }
    holdStartedAtRef.current = performance.now();
    setIsHoldingMic(true);
    navigator.vibrate?.(25);
  };

  const handleHoldEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    const startedAt = holdStartedAtRef.current;
    holdStartedAtRef.current = null;
    if (startedAt === null) return;
    setIsHoldingMic(false);
    // Toque curto = deixar ligado. Cancelamentos do sistema (pointercancel) nunca travam.
    if (e.type === 'pointerup' && performance.now() - startedAt < TAP_TO_LOCK_MS) {
      setIsMicLocked(true);
      navigator.vibrate?.([30, 40, 30]);
    }
  };

  const handleToggleLock = () => {
    if (!micConnected) {
      void connectMicrophone(true);
      return;
    }
    const nextLocked = !isMicLocked;
    setIsMicLocked(nextLocked);
    setIsHoldingMic(false);
    void audioCtxRef.current?.resume().catch(() => {});
    navigator.vibrate?.(nextLocked ? [30, 40, 30] : 20);
  };

  // Reseta estrelas de voto quando muda a musica no palco
  useEffect(() => {
    setMyVoteStars(0);
  }, [room.currentItem?.id]);

  const handleSendReaction = async (
    emoji: string,
    label: string,
    sound: 'applause' | 'cheer' | 'sparkle' | 'none',
  ) => {
    if (reactionCooldown) return;
    setReactionCooldown(true);
    navigator.vibrate?.(18);
    try {
      await api.sendReaction({
        emoji,
        label,
        sound,
        byUserName: selectedUser?.name ?? 'Plateia',
      });
    } catch {
      // Ignora erro de rede transitorio
    }
    window.setTimeout(() => setReactionCooldown(false), 600);
  };

  const handleVoteAudience = async (stars: number) => {
    if (!room.currentItem) return;
    setMyVoteStars(stars);
    navigator.vibrate?.(25);
    const score = stars * 20;
    try {
      await api.sendAudienceVote({
        queueItemId: room.currentItem.id,
        voterKey: selectedUser?.id ?? peerIdRef.current,
        score,
      });
    } catch {
      // Ignora erro transitorio
    }
  };

  const handleAdminCommand = async (action: RemoteControlAction) => {
    if (!selectedUser?.isAdmin) return;
    setAdminFeedback(null);
    try {
      await api.sendRemoteControl(selectedUser.id, action);
      const labels: Record<RemoteControlAction, string> = {
        play: 'Reprodução iniciada',
        pause: 'Música pausada',
        toggle_play: room.isPlaying ? 'Música pausada' : 'Música iniciada',
        next: 'Pulando para próxima música',
        finish_score: 'Finalizando e calculando nota',
        restart: 'Música reiniciada',
      };
      setAdminFeedback(labels[action]);
      window.setTimeout(() => setAdminFeedback(null), 2500);
    } catch (err) {
      setAdminFeedback((err as Error).message);
    }
  };

  const handleAdminReorder = async (itemId: string, action: 'up' | 'down' | 'top') => {
    if (!selectedUser?.isAdmin) return;
    try {
      await api.reorderQueue({ itemId, action, requestedByUserId: selectedUser.id });
    } catch (err) {
      setAdminFeedback((err as Error).message);
    }
  };

  const handleAdminRemoveQueueItem = async (itemId: string) => {
    if (!selectedUser?.isAdmin) return;
    try {
      await api.removeFromQueue(itemId, selectedUser.id);
    } catch (err) {
      setAdminFeedback((err as Error).message);
    }
  };

  const handleAdminAssignSinger = async (
    itemId: string,
    singerUserId: string,
    duetPartnerId?: string | null,
  ) => {
    if (!selectedUser?.isAdmin) return;
    try {
      await api.assignQueueSinger(itemId, {
        userId: singerUserId,
        duetUserId: duetPartnerId,
        requestedByUserId: selectedUser.id,
      });
      const target = users.find((u) => u.id === singerUserId);
      if (target) {
        setAdminFeedback(`Cantor definido: ${target.name}`);
        window.setTimeout(() => setAdminFeedback(null), 2500);
      }
    } catch (err) {
      setAdminFeedback((err as Error).message);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError(null);
    try {
      const created = await api.createUser({
        name: regName,
        whatsapp: regWhatsapp,
        whatsappOptIn: true,
      });
      await loadInitial();
      setSelectedUserId(created.id);
      setRegName('');
      setRegWhatsapp('');
      setShowRegisterForm(false);
    } catch (err) {
      setRegError((err as Error).message);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setSearchMessage(null);
    try {
      const data = await api.searchYouTube(query, true);
      setSearchResults(data.results);
      if (data.results.length === 0) {
        setSearchMessage('Nenhuma música encontrada. Tente outro termo.');
      }
    } catch (err) {
      setSearchMessage((err as Error).message);
    } finally {
      setSearching(false);
    }
  };

  const handleEnqueue = async (song: {
    videoId: string;
    url?: string;
    title: string;
    artist: string;
    thumbnailUrl?: string;
    durationSec?: number;
  }) => {
    if (!selectedUser) {
      setShowRegisterForm(true);
      return;
    }
    try {
      const validDuet = duetUserId && duetUserId !== selectedUser.id ? duetUserId : null;
      const resp = await api.addToQueue({
        videoId: song.videoId,
        url: song.url,
        title: song.title,
        artist: song.artist,
        thumbnailUrl: song.thumbnailUrl,
        durationSec: song.durationSec,
        userId: selectedUser.id,
        duetUserId: validDuet,
      });
      setSearchMessage(
        resp.startedImmediately
          ? `🎤 "${song.title}" já está no palco!`
          : `✅ "${song.title}" entrou na fila (posição #${resp.position}).`,
      );
    } catch (err) {
      setSearchMessage((err as Error).message);
    }
  };

  const myQueuePosition = selectedUser
    ? room.currentItem?.userId === selectedUser.id || room.currentItem?.duetUserId === selectedUser.id
      ? 0
      : room.queue.findIndex((i) => i.userId === selectedUser.id || i.duetUserId === selectedUser.id) + 1
    : -1;

  const estimatedTotalLagMs = rttMs + 28;
  const lagBadgeColor =
    estimatedTotalLagMs < 70
      ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/40'
      : estimatedTotalLagMs < 130
        ? 'text-amber-300 bg-amber-500/15 border-amber-500/40'
        : 'text-red-300 bg-red-500/15 border-red-500/40';

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col bg-slate-950 pb-20 text-slate-100">
      {/* Header Mobile */}
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/90 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xl">🎤</span>
            <div>
              <h1 className="text-sm font-bold text-white">Karaokê Mobile</h1>
              <p className="text-[11px] text-slate-400">
                {selectedUser ? `${selectedUser.avatarEmoji} ${selectedUser.name}` : 'Escolha seu perfil'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
                wsConnected ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'
              }`}
            >
              {wsConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {wsConnected ? `${estimatedTotalLagMs}ms` : 'Off'}
            </span>
            <a
              href="/tutorial?from=mobile"
              className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
              aria-label="Abrir tutorial do Karaokê Interativo"
              title="Tutorial e guia AudioRelay"
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => setShowRegisterForm((v) => !v)}
              className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
              aria-label="Trocar ou criar perfil"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Seletor rapido de perfil */}
        {users.length > 0 && !showRegisterForm && (
          <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
            {users.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => setSelectedUserId(u.id)}
                className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition ${
                  u.id === selectedUserId
                    ? 'border-fuchsia-500 bg-fuchsia-500/20 text-white'
                    : 'border-slate-800 bg-slate-900 text-slate-400'
                }`}
              >
                {u.avatarEmoji} {u.name}
                {u.isAdmin ? ' ★' : ''}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Painel de Controle Remoto para Usuarios Admin */}
      {selectedUser?.isAdmin && (
        <section
          aria-label="Controle remoto de administrador"
          className="mx-4 mt-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3"
        >
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-200">
              <ShieldCheck className="h-4 w-4 text-amber-400" aria-hidden="true" />
              Controle Admin do Palco
            </span>
            {adminFeedback && <span className="text-[11px] text-amber-100">{adminFeedback}</span>}
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              disabled={!room.currentItem}
              onClick={() => void handleAdminCommand('toggle_play')}
              className="flex flex-col items-center gap-1 rounded-xl bg-fuchsia-600 py-2 text-[11px] font-semibold text-white active:scale-95 disabled:opacity-40"
            >
              {room.isPlaying ? (
                <Pause className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              {room.isPlaying ? 'Pausar' : 'Iniciar'}
            </button>
            <button
              type="button"
              disabled={!room.currentItem}
              onClick={() => void handleAdminCommand('restart')}
              className="flex flex-col items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 py-2 text-[11px] font-medium text-slate-200 active:scale-95 disabled:opacity-40"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Reiniciar
            </button>
            <button
              type="button"
              disabled={!room.currentItem}
              onClick={() => void handleAdminCommand('finish_score')}
              className="flex flex-col items-center gap-1 rounded-xl bg-emerald-600/85 py-2 text-[11px] font-semibold text-white active:scale-95 disabled:opacity-40"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Dar Nota
            </button>
            <button
              type="button"
              disabled={!room.currentItem}
              onClick={() => void handleAdminCommand('next')}
              className="flex flex-col items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 py-2 text-[11px] font-medium text-slate-200 active:scale-95 disabled:opacity-40"
            >
              <SkipForward className="h-4 w-4" aria-hidden="true" />
              Pular
            </button>
          </div>
          {room.currentItem && users.length > 0 && (
            <div className="mt-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-slate-950/70 px-2.5 py-1.5 text-[11px]">
                <span className="shrink-0 text-amber-200">Cantor no palco:</span>
                <select
                  aria-label="Atribuir quem está cantando no palco"
                  value={room.currentItem.userId}
                  onChange={(e) => void handleAdminAssignSinger(room.currentItem!.id, e.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-right font-semibold text-white focus:outline-none"
                >
                  {users.map((u) => (
                    <option key={u.id} value={u.id} className="bg-slate-900 text-white">
                      {u.avatarEmoji} {u.name}
                    </option>
                  ))}
                </select>
              </div>
              {users.length >= 2 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-fuchsia-500/30 bg-slate-950/70 px-2.5 py-1.5 text-[11px]">
                  <span className="shrink-0 text-fuchsia-200">Dueto (2º cantor):</span>
                  <select
                    aria-label="Selecionar segundo cantor para dueto"
                    value={room.currentItem.duetUserId ?? ''}
                    onChange={(e) =>
                      void handleAdminAssignSinger(
                        room.currentItem!.id,
                        room.currentItem!.userId,
                        e.target.value || null,
                      )
                    }
                    className="min-w-0 flex-1 bg-transparent text-right font-semibold text-white focus:outline-none"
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
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Alerta de SUA VEZ */}
      {turnBanner && (
        <div
          role="alert"
          className={`mx-4 mt-3 flex items-center justify-between gap-2 rounded-2xl border p-3.5 shadow-lg ${
            turnBanner.isNow
              ? 'animate-pulse border-fuchsia-400 bg-fuchsia-600/30 text-white'
              : 'border-amber-400/60 bg-amber-500/20 text-amber-100'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Bell className="h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="text-xs">
              <p className="font-bold">
                {turnBanner.isNow ? '🎤 É A SUA VEZ NO PALCO!' : '⏳ PREPARE-SE! VOCÊ É O PRÓXIMO!'}
              </p>
              <p className="opacity-90">{turnBanner.songTitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTurnBanner(null)}
            className="rounded-lg bg-slate-950/50 px-2 py-1 text-[11px]"
          >
            OK
          </button>
        </div>
      )}

      {/* Cadastro rapido com WhatsApp */}
      {showRegisterForm && (
        <form
          onSubmit={handleRegister}
          className="m-4 space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
        >
          <h2 className="text-sm font-bold text-white">Novo Perfil de Cantor</h2>
          {regError && (
            <p role="alert" className="rounded-lg bg-red-500/20 p-2 text-xs text-red-200">
              {regError}
            </p>
          )}
          <div>
            <label htmlFor={nameId} className="mb-1 block text-xs text-slate-300">
              Seu nome
            </label>
            <input
              id={nameId}
              type="text"
              required
              autoComplete="name"
              value={regName}
              onChange={(e) => setRegName(e.target.value)}
              placeholder="Ex.: Lucas"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor={waId} className="mb-1 block text-xs text-slate-300">
              Seu WhatsApp (DDD + número)
            </label>
            <p id={waHintId} className="mb-1 text-[11px] text-slate-400">
              Para futuro envio de gravações e prints das suas notas.
            </p>
            <input
              id={waId}
              type="tel"
              required
              autoComplete="tel"
              aria-describedby={waHintId}
              value={regWhatsapp}
              onChange={(e) => setRegWhatsapp(e.target.value)}
              placeholder="(11) 99999-8888"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-xl bg-fuchsia-600 py-2 text-xs font-semibold text-white"
            >
              Cadastrar e Entrar
            </button>
            {users.length > 0 && (
              <button
                type="button"
                onClick={() => setShowRegisterForm(false)}
                className="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300"
              >
                Voltar
              </button>
            )}
          </div>
        </form>
      )}

      {/* Conteudo das abas */}
      <main className="flex-1 p-4">
        {/* ABA 1: MICROFONE ESTILO WHATSAPP (SEGURAR + TRAVAR) */}
        {activeTab === 'mic' && (
          <div className="space-y-4">
            {/* Status de vez na fila */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 text-xs">
              {room.currentItem ? (
                <p className="text-slate-300">
                  No palco agora:{' '}
                  <strong className="text-white">
                    {room.currentItem.userName}
                    {room.currentItem.duetUserName ? ` + ${room.currentItem.duetUserName}` : ''}
                  </strong>{' '}
                  — {room.currentItem.title}
                </p>
              ) : (
                <p className="text-slate-400">Palco livre. Adicione uma música na aba Fila.</p>
              )}
              {myQueuePosition === 0 && (
                <p className="mt-1 font-bold text-fuchsia-300">🎤 Você está cantando agora!</p>
              )}
              {myQueuePosition > 0 && (
                <p className="mt-1 font-semibold text-cyan-300">
                  Sua próxima música está na posição #{myQueuePosition} da fila.
                </p>
              )}
            </div>

            {/* Reacoes ao vivo + Nota da Plateia (Fase 3) */}
            {room.currentItem && (
              <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 text-xs">
                <div>
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Reações ao vivo na TV
                  </p>
                  <div className="grid grid-cols-6 gap-1.5">
                    {[
                      { emoji: '👏', label: 'Aplausos', sound: 'applause' as const },
                      { emoji: '🔥', label: 'Show', sound: 'cheer' as const },
                      { emoji: '🎉', label: 'Festa', sound: 'sparkle' as const },
                      { emoji: '❤️', label: 'Amei', sound: 'sparkle' as const },
                      { emoji: '🎤', label: 'Mandou bem', sound: 'cheer' as const },
                      { emoji: '😂', label: 'Hilário', sound: 'none' as const },
                    ].map((r) => (
                      <button
                        key={r.emoji}
                        type="button"
                        disabled={reactionCooldown}
                        aria-label={`Enviar reação ${r.label}`}
                        onClick={() => void handleSendReaction(r.emoji, r.label, r.sound)}
                        className="flex h-10 items-center justify-center rounded-xl border border-slate-700 bg-slate-950 text-lg transition active:scale-90 hover:border-fuchsia-500/60"
                      >
                        {r.emoji}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-t border-slate-800 pt-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-amber-300">Nota da Plateia</span>
                    <span className="text-slate-400">
                      {room.audienceVotes && room.audienceVotes.voteCount > 0
                        ? `Média ${room.audienceVotes.avgScore} (${room.audienceVotes.voteCount} voto(s))`
                        : 'Vote na apresentação!'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    {[1, 2, 3, 4, 5].map((stars) => (
                      <button
                        key={stars}
                        type="button"
                        aria-label={`Dar ${stars} estrela(s)`}
                        onClick={() => void handleVoteAudience(stars)}
                        className={`flex flex-1 items-center justify-center gap-0.5 rounded-xl border py-1.5 text-xs font-bold transition active:scale-95 ${
                          myVoteStars >= stars
                            ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                            : 'border-slate-800 bg-slate-950 text-slate-400'
                        }`}
                      >
                        <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                        {stars}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Area principal do Microfone estilo WhatsApp */}
            <div className="flex flex-col items-center rounded-3xl border border-slate-800 bg-slate-900/80 p-6 text-center">
              {!micConnected ? (
                <>
                  <button
                    type="button"
                    onClick={() => void connectMicrophone(true)}
                    className="flex h-36 w-36 flex-col items-center justify-center rounded-full border-4 border-fuchsia-500 bg-fuchsia-600/20 font-bold text-white shadow-xl shadow-fuchsia-600/20 transition active:scale-95"
                  >
                    <Mic className="mb-1.5 h-12 w-12" aria-hidden="true" />
                    <span className="px-3 text-xs uppercase tracking-wider">Conectar Microfone</span>
                  </button>
                  <p className="mt-4 text-xs text-slate-400">
                    Toque para ligar o microfone — ele <strong>fica ligado sem precisar segurar</strong>. Depois, toque no botão para silenciar ou religar.
                  </p>
                </>
              ) : (
                <>
                  {/* Botao principal: toque liga/desliga, segurar transmite so enquanto pressionado */}
                  <button
                    type="button"
                    onPointerDown={handleHoldStart}
                    onPointerUp={handleHoldEnd}
                    onPointerCancel={handleHoldEnd}
                    onContextMenu={(e) => e.preventDefault()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (!e.repeat) handleToggleLock();
                      }
                    }}
                    aria-pressed={isTransmitting}
                    aria-label={isTransmitting ? 'Silenciar microfone' : 'Ligar microfone'}
                    className={`flex h-40 w-40 touch-none select-none flex-col items-center justify-center rounded-full border-4 font-bold transition ${
                      isTransmitting
                        ? 'scale-105 border-emerald-400 bg-emerald-500/25 text-emerald-100 shadow-2xl shadow-emerald-500/35'
                        : 'border-cyan-500/70 bg-cyan-500/15 text-cyan-100 shadow-lg'
                    }`}
                  >
                    {isTransmitting ? (
                      <Mic className="mb-1.5 h-12 w-12 animate-pulse" aria-hidden="true" />
                    ) : (
                      <MicOff className="mb-1.5 h-11 w-11 opacity-80" aria-hidden="true" />
                    )}
                    <span className="px-3 text-xs uppercase tracking-wider">
                      {isMicLocked
                        ? 'Ao Vivo — toque p/ silenciar'
                        : isHoldingMic
                          ? 'Transmitindo...'
                          : 'Toque p/ ligar'}
                    </span>
                  </button>

                  {/* Controles estilo cadeado do WhatsApp + Desconectar */}
                  <div className="mt-4 flex w-full gap-2">
                    <button
                      type="button"
                      onClick={handleToggleLock}
                      className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                        isMicLocked
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {isMicLocked ? (
                        <>
                          <LockOpen className="h-4 w-4" aria-hidden="true" />
                          Silenciar microfone
                        </>
                      ) : (
                        <>
                          <Lock className="h-4 w-4" aria-hidden="true" />
                          Deixar ligado
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={disconnectMicrophone}
                      aria-label="Desconectar microfone"
                      title="Desconectar microfone"
                      className="inline-flex items-center justify-center rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2.5 text-xs font-semibold text-red-200 hover:bg-red-500/25"
                    >
                      <Power className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <p className="mt-2.5 text-[11px] text-slate-400">
                    {isMicLocked
                      ? 'Microfone ligado direto. Toque no botão para silenciar nas pausas.'
                      : 'Toque uma vez para deixar ligado, ou segure o botão para transmitir só enquanto pressiona.'}
                  </p>
                  {screenAwakeOk === false && (
                    <p className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                      Este navegador não consegue manter a tela ligada. Se a tela bloquear, o celular corta o
                      microfone: aumente o tempo de bloqueio automático nas configurações enquanto canta.
                    </p>
                  )}
                </>
              )}

              {/* Medidor de voz */}
              <div className="mt-5 w-full">
                <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                  <span>{isTransmitting ? 'Transmitindo voz ao vivo' : 'Microfone em espera (silenciado)'}</span>
                  <span>{Math.round(micLevel * 100)}%</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-all duration-75 ${
                      isTransmitting
                        ? 'bg-gradient-to-r from-emerald-400 to-cyan-400'
                        : 'bg-slate-600'
                    }`}
                    style={{ width: `${Math.round(micLevel * 100)}%` }}
                  />
                </div>
              </div>

              {micError && (
                <p role="alert" className="mt-3 rounded-xl bg-red-500/15 p-2.5 text-xs text-red-200">
                  {micError}
                </p>
              )}
            </div>

            {/* Modo Canto & Gestao de Lag */}
            <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                  <Music2 className="h-4 w-4 text-fuchsia-400" aria-hidden="true" />
                  Modo Canto & Lag
                </span>
                <span className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${lagBadgeColor}`}>
                  ~{estimatedTotalLagMs} ms
                </span>
              </div>

              <p className="text-[11px] text-cyan-300">Status: {rtcStatus}</p>

              {/* Presets rapidos para evitar corte de notas */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void applyAudioPreset(true, false)}
                  className={`rounded-xl border px-2.5 py-2 text-left text-[11px] transition ${
                    echoCancellation && !noiseSuppression
                      ? 'border-fuchsia-500 bg-fuchsia-500/20 text-white'
                      : 'border-slate-800 bg-slate-950 text-slate-400'
                  }`}
                >
                  <div className="font-semibold">Modo Canto</div>
                  <div className="text-[10px] opacity-80">Não corta notas longas</div>
                </button>
                <button
                  type="button"
                  onClick={() => void applyAudioPreset(false, false)}
                  className={`rounded-xl border px-2.5 py-2 text-left text-[11px] transition ${
                    !echoCancellation && !noiseSuppression
                      ? 'border-cyan-500 bg-cyan-500/20 text-white'
                      : 'border-slate-800 bg-slate-950 text-slate-400'
                  }`}
                >
                  <div className="font-semibold">Voz Pura (Cru)</div>
                  <div className="text-[10px] opacity-80">Zero filtros do celular</div>
                </button>
              </div>

              <label className="flex items-center justify-between pt-1 text-slate-300">
                <span>Cancelamento de eco (reduz microfonia)</span>
                <input
                  type="checkbox"
                  checked={echoCancellation}
                  onChange={(e) => void applyAudioPreset(e.target.checked, noiseSuppression)}
                  className="accent-fuchsia-500"
                />
              </label>
              <label className="flex items-center justify-between text-slate-300">
                <span>Supressão de ruído (pode cortar notas longas)</span>
                <input
                  type="checkbox"
                  checked={noiseSuppression}
                  onChange={(e) => void applyAudioPreset(echoCancellation, e.target.checked)}
                  className="accent-fuchsia-500"
                />
              </label>

              <div className="border-t border-slate-800 pt-2 text-[11px] text-slate-400">
                Quer usar o app nativo <strong>AudioRelay</strong> (USB/Wi-Fi sem cortes)?{' '}
                <a
                  href="/tutorial?from=mobile#audiorelay"
                  className="font-semibold text-emerald-300 underline"
                >
                  Ver tutorial completo
                </a>
              </div>
            </div>
          </div>
        )}

        {/* ABA 2: ADICIONAR MUSICAS & FILA */}
        {activeTab === 'queue' && (
          <div className="space-y-4">
            <form onSubmit={handleSearch} className="flex gap-2">
              <input
                type="search"
                aria-label="Pesquisar música no YouTube"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar música ou artista..."
                className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white"
              />
              <button
                type="submit"
                disabled={searching}
                className="rounded-xl bg-cyan-600 px-4 py-2.5 text-xs font-semibold text-white"
              >
                {searching ? '...' : <Search className="h-4 w-4" />}
              </button>
            </form>

            {users.length >= 2 && selectedUser && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
                <span className="text-slate-300">Modo de canto:</span>
                <select
                  aria-label="Selecionar parceiro de dueto"
                  value={duetUserId}
                  onChange={(e) => setDuetUserId(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                >
                  <option value="">Solo</option>
                  {users
                    .filter((u) => u.id !== selectedUser.id)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        Dueto com {u.avatarEmoji} {u.name}
                      </option>
                    ))}
                </select>
              </div>
            )}

            {searchMessage && (
              <div
                aria-live="polite"
                className="rounded-xl border border-cyan-500/40 bg-cyan-500/15 p-2.5 text-xs text-cyan-100"
              >
                {searchMessage}
              </div>
            )}

            {searchResults.length > 0 && (
              <div className="space-y-2">
                {searchResults.map((item) => (
                  <div key={item.videoId} className="rounded-xl border border-slate-800 bg-slate-900 p-2.5">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={item.thumbnailUrl}
                        alt=""
                        className="h-12 w-20 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-white">{item.title}</p>
                        <p className="truncate text-[11px] text-slate-400">{item.artist}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleEnqueue(item)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-fuchsia-600 px-2.5 py-2 text-xs font-semibold text-white"
                      >
                        <PlusCircle className="h-3.5 w-3.5" />
                        Fila
                      </button>
                    </div>
                    {item.existingCatalogMatch && (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-amber-500/15 px-2 py-1.5 text-[11px] text-amber-200">
                        <span className="flex items-center gap-1">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          Versão já catalogada!
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleEnqueue(item.existingCatalogMatch!)}
                          className="rounded bg-amber-500/30 px-2 py-0.5 font-semibold"
                        >
                          Usar do histórico
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Fila Atual */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Próximas na Fila ({room.queue.length})
                </h2>
                {selectedUser?.isAdmin && (
                  <span className="text-[10px] font-semibold text-amber-300">Modo Admin: reordene abaixo</span>
                )}
              </div>
              {room.queue.length === 0 ? (
                <p className="text-xs text-slate-500">Nenhuma música aguardando na fila.</p>
              ) : (
                <ol className="space-y-2">
                  {room.queue.map((item, idx) => (
                    <li
                      key={item.id}
                      className={`rounded-xl border p-2.5 text-xs ${
                        item.userId === selectedUserId
                          ? 'border-fuchsia-500/50 bg-fuchsia-500/15'
                          : 'border-slate-800 bg-slate-950/60'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-400">#{idx + 1}</span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-white">{item.title}</p>
                          {selectedUser?.isAdmin ? (
                            <select
                              aria-label={`Trocar cantor de ${item.title}`}
                              value={item.userId}
                              onChange={(e) => void handleAdminAssignSinger(item.id, e.target.value)}
                              className="mt-1 rounded-lg border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
                            >
                              {users.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.avatarEmoji} {u.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <p className="truncate text-[11px] text-slate-400">
                              {item.userAvatarEmoji} {item.userName}
                              {item.duetUserName ? ` + ${item.duetUserAvatarEmoji ?? '🎤'} ${item.duetUserName}` : ''}
                            </p>
                          )}
                        </div>
                        {selectedUser?.isAdmin && (
                          <div className="flex shrink-0 items-center gap-0.5">
                            {idx > 0 && (
                              <>
                                <button
                                  type="button"
                                  aria-label={`Colocar ${item.title} no topo`}
                                  onClick={() => void handleAdminReorder(item.id, 'top')}
                                  className="rounded-lg p-1.5 text-cyan-300 hover:bg-slate-800"
                                >
                                  <ArrowUpToLine className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Subir ${item.title}`}
                                  onClick={() => void handleAdminReorder(item.id, 'up')}
                                  className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                            {idx < room.queue.length - 1 && (
                              <button
                                type="button"
                                aria-label={`Descer ${item.title}`}
                                onClick={() => void handleAdminReorder(item.id, 'down')}
                                className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Remover ${item.title}`}
                              onClick={() => void handleAdminRemoveQueueItem(item.id)}
                              className="rounded-lg p-1.5 text-red-300 hover:bg-red-500/20"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        )}

        {/* ABA 3: RANKING & CAMPEONATO */}
        {activeTab === 'ranking' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
              <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-300">
                <Trophy className="h-4 w-4" />
                Ranking Geral
              </h2>
              {room.ranking.length === 0 ? (
                <p className="text-xs text-slate-400">Ainda não há notas registradas.</p>
              ) : (
                <ol className="space-y-2">
                  {room.ranking.map((r, idx) => (
                    <li
                      key={r.userId}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                        r.userId === selectedUserId
                          ? 'border-cyan-500/50 bg-cyan-500/15'
                          : 'border-slate-800 bg-slate-950/60'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-400">#{idx + 1}</span>
                        <span>{r.avatarEmoji}</span>
                        <div>
                          <p className="font-semibold text-white">{r.userName}</p>
                          <p className="text-[10px] text-slate-400">
                            {r.songsSung} música(s) • Melhor: {r.bestScore}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-base font-bold text-cyan-300">{r.avgScore}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {room.activeChampionship && (
              <div className="rounded-2xl border border-amber-500/30 bg-slate-900/80 p-4">
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
                  🏆 {room.activeChampionship.name}
                </h2>
                <div className="space-y-1.5">
                  {room.activeChampionship.standings.map((st, idx) => (
                    <div
                      key={st.userId}
                      className="flex items-center justify-between rounded-xl bg-slate-950/70 px-3 py-2 text-xs"
                    >
                      <span>
                        <strong className="mr-2 font-mono text-slate-400">{idx + 1}º</strong>
                        {st.avatarEmoji} {st.userName}
                      </span>
                      <span className="font-mono font-bold text-amber-300">
                        {st.points} pts (média {st.avgScore})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Navegacao inferior estilo App */}
      <nav
        aria-label="Navegação principal mobile"
        className="fixed right-0 bottom-0 left-0 z-20 mx-auto grid max-w-md grid-cols-3 border-t border-slate-800 bg-slate-950/95 backdrop-blur"
      >
        <button
          type="button"
          onClick={() => setActiveTab('mic')}
          className={`flex flex-col items-center gap-1 py-3 text-[11px] font-medium ${
            activeTab === 'mic' ? 'text-fuchsia-400' : 'text-slate-400'
          }`}
        >
          <Mic className="h-5 w-5" aria-hidden="true" />
          Microfone
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('queue')}
          className={`flex flex-col items-center gap-1 py-3 text-[11px] font-medium ${
            activeTab === 'queue' ? 'text-cyan-400' : 'text-slate-400'
          }`}
        >
          <ListMusic className="h-5 w-5" aria-hidden="true" />
          Fila ({room.queue.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ranking')}
          className={`flex flex-col items-center gap-1 py-3 text-[11px] font-medium ${
            activeTab === 'ranking' ? 'text-amber-400' : 'text-slate-400'
          }`}
        >
          <Trophy className="h-5 w-5" aria-hidden="true" />
          Ranking
        </button>
      </nav>
    </div>
  );
}
