import React from 'react';
import type { StageReactionEvent } from '../../../shared/types';

interface ReactionOverlayProps {
  reactions: StageReactionEvent[];
}

export function ReactionOverlay({ reactions }: ReactionOverlayProps) {
  if (reactions.length === 0) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {reactions.map((r, idx) => {
        const leftPct = 10 + ((idx * 17 + (r.createdAt % 70)) % 78);
        return (
          <div
            key={r.id}
            className="absolute bottom-6 flex animate-bounce items-center gap-1.5 rounded-full border border-white/20 bg-slate-950/75 px-3 py-1.5 text-sm shadow-xl backdrop-blur"
            style={{ left: `${leftPct}%` }}
          >
            <span className="text-xl">{r.emoji}</span>
            <span className="text-xs font-semibold text-white">{r.byUserName}</span>
          </div>
        );
      })}
    </div>
  );
}
