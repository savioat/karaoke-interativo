import React from 'react';
import type { LivePitchFeedback } from '../../../shared/types';

interface PitchVisualizerProps {
  pitch: LivePitchFeedback;
  compact?: boolean;
}

/**
 * Barra visual de afinacao em tempo real (nota musical + indicador de cents + precisao).
 */
export function PitchVisualizer({ pitch, compact = false }: PitchVisualizerProps) {
  const clampedCents = Math.max(-50, Math.min(50, pitch.centsOff));
  const markerPct = 50 + clampedCents; // 0% (-50c) .. 50% (0c) .. 100% (+50c)

  const qualityColor = !pitch.isVoiced
    ? 'bg-slate-600'
    : pitch.inTuneScore >= 85
      ? 'bg-emerald-400 shadow-emerald-400/50'
      : pitch.inTuneScore >= 60
        ? 'bg-amber-400 shadow-amber-400/50'
        : 'bg-rose-400 shadow-rose-400/50';

  const statusText = !pitch.isVoiced
    ? 'Aguardando voz...'
    : pitch.inTuneScore >= 85
      ? 'No tom!'
      : clampedCents < 0
        ? 'Um pouco grave'
        : 'Um pouco agudo';

  return (
    <div
      className={`rounded-xl border border-slate-700/80 bg-slate-950/85 backdrop-blur ${
        compact ? 'px-3 py-1.5' : 'px-4 py-2.5'
      }`}
    >
      <div className="mb-1 flex items-center justify-between gap-3 text-[11px]">
        <span className="font-mono font-bold text-cyan-300">
          {pitch.isVoiced && pitch.noteName ? `🎵 ${pitch.noteName}` : '🎵 --'}
        </span>
        <span className="font-medium text-slate-300">{statusText}</span>
        <span className="font-mono text-slate-400">
          {pitch.isVoiced ? `${pitch.inTuneScore}%` : '--'}
        </span>
      </div>

      {/* Escala -50c .. 0 .. +50c com zona verde central */}
      <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className="absolute top-0 bottom-0 left-[38%] right-[38%] bg-emerald-500/25"
          aria-hidden="true"
        />
        <div
          className="absolute top-0 bottom-0 left-1/2 w-0.5 -translate-x-1/2 bg-white/40"
          aria-hidden="true"
        />
        <div
          className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-md transition-all duration-75 ${qualityColor}`}
          style={{ left: `${pitch.isVoiced ? markerPct : 50}%` }}
        />
      </div>
    </div>
  );
}
