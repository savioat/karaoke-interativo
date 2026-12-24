import React, { useState } from 'react';
import { Dices, PlusCircle, Sparkles } from 'lucide-react';
import type { CatalogSong, UserProfile } from '../../../shared/types';
import { ModalDialog } from './ModalDialog';

const CHALLENGE_MODIFIERS = [
  { label: 'Desafio Livre (Tom e tempo normais)', pitch: 0, tempo: 1.0 },
  { label: 'Agudo Surpresa (+2 semitons!)', pitch: 2, tempo: 1.0 },
  { label: 'Voz Grave (-2 semitons!)', pitch: -2, tempo: 1.0 },
  { label: 'Modo Turbo (110% velocidade!)', pitch: 0, tempo: 1.1 },
  { label: 'Balada Lenta (90% velocidade)', pitch: 0, tempo: 0.9 },
  { label: 'Desafio Extremo (+3 semitons + 105%)', pitch: 3, tempo: 1.05 },
];

interface RouletteModalProps {
  open: boolean;
  catalogSongs: CatalogSong[];
  selectedUser: UserProfile | null;
  onClose: () => void;
  onAcceptChallenge: (payload: {
    song: CatalogSong;
    pitchSemitones: number;
    tempoRate: number;
    challengeLabel: string;
  }) => void;
}

export function RouletteModal({
  open,
  catalogSongs,
  selectedUser,
  onClose,
  onAcceptChallenge,
}: RouletteModalProps) {
  const [spinning, setSpinning] = useState(false);
  const [withModifier, setWithModifier] = useState(true);
  const [pickedSong, setPickedSong] = useState<CatalogSong | null>(null);
  const [pickedChallenge, setPickedChallenge] = useState(CHALLENGE_MODIFIERS[0]);

  const handleSpin = () => {
    if (catalogSongs.length === 0) return;
    setSpinning(true);
    let ticks = 0;
    const interval = window.setInterval(() => {
      const randSong = catalogSongs[Math.floor(Math.random() * catalogSongs.length)];
      const randMod = withModifier
        ? CHALLENGE_MODIFIERS[Math.floor(Math.random() * CHALLENGE_MODIFIERS.length)]
        : CHALLENGE_MODIFIERS[0];
      setPickedSong(randSong);
      setPickedChallenge(randMod);
      ticks++;
      if (ticks >= 14) {
        window.clearInterval(interval);
        setSpinning(false);
      }
    }, 85);
  };

  return (
    <ModalDialog open={open} title="🎲 Roleta / Modo Desafio" onClose={onClose}>
      <div className="space-y-4 text-center">
        <p className="text-xs text-slate-400">
          Sorteia uma música do catálogo para brincadeiras ou rodadas de desempate no campeonato.
        </p>

        <label className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={withModifier}
            onChange={(e) => setWithModifier(e.target.checked)}
            className="accent-fuchsia-500"
          />
          <span>Incluir modificador surpresa (tom/velocidade)</span>
        </label>

        {catalogSongs.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-700 p-4 text-xs text-slate-400">
            Toque ou catalogue pelo menos uma música antes de girar a roleta.
          </p>
        ) : (
          <div className="rounded-2xl border border-fuchsia-500/40 bg-gradient-to-br from-slate-950 to-fuchsia-950/30 p-5">
            {pickedSong ? (
              <div className="space-y-2">
                <img
                  src={pickedSong.thumbnailUrl}
                  alt=""
                  className="mx-auto h-28 w-48 rounded-xl object-cover shadow-lg"
                />
                <p className="text-base font-bold text-white">{pickedSong.title}</p>
                <p className="text-xs text-slate-300">{pickedSong.artist}</p>
                <p className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-200">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {pickedChallenge.label}
                </p>
              </div>
            ) : (
              <div className="py-6 text-slate-400">
                <Dices className="mx-auto mb-2 h-10 w-10 text-fuchsia-400" aria-hidden="true" />
                <p className="text-sm">Clique em Girar Roleta para sortear!</p>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            disabled={spinning || catalogSongs.length === 0}
            onClick={handleSpin}
            className="inline-flex items-center gap-2 rounded-xl bg-fuchsia-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-40"
          >
            <Dices className="h-4 w-4" aria-hidden="true" />
            {spinning ? 'Sorteando...' : 'Girar Roleta'}
          </button>

          {pickedSong && !spinning && (
            <button
              type="button"
              disabled={!selectedUser}
              onClick={() => {
                onAcceptChallenge({
                  song: pickedSong,
                  pitchSemitones: pickedChallenge.pitch,
                  tempoRate: pickedChallenge.tempo,
                  challengeLabel: pickedChallenge.label,
                });
                onClose();
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              <PlusCircle className="h-4 w-4" aria-hidden="true" />
              Aceitar Desafio ({selectedUser?.name ?? 'Selecione perfil'})
            </button>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
