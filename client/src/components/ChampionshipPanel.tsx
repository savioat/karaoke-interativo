import React, { useId, useState } from 'react';
import { Award, CheckCircle, Play, Plus, Trophy } from 'lucide-react';
import type { Championship, ChampionshipFormat, QueueItem, UserProfile } from '../../../shared/types';
import { api } from '../services/api';
import { ModalDialog } from './ModalDialog';

interface ChampionshipPanelProps {
  users: UserProfile[];
  championship: Championship | null;
  currentItem: QueueItem | null;
  onChanged: () => Promise<void>;
  onSelectMatchForSong: (info: {
    championshipId: string;
    matchId: string;
    userId: string;
    label: string;
    applyToCurrentStage?: boolean;
  }) => void;
}

export function ChampionshipPanel({
  users,
  championship,
  currentItem,
  onChanged,
  onSelectMatchForSong,
}: ChampionshipPanelProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('Copa Karaokê da Noite');
  const [format, setFormat] = useState<ChampionshipFormat>('round_robin');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const nameId = useId();
  const usersById = new Map(users.map((u) => [u.id, u]));

  const toggleParticipant = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      await api.createChampionship({ name, format, participantIds: selectedIds });
      await onChanged();
      setModalOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleFinish = async () => {
    if (!championship) return;
    if (!window.confirm(`Encerrar o campeonato "${championship.name}"?`)) return;
    await api.finishChampionship(championship.id);
    await onChanged();
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 backdrop-blur">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
            Mini Campeonato
          </h2>
        </div>

        <div className="flex gap-2">
          {championship && championship.status === 'active' && (
            <button
              type="button"
              onClick={handleFinish}
              className="rounded-xl border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Encerrar
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setSelectedIds(users.map((u) => u.id));
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Novo Torneio
          </button>
        </div>
      </div>

      {!championship ? (
        <p className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
          Nenhum mini campeonato ativo. Crie um torneio de <strong>Pontos Corridos</strong> ou{' '}
          <strong>Mata-Mata</strong> entre os perfis cadastrados.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-xl bg-amber-500/10 px-3 py-2 text-xs">
            <span className="font-semibold text-amber-200">{championship.name}</span>
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] text-amber-300">
              {championship.format === 'round_robin' ? 'Pontos Corridos' : 'Mata-Mata'} •{' '}
              {championship.status === 'active' ? 'Em andamento' : 'Finalizado'}
            </span>
          </div>

          {championship.status === 'active' && (
            <p className="rounded-xl border border-amber-500/25 bg-slate-950/70 px-3 py-2 text-[11px] text-slate-300">
              💡 <strong>Pontuação automática ativa:</strong> basta atribuir quem está cantando no palco ou na fila; ao finalizar a música, a nota entra automaticamente no próximo confronto do participante.
            </p>
          )}

          {/* Classificacao */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                <tr>
                  <th className="py-1.5">#</th>
                  <th className="py-1.5">Cantor</th>
                  <th className="py-1.5 text-center">Pts</th>
                  <th className="py-1.5 text-center">V/E/D</th>
                  <th className="py-1.5 text-right">Média</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {championship.standings.map((st, idx) => (
                  <tr key={st.userId}>
                    <td className="py-1.5 font-mono text-slate-400">{idx + 1}º</td>
                    <td className="py-1.5 font-medium text-white">
                      {st.avatarEmoji} {st.userName}
                    </td>
                    <td className="py-1.5 text-center font-bold text-amber-300">{st.points}</td>
                    <td className="py-1.5 text-center text-slate-400">
                      {st.wins}/{st.draws}/{st.losses}
                    </td>
                    <td className="py-1.5 text-right font-mono text-cyan-300">{st.avgScore}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Confrontos pendentes */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Confrontos
            </p>
            <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
              {championship.matches.map((m) => {
                const pA = usersById.get(m.playerAId);
                const pB = m.playerBId ? usersById.get(m.playerBId) : null;
                return (
                  <div
                    key={m.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-slate-500">Rodada {m.roundNumber}</span>
                      {m.status === 'completed' && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                          <CheckCircle className="h-3 w-3" aria-hidden="true" />
                          Concluído
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-white">
                          {pA?.avatarEmoji} {pA?.name ?? 'Jogador A'}
                        </span>
                        <span className="font-mono text-cyan-300">
                          {m.playerAScore !== null ? m.playerAScore : '-'}
                        </span>
                        <span className="text-slate-500">vs</span>
                        <span className="font-mono text-fuchsia-300">
                          {m.playerBScore !== null ? m.playerBScore : '-'}
                        </span>
                        <span className="font-medium text-white">
                          {pB ? `${pB.avatarEmoji} ${pB.name}` : 'BYE'}
                        </span>
                      </div>

                      {m.status !== 'completed' && (
                        <div className="flex flex-wrap gap-1">
                          {m.playerAScore === null && pA && (
                            <button
                              type="button"
                              onClick={() =>
                                onSelectMatchForSong({
                                  championshipId: championship.id,
                                  matchId: m.id,
                                  userId: pA.id,
                                  label: `${championship.name} — ${pA.name} vs ${pB?.name ?? ''}`,
                                  applyToCurrentStage: Boolean(currentItem),
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-cyan-600/30 px-2 py-1 text-[11px] text-cyan-200 hover:bg-cyan-600/50"
                            >
                              <Play className="h-3 w-3" aria-hidden="true" />
                              {currentItem ? `Atribuir no palco: ${pA.name}` : `Cantar ${pA.name}`}
                            </button>
                          )}
                          {m.playerBScore === null && pB && (
                            <button
                              type="button"
                              onClick={() =>
                                onSelectMatchForSong({
                                  championshipId: championship.id,
                                  matchId: m.id,
                                  userId: pB.id,
                                  label: `${championship.name} — ${pB.name} vs ${pA?.name ?? ''}`,
                                  applyToCurrentStage: Boolean(currentItem),
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-600/30 px-2 py-1 text-[11px] text-fuchsia-200 hover:bg-fuchsia-600/50"
                            >
                              <Play className="h-3 w-3" aria-hidden="true" />
                              {currentItem ? `Atribuir no palco: ${pB.name}` : `Cantar ${pB.name}`}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <ModalDialog open={modalOpen} title="Criar Mini Campeonato" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          {error && (
            <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          )}

          <div>
            <label htmlFor={nameId} className="mb-1 block text-sm font-medium text-slate-200">
              Nome do campeonato
            </label>
            <input
              id={nameId}
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-sm font-medium text-slate-200">Formato</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFormat('round_robin')}
                className={`rounded-xl border p-3 text-left text-xs transition ${
                  format === 'round_robin'
                    ? 'border-amber-500 bg-amber-500/15 text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                <Award className="mb-1 h-4 w-4 text-amber-400" aria-hidden="true" />
                <div className="font-semibold">Pontos Corridos</div>
                <div className="text-[11px] text-slate-400">Todos enfrentam todos</div>
              </button>
              <button
                type="button"
                onClick={() => setFormat('knockout')}
                className={`rounded-xl border p-3 text-left text-xs transition ${
                  format === 'knockout'
                    ? 'border-amber-500 bg-amber-500/15 text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                <Trophy className="mb-1 h-4 w-4 text-amber-400" aria-hidden="true" />
                <div className="font-semibold">Mata-Mata</div>
                <div className="text-[11px] text-slate-400">Quem tira nota maior avança</div>
              </button>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-sm font-medium text-slate-200">
              Participantes ({selectedIds.length} selecionados)
            </span>
            {users.length < 2 ? (
              <p className="text-xs text-amber-300">
                Cadastre pelo menos 2 perfis de usuários antes de criar um torneio.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {users.map((u) => {
                  const picked = selectedIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggleParticipant(u.id)}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                        picked
                          ? 'border-amber-500 bg-amber-500/20 text-white'
                          : 'border-slate-800 bg-slate-950 text-slate-400'
                      }`}
                    >
                      {u.avatarEmoji} {u.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-xl border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating || selectedIds.length < 2}
              className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {creating ? 'Criando...' : 'Iniciar Campeonato'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
