import React, { useEffect, useId, useState } from 'react';
import { CheckCircle2, History, PlusCircle, Search, Sparkles, AlertTriangle } from 'lucide-react';
import type {
  CatalogSong,
  SongRecommendation,
  UserProfile,
  YouTubeSearchResult,
} from '../../../shared/types';
import { api } from '../services/api';

interface SongSearchPanelProps {
  selectedUser: UserProfile | null;
  activeChampionshipMatch?: { championshipId: string; matchId: string; label: string } | null;
  onClearChampionshipMatch?: () => void;
  onSongAdded: (message: string) => void;
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function SongSearchPanel({
  selectedUser,
  activeChampionshipMatch,
  onClearChampionshipMatch,
  onSongAdded,
}: SongSearchPanelProps) {
  const [query, setQuery] = useState('');
  const [karaokeFilter, setKaraokeFilter] = useState(true);
  const [results, setResults] = useState<YouTubeSearchResult[]>([]);
  const [catalogSongs, setCatalogSongs] = useState<CatalogSong[]>([]);
  const [recommendations, setRecommendations] = useState<SongRecommendation[]>([]);
  const [activeTab, setActiveTab] = useState<'search' | 'catalog' | 'recommendations'>('search');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);

  const searchInputId = useId();

  useEffect(() => {
    void api.listCatalog().then(setCatalogSongs).catch(() => {});
  }, []);

  useEffect(() => {
    void api.getRecommendations(selectedUser?.id).then(setRecommendations).catch(() => {});
  }, [selectedUser?.id]);

