import React, { useEffect, useState } from 'react';
import {
  Award,
  Heart,
  MessageCircle,
  Mic,
  PlusCircle,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type { UserDetailedStats } from '../../../shared/types';
import { api } from '../services/api';
import { ModalDialog } from './ModalDialog';

interface ProfileStatsModalProps {
  userId: string | null;
  onClose: () => void;
  onPlayFavorite: (fav: {
    videoId: string;
    title: string;
    artist: string;
    thumbnailUrl: string;
    preferredPitch: number;
    preferredTempo: number;
  }) => void;
}

export function ProfileStatsModal({ userId, onClose, onPlayFavorite }: ProfileStatsModalProps) {
  const [stats, setStats] = useState<UserDetailedStats | null>(null);
  const [loading, setLoading] = useState(false);

  const loadStats = async (id: string) => {
    setLoading(true);
    try {
      const data = await api.getUserStats(id);
      setStats(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (userId) {
      void loadStats(userId);
    } else {
      setStats(null);
    }
  }, [userId]);

  const handleRemoveFavorite = async (videoId: string) => {
    if (!userId) return;
    await api.removeFavorite(userId, videoId);
    await loadStats(userId);
  };

  const handleDeleteRecording = async (recordingId: string) => {
    if (!userId) return;
    await api.deleteRecording(recordingId);
    await loadStats(userId);
  };

  const buildWhatsAppShareUrl = (songTitle: string, scoreTotal: number) => {
    if (!stats) return '#';
    const digits = stats.user.whatsapp.replace(/\D/g, '');
    const text = encodeURIComponent(
      `🎤 Karaokê Interativo!\n${stats.user.name} cantou "${songTitle}" e tirou nota ${scoreTotal.toFixed(1)}! 🌟`,
    );
    return `https://wa.me/${digits}?text=${text}`;
  };

  return (
    <ModalDialog
      open={Boolean(userId)}
      title={stats ? `Perfil: ${stats.user.avatarEmoji} ${stats.user.name}` : 'Estatísticas do Perfil'}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
    >
      {loading || !stats ? (
        <p className="py-8 text-center text-sm text-slate-400">Carregando estatísticas e medalhas...</p>
      ) : (
        <div className="space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
              <p className="text-[11px] text-slate-400">Músicas</p>
              <p className="font-mono text-xl font-bold text-white">{stats.totalSongs}</p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
              <p className="text-[11px] text-slate-400">Média</p>
              <p className="font-mono text-xl font-bold text-cyan-300">{stats.avgScore}</p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
              <p className="text-[11px] text-slate-400">Melhor Nota</p>
              <p className="font-mono text-xl font-bold text-fuchsia-300">{stats.bestScore}</p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
              <p className="text-[11px] text-slate-400">Melhor Afinação</p>
              <p className="font-mono text-xl font-bold text-emerald-300">{stats.bestPitchAccuracy}</p>
            </div>
          </div>

          {/* Grafico SVG de evolucao das notas */}
          {stats.scoreHistory.length >= 2 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <TrendingUp className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                Evolução das Últimas Notas
              </div>
              <svg viewBox="0 0 320 90" className="h-24 w-full" role="img" aria-label="Gráfico de evolução de notas">
                <line x1="0" y1="80" x2="320" y2="80" stroke="#334155" strokeWidth="1" />
                <line x1="0" y1="45" x2="320" y2="45" stroke="#1e293b" strokeDasharray="3 3" strokeWidth="1" />
                <polyline
                  fill="none"
                  stroke="#e879f9"
                  strokeWidth="2.5"
                  points={stats.scoreHistory
                    .map((pt, i) => {
                      const x = (i / Math.max(1, stats.scoreHistory.length - 1)) * 300 + 10;
                      const y = 80 - (Math.max(0, Math.min(100, pt.score)) / 100) * 70;
                      return `${x},${y}`;
                    })
                    .join(' ')}
                />
                {stats.scoreHistory.map((pt, i) => {
                  const x = (i / Math.max(1, stats.scoreHistory.length - 1)) * 300 + 10;
                  const y = 80 - (Math.max(0, Math.min(100, pt.score)) / 100) * 70;
                  return (
                    <g key={`${pt.performedAt}-${i}`}>
                      <circle cx={x} cy={y} r="3.5" fill="#22d3ee" />
                      <title>{`${pt.songTitle}: ${pt.score}`}</title>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}

          {/* Medalhas / Conquistas */}
          <div>
            <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
              <Award className="h-4 w-4" aria-hidden="true" />
              Medalhas ({stats.badges.filter((b) => b.unlocked).length}/{stats.badges.length})
            </h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {stats.badges.map((b) => (
                <div
                  key={b.id}
                  title={b.description}
                  className={`rounded-xl border p-2.5 text-center text-xs ${
                    b.unlocked
                      ? 'border-amber-500/50 bg-amber-500/10 text-white'
                      : 'border-slate-800 bg-slate-950/60 text-slate-500 opacity-55 grayscale'
                  }`}
                >
                  <div className="text-xl">{b.emoji}</div>
                  <p className="mt-1 font-semibold leading-tight">{b.title}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Favoritos com tom salvo */}
          <div>
            <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-rose-300">
              <Heart className="h-4 w-4" aria-hidden="true" />
              Favoritos e Tom Salvo ({stats.favorites.length})
            </h2>
            {stats.favorites.length === 0 ? (
              <p className="text-xs text-slate-400">
                Clique no ícone de coração no palco ou na busca para salvar suas músicas e seu tom preferido.
              </p>
            ) : (
              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                {stats.favorites.map((fav) => (
                  <div
                    key={fav.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-white">{fav.title}</p>
                      <p className="truncate text-[11px] text-slate-400">
                        {fav.artist} • Tom {fav.preferredPitch > 0 ? `+${fav.preferredPitch}` : fav.preferredPitch} st •{' '}
                        {Math.round(fav.preferredTempo * 100)}%
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onPlayFavorite(fav);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-fuchsia-500"
                      >
                        <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Cantar
                      </button>
                      <button
                        type="button"
                        aria-label={`Remover favorito ${fav.title}`}
                        onClick={() => void handleRemoveFavorite(fav.videoId)}
                        className="rounded-lg p-1 text-slate-500 hover:bg-red-500/20 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Gravacoes salvas */}
          <div>
            <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300">
              <Mic className="h-4 w-4" aria-hidden="true" />
              Gravações Salvas ({stats.recordings.length})
            </h2>
            {stats.recordings.length === 0 ? (
              <p className="text-xs text-slate-400">
                Ative o botão <strong>Gravar</strong> na barra do palco para salvar suas apresentações aqui.
              </p>
            ) : (
              <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                {stats.recordings.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-xs"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-white">{rec.songTitle}</p>
                        <p className="text-[11px] text-slate-400">
                          Nota {rec.scoreTotal.toFixed(1)} • {Math.round(rec.durationSec)}s
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <a
                          href={buildWhatsAppShareUrl(rec.songTitle, rec.scoreTotal)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/25 px-2 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-600/40"
                        >
                          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          WhatsApp
                        </a>
                        <button
                          type="button"
                          aria-label={`Excluir gravação ${rec.songTitle}`}
                          onClick={() => void handleDeleteRecording(rec.id)}
                          className="rounded-lg p-1 text-slate-500 hover:bg-red-500/20 hover:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <audio controls src={rec.audioUrl} className="h-8 w-full" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </ModalDialog>
  );
}
