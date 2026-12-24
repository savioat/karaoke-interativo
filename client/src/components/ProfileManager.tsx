import React, { useId, useState } from 'react';
import { Award, Phone, Plus, Shield, ShieldCheck, Trash2, UserCheck } from 'lucide-react';
import type { UserProfile } from '../../../shared/types';
import { formatWhatsAppDisplay } from '../../../shared/normalization';
import { api } from '../services/api';
import { ModalDialog } from './ModalDialog';

const EMOJIS = ['🎤', '🎸', '🌟', '🔥', '🎧', '👑', '🎶', '⚡', '🦋', '🚀'];
const COLORS = ['#ec4899', '#8b5cf6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#14b8a6'];

interface ProfileManagerProps {
  users: UserProfile[];
  selectedUserId: string | null;
  onSelectUser: (userId: string) => void;
  onOpenStats: (userId: string) => void;
  onUsersChanged: () => Promise<void>;
}

export function ProfileManager({
  users,
  selectedUserId,
  onSelectUser,
  onOpenStats,
  onUsersChanged,
}: ProfileManagerProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [avatarEmoji, setAvatarEmoji] = useState('🎤');
  const [avatarColor, setAvatarColor] = useState(COLORS[0]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const nameId = useId();
  const waId = useId();
  const waHintId = useId();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const created = await api.createUser({
        name,
        whatsapp,
        whatsappOptIn,
        isAdmin,
        avatarEmoji,
        avatarColor,
      });
      await onUsersChanged();
      onSelectUser(created.id);
      setName('');
      setWhatsapp('');
      setIsAdmin(false);
      setModalOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (user: UserProfile, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm(`Remover o perfil "${user.name}"?`)) return;
    await api.deleteUser(user.id);
    await onUsersChanged();
  };

  const handleToggleAdmin = async (user: UserProfile, e: React.MouseEvent) => {
    e.stopPropagation();
    await api.updateUser(user.id, { isAdmin: !user.isAdmin });
    await onUsersChanged();
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 backdrop-blur">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            Perfis de Cantores
          </h2>
          <p className="text-xs text-slate-400">Selecione quem vai cantar ou crie um novo perfil</p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-fuchsia-500"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Novo Perfil
        </button>
      </div>

      {users.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-700 p-4 text-center text-sm text-slate-400">
          Nenhum perfil cadastrado ainda. Clique em <strong>Novo Perfil</strong> para começar.
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {users.map((u) => {
            const active = u.id === selectedUserId;
            return (
              <div
                key={u.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectUser(u.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectUser(u.id);
                  }
                }}
                className={`group flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 transition ${
                  active
                    ? 'border-fuchsia-500 bg-fuchsia-500/15 text-white shadow-sm shadow-fuchsia-500/20'
                    : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:bg-slate-800/70'
                }`}
              >
                <span
                  className="flex h-8 w-8 items-center justify-center rounded-full text-base"
                  style={{ backgroundColor: `${u.avatarColor}33`, border: `1px solid ${u.avatarColor}` }}
                  aria-hidden="true"
                >
                  {u.avatarEmoji}
                </span>
                <div className="min-w-0 text-left">
                  <div className="flex items-center gap-1.5 text-sm font-medium leading-tight">
                    <span className="truncate">{u.name}</span>
                    {u.isAdmin && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                        Admin
                      </span>
                    )}
                    {active && <UserCheck className="h-3.5 w-3.5 text-fuchsia-400" aria-hidden="true" />}
                  </div>
                  <div className="flex items-center gap-1 text-[11px] text-slate-400">
                    <Phone className="h-3 w-3" aria-hidden="true" />
                    <span>{formatWhatsAppDisplay(u.whatsapp)}</span>
                    {u.stats && u.stats.songsSung > 0 && (
                      <span className="ml-1 text-cyan-400">• Média {u.stats.avgScore}</span>
                    )}
                  </div>
                </div>
                <div className="ml-1 flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenStats(u.id);
                    }}
                    title="Ver medalhas, estatísticas, favoritos e gravações"
                    aria-label={`Estatísticas e medalhas de ${u.name}`}
                    className="rounded-lg p-1 text-cyan-400 transition hover:bg-cyan-500/20"
                  >
                    <Award className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => void handleToggleAdmin(u, e)}
                    title={u.isAdmin ? 'Remover permissão de Admin' : 'Tornar Admin (controla músicas no celular)'}
                    aria-label={u.isAdmin ? `Remover admin de ${u.name}` : `Tornar ${u.name} admin`}
                    className={`rounded-lg p-1 transition ${
                      u.isAdmin
                        ? 'text-amber-400 hover:bg-amber-500/20'
                        : 'text-slate-500 opacity-0 hover:bg-slate-700 hover:text-amber-300 group-hover:opacity-100 focus:opacity-100'
                    }`}
                  >
                    {u.isAdmin ? (
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => void handleDelete(u, e)}
                    aria-label={`Remover perfil ${u.name}`}
                    className="rounded-lg p-1 text-slate-500 opacity-0 transition hover:bg-red-500/20 hover:text-red-300 group-hover:opacity-100 focus:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ModalDialog open={modalOpen} title="Cadastrar Perfil de Cantor" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-sm text-red-200">
              {error}
            </div>
          )}

          <div>
            <label htmlFor={nameId} className="mb-1 block text-sm font-medium text-slate-200">
              Nome ou apelido
            </label>
            <input
              id={nameId}
              type="text"
              required
              autoFocus
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Ana Silva"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-fuchsia-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor={waId} className="mb-1 block text-sm font-medium text-slate-200">
              WhatsApp (DDD + número)
            </label>
            <p id={waHintId} className="mb-1.5 text-xs text-slate-400">
              Usado para futuro envio de gravações de áudio e prints das suas notas.
            </p>
            <input
              id={waId}
              type="tel"
              required
              autoComplete="tel"
              aria-describedby={waHintId}
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              placeholder="Ex.: (11) 99999-8888"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-fuchsia-500 focus:outline-none"
            />
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={whatsappOptIn}
              onChange={(e) => setWhatsappOptIn(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-slate-950 accent-fuchsia-500"
            />
            <span>Autorizo receber futuros prints de notas e trechos de áudio pelo WhatsApp</span>
          </label>

          <label className="flex items-start gap-2.5 text-xs text-amber-200">
            <input
              type="checkbox"
              checked={isAdmin}
              onChange={(e) => setIsAdmin(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-slate-950 accent-amber-500"
            />
            <span>
              <strong>Usuário Admin:</strong> pode iniciar, pausar, finalizar e pular músicas pelo smartphone
            </span>
          </label>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-300">Ícone do perfil</span>
            <div className="flex flex-wrap gap-1.5">
              {EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setAvatarEmoji(em)}
                  className={`flex h-9 w-9 items-center justify-center rounded-xl border text-lg transition ${
                    avatarEmoji === em
                      ? 'border-fuchsia-400 bg-fuchsia-500/25'
                      : 'border-slate-800 bg-slate-950 hover:border-slate-700'
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-300">Cor do avatar</span>
            <div className="flex flex-wrap gap-2">
              {COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  aria-label={`Selecionar cor ${col}`}
                  onClick={() => setAvatarColor(col)}
                  className={`h-7 w-7 rounded-full border-2 transition ${
                    avatarColor === col ? 'scale-110 border-white' : 'border-transparent opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: col }}
                />
              ))}
            </div>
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
              disabled={saving}
              className="rounded-xl bg-fuchsia-600 px-4 py-2 text-sm font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
            >
              {saving ? 'Salvando...' : 'Salvar Perfil'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
