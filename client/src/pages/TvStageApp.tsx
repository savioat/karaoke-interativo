import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Sparkles, Star, Trophy } from 'lucide-react';
import type {
  LivePitchFeedback,
  RoomStateSnapshot,
  ServerNetworkInfo,
  StageReactionEvent,
} from '../../../shared/types';
import { api } from '../services/api';
import { KaraokeWsClient } from '../services/wsClient';
import { PitchVisualizer } from '../components/PitchVisualizer';
import { ReactionOverlay } from '../components/ReactionOverlay';

const EMPTY_PITCH: LivePitchFeedback = {
  noteName: null,
  centsOff: 0,
  inTuneScore: 0,
  isVoiced: false,
};

/**
 * Modo Tela Dupla (/tv):
 * Exibe apenas palco de video, barra de afinacao em tempo real, reacoes da plateia,
 * proximo cantor, QR Code e resultado gigante na TV — mantendo controles no notebook.
 */
export function TvStageApp() {
  const [info, setInfo] = useState<ServerNetworkInfo | null>(null);
  const [room, setRoom] = useState<RoomStateSnapshot>({
    currentItem: null,
    queue: [],
    nextUpUserId: null,
    isPlaying: false,
    connectedMics: [],
    ranking: [],
    activeChampionship: null,
    audienceVotes: null,
  });
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [liveScore, setLiveScore] = useState(0);
  const [liveScore2, setLiveScore2] = useState<number | null>(null);
  const [pitch, setPitch] = useState<LivePitchFeedback>(EMPTY_PITCH);
  const [reactions, setReactions] = useState<StageReactionEvent[]>([]);
  const [scoreBanner, setScoreBanner] = useState<{
    userName: string;
    duetUserName?: string | null;
    songTitle: string;
    total: number;
    grade: string;
    feedback: string;
    audienceAvg?: number | null;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    void api.getInfo().then(setInfo).catch(() => {});
    void api.getRoomState().then(setRoom).catch(() => {});

    const ws = new KaraokeWsClient('tv', `tv-${Math.random().toString(36).slice(2, 8)}`);
    const unsub = ws.onMessage((msg) => {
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
        window.setTimeout(() => {
          setReactions((prev) => prev.filter((r) => r.id !== msg.payload.id));
        }, 3200);
        return;
      }
      if (msg.type === 'tv:pitch') {
        setLiveScore(msg.payload.liveScore);
        setLiveScore2(msg.payload.liveScore2);
        setPitch(msg.payload.pitch);
        return;
      }
      if (msg.type === 'tv:score-modal') {
        setScoreBanner(msg.payload);
        return;
      }
      if (msg.type === 'playback:sync') {
        const video = videoRef.current;
        if (msg.payload.mediaUrl && msg.payload.mediaUrl !== mediaUrl) {
          setMediaUrl(msg.payload.mediaUrl);
        }
        if (video) {
          if (msg.payload.tempoRate) {
            video.playbackRate = msg.payload.tempoRate;
          }
          if (Math.abs(video.currentTime - msg.payload.currentTimeSec) > 0.45) {
            video.currentTime = msg.payload.currentTimeSec;
          }
          if (msg.payload.isPlaying && video.paused) {
            void video.play().catch(() => {});
          } else if (!msg.payload.isPlaying && !video.paused) {
            video.pause();
          }
        }
      }
    });

    ws.connect();
    return () => {
      unsub();
      ws.close();
    };
  }, [mediaUrl]);

  const currentVideoId = room.currentItem?.videoId ?? null;
  useEffect(() => {
    if (!currentVideoId) {
      setMediaUrl(null);
      return;
    }
    setMediaUrl((prev) => prev || `/api/media/${currentVideoId}`);
  }, [currentVideoId]);

  const nextSinger = room.queue[0] ?? null;

  return (
    <div className="relative flex h-dvh w-screen flex-col overflow-hidden bg-black text-white select-none">
      {/* Video Principal em Tela Cheia (mudo na TV pois o som sai pelo Mixer do Host) */}
      <div className="relative flex-1 bg-black">
        <video
          ref={videoRef}
          src={mediaUrl ?? undefined}
          muted
          playsInline
          className="h-full w-full object-contain"
        />

        {!room.currentItem && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-slate-950 via-fuchsia-950/35 to-cyan-950/35 p-8 text-center">
            <Sparkles className="mb-4 h-16 w-16 text-fuchsia-400" aria-hidden="true" />
            <h1 className="text-4xl font-extrabold tracking-tight text-white">Karaokê Interativo</h1>
            <p className="mt-2 text-lg text-slate-300">
              Escaneie o QR Code no celular para escolher sua música e entrar no palco!
            </p>
            {info && (
              <div className="mt-6 flex flex-col items-center rounded-3xl border border-slate-700 bg-slate-950/80 p-5 shadow-2xl">
                <img
                  src={info.qrCodeDataUrl}
                  alt="QR Code para celular"
                  className="h-44 w-44 rounded-2xl border-4 border-white bg-white p-1"
                />
                <code className="mt-3 text-sm text-cyan-300">{info.mobileUrl}</code>
              </div>
            )}
          </div>
        )}

        {/* HUD Superior na TV */}
        {room.currentItem && (
          <div className="pointer-events-none absolute top-4 right-4 left-4 flex items-start justify-between gap-4">
            <div className="flex items-center gap-3 rounded-2xl border border-white/15 bg-slate-950/80 px-4 py-2.5 backdrop-blur">
              <span className="text-2xl">{room.currentItem.userAvatarEmoji}</span>
              <div>
                <p className="text-lg font-bold leading-tight text-white">
                  {room.currentItem.userName}
                  {room.currentItem.duetUserName ? ` + ${room.currentItem.duetUserName}` : ''}
                </p>
                <p className="text-xs text-slate-300">
                  {room.currentItem.title} — {room.currentItem.artist}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {room.audienceVotes && room.audienceVotes.voteCount > 0 && (
                <div className="flex items-center gap-1.5 rounded-2xl border border-amber-400/40 bg-slate-950/85 px-3.5 py-2 text-sm backdrop-blur">
                  <Star className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span className="font-mono font-bold text-amber-300">
                    {room.audienceVotes.avgScore}
                  </span>
                  <span className="text-xs text-slate-400">({room.audienceVotes.voteCount})</span>
                </div>
              )}

              <div className="rounded-2xl border border-cyan-500/40 bg-slate-950/85 px-4 py-2 text-right backdrop-blur">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Nota ao vivo</p>
                <p className="font-mono text-2xl font-extrabold text-cyan-300">
                  {liveScore2 !== null
                    ? `${liveScore.toFixed(0)} | ${liveScore2.toFixed(0)}`
                    : liveScore.toFixed(1)}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Barra de afinacao em tempo real na parte inferior do video */}
        {room.currentItem && room.isPlaying && (
          <div className="pointer-events-none absolute right-6 bottom-5 left-6 mx-auto max-w-xl">
            <PitchVisualizer pitch={pitch} />
          </div>
        )}

        {/* Reacoes da plateia flutuando */}
        <ReactionOverlay reactions={reactions} />

        {/* Overlay de Resultado Final na TV */}
        {scoreBanner && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/85 p-6 backdrop-blur-md">
            <div className="w-full max-w-lg rounded-3xl border border-fuchsia-500/60 bg-slate-900 p-8 text-center shadow-2xl">
              <p className="text-sm uppercase tracking-widest text-slate-400">{scoreBanner.songTitle}</p>
              <h2 className="mt-1 text-3xl font-extrabold text-white">
                {scoreBanner.userName}
                {scoreBanner.duetUserName ? ` + ${scoreBanner.duetUserName}` : ''}
              </h2>
              <div className="mx-auto my-6 flex h-36 w-36 flex-col items-center justify-center rounded-full border-4 border-fuchsia-500 bg-fuchsia-500/20">
                <span className="font-mono text-5xl font-black text-white">
                  {scoreBanner.total.toFixed(1)}
                </span>
                <span className="text-sm font-bold text-fuchsia-300">Nota {scoreBanner.grade}</span>
              </div>
              {scoreBanner.audienceAvg != null && (
                <p className="mb-2 text-sm text-amber-300">
                  ⭐ Nota da Plateia incluída: {scoreBanner.audienceAvg}
                </p>
              )}
              <p className="text-base text-slate-200">{scoreBanner.feedback}</p>
            </div>
          </div>
        )}
      </div>

      {/* Rodape da TV: Proximo Cantor + Lider do Ranking + QR Code compacto */}
      <footer className="flex items-center justify-between gap-4 border-t border-slate-800 bg-slate-950 px-5 py-2.5 text-sm">
        <div className="flex items-center gap-4">
          {nextSinger ? (
            <div className="flex items-center gap-2">
              <span className="rounded-lg bg-fuchsia-600/30 px-2 py-0.5 text-xs font-bold uppercase text-fuchsia-300">
                Próximo
              </span>
              <span className="font-semibold text-white">
                {nextSinger.userAvatarEmoji} {nextSinger.userName}
              </span>
              <span className="text-slate-400">— {nextSinger.title}</span>
            </div>
          ) : (
            <span className="text-slate-400">Fila livre — adicione a próxima música pelo celular!</span>
          )}
        </div>

        <div className="flex items-center gap-4">
          {room.ranking[0] && (
            <div className="hidden items-center gap-1.5 text-xs text-amber-300 md:flex">
              <Trophy className="h-4 w-4" aria-hidden="true" />
              Líder: <strong>{room.ranking[0].userName}</strong> ({room.ranking[0].avgScore})
            </div>
          )}

          {info && (
            <div className="flex items-center gap-2">
              <img
                src={info.qrCodeDataUrl}
                alt="QR Code"
                className="h-9 w-9 rounded bg-white p-0.5"
              />
              <span className="hidden text-xs text-slate-400 sm:inline">{info.mobileUrl}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => void document.documentElement.requestFullscreen?.().catch(() => {})}
            aria-label="Tela cheia na TV"
            className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
          >
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </footer>
    </div>
  );
}