  const runSearch = async (searchText: string) => {
    const trimmed = searchText.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setActiveTab('search');
    try {
      const data = await api.searchYouTube(trimmed, karaokeFilter);
      setResults(data.results);
      if (data.catalogMatches.length > 0) {
        setCatalogSongs(data.catalogMatches);
      }
    } catch (err) {
      setError((err as Error).message);
      const local = await api.listCatalog(trimmed).catch(() => []);
      setCatalogSongs(local);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  const enqueueSong = async (song: {
    videoId: string;
    url?: string;
    title: string;
    artist: string;
    channel?: string;
    thumbnailUrl?: string;
    durationSec?: number;
  }) => {
    if (!selectedUser) {
      setError('Selecione ou crie um perfil antes de adicionar músicas à fila.');
      return;
    }
    setAddingId(song.videoId);
    setError(null);
    try {
      const resp = await api.addToQueue({
        videoId: song.videoId,
        url: song.url,
        title: song.title,
        artist: song.artist,
        channel: song.channel,
        thumbnailUrl: song.thumbnailUrl,
        durationSec: song.durationSec,
        userId: selectedUser.id,
        championshipId: activeChampionshipMatch?.championshipId ?? null,
        championshipMatchId: activeChampionshipMatch?.matchId ?? null,
      });
      onClearChampionshipMatch?.();
      onSongAdded(
        resp.startedImmediately
          ? `"${song.title}" carregada no palco para ${selectedUser.name}!`
          : `"${song.title}" entrou na fila para ${selectedUser.name} (posição #${resp.position}).`,
      );
      void api.listCatalog().then(setCatalogSongs).catch(() => {});
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAddingId(null);
    }
  };

  return (
    <section className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/75 p-4 backdrop-blur">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Search className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
            Músicas do YouTube & Histórico
          </h2>
        </div>

        <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('search')}
            className={`rounded-lg px-2.5 py-1 font-medium transition ${
              activeTab === 'search' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Pesquisar
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
              activeTab === 'catalog' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            Histórico ({catalogSongs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('recommendations')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
              activeTab === 'recommendations'
                ? 'bg-fuchsia-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Sugestões
          </button>
        </div>
      </div>

      {activeChampionshipMatch && (
        <div className="mb-3 flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
          <span>
            🏆 Próxima música valerá para: <strong>{activeChampionshipMatch.label}</strong>
          </span>
          <button
            type="button"
            onClick={onClearChampionshipMatch}
            className="ml-2 underline hover:text-white"
          >
            Cancelar vínculo
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mb-3 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <label htmlFor={searchInputId} className="sr-only">
            Buscar música no YouTube ou colar link
          </label>
          <input
            id={searchInputId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Digite música, artista ou cole um link do YouTube..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <label className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={karaokeFilter}
            onChange={(e) => setKaraokeFilter(e.target.checked)}
            className="accent-cyan-500"
          />
          <span>+ karaokê</span>
        </label>
        <button
          type="submit"
          disabled={loading}
          className="rounded-xl bg-cyan-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-cyan-500 disabled:opacity-50"
        >
          {loading ? 'Buscando...' : 'Buscar'}
        </button>
      </form>

      {error && (
        <div role="alert" className="mb-3 rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* ABA 1: RESULTADOS YOUTUBE */}
      {activeTab === 'search' && (
        <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
          {results.length === 0 && !loading && (
            <p className="py-6 text-center text-xs text-slate-400">
              Pesquise qualquer música do YouTube acima ou explore o histórico e sugestões.
            </p>
          )}
          {results.map((item) => (
            <div
              key={item.videoId}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 transition hover:border-slate-700"
            >
              <div className="flex items-center gap-3">
                <img
                  src={item.thumbnailUrl}
                  alt=""
                  className="h-14 w-24 shrink-0 rounded-lg object-cover bg-slate-800"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-semibold text-white">{item.title}</p>
                    {item.isCataloged && (
                      <span
                        title="Já catalogada e analisada no repositório"
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-300"
                      >
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Catalogada
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-slate-400">
                    {item.artist} • {item.channel} • {formatDuration(item.durationSec)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={addingId === item.videoId}
                  onClick={() => enqueueSong(item)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-fuchsia-600 px-3 py-2 text-xs font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
                >
                  <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  {addingId === item.videoId ? '...' : 'Fila'}
                </button>
              </div>

              {/* Sugestao automatica quando ja existe outra versao no historico */}
              {item.existingCatalogMatch && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                    Já existe uma versão catalogada desta música ({item.existingCatalogMatch.playCount}x tocada
                    {item.existingCatalogMatch.analysis
                      ? `, tom ${item.existingCatalogMatch.analysis.keyName}`
                      : ''}
                    ).
                  </span>
                  <button
                    type="button"
                    onClick={() => enqueueSong(item.existingCatalogMatch!)}
                    className="rounded-lg bg-amber-500/25 px-2.5 py-1 font-semibold text-amber-100 hover:bg-amber-500/40"
                  >
                    Usar versão do histórico
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ABA 2: HISTORICO / CATALOGO GIT */}
      {activeTab === 'catalog' && (
        <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
          {catalogSongs.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">
              Nenhuma música catalogada ainda. As músicas tocadas ficam salvas em <code>catalog/songs/</code> para reuso imediato.
            </p>
          ) : (
            catalogSongs.map((song) => (
              <div
                key={song.videoId}
                className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-2.5"
              >
                <img
                  src={song.thumbnailUrl}
                  alt=""
                  className="h-12 w-20 shrink-0 rounded-lg object-cover bg-slate-800"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-white">{song.title}</p>
                  <p className="truncate text-xs text-slate-400">
                    {song.artist} • {song.playCount}x tocada
                    {song.analysis ? ` • ${song.analysis.keyName} • ${song.analysis.bpm} BPM` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={addingId === song.videoId}
                  onClick={() => enqueueSong(song)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Repetir
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* ABA 3: SUGESTOES BASEADAS NO HISTORICO */}
      {activeTab === 'recommendations' && (
        <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
          {recommendations.map((rec, idx) => (
            <div
              key={`${rec.query}-${idx}`}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {rec.title} <span className="font-normal text-slate-400">— {rec.artist}</span>
                </p>
                <p className="text-xs text-fuchsia-300/90">{rec.reason}</p>
              </div>
              {rec.fromCatalog && rec.videoId ? (
                <button
                  type="button"
                  onClick={() =>
                    enqueueSong({
                      videoId: rec.videoId!,
                      title: rec.title,
                      artist: rec.artist,
                      thumbnailUrl: rec.thumbnailUrl,
                    })
                  }
                  className="shrink-0 rounded-xl bg-fuchsia-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-fuchsia-500"
                >
                  Adicionar
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setQuery(rec.query);
                    void runSearch(rec.query);
                  }}
                  className="shrink-0 rounded-xl border border-cyan-500/50 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                >
                  Buscar no YouTube
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
