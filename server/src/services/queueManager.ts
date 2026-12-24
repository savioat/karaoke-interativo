import crypto from 'node:crypto';
import type { QueueItem, UserProfile } from '../../../shared/types.js';

export type QueueMoveAction = 'up' | 'down' | 'top';

/**
 * Gerencia a fila de musicas com Rotacao Justa (Fair Rotation) por padrao,
 * permitindo tambem que Admins reordenem manualmente a fila e atribuam/troquem
 * quem vai cantar tanto na musica atual quanto em qualquer item da fila.
 */
export class QueueManager {
  private currentItem: QueueItem | null = null;
  private queue: QueueItem[] = [];
  private isPlaying = false;
  private manualOrderActive = false;

  public getCurrentItem(): QueueItem | null {
    return this.currentItem;
  }

  public getQueue(): QueueItem[] {
    return [...this.queue];
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public setPlaying(playing: boolean): void {
    this.isPlaying = playing;
  }

  public addToQueue(input: {
    videoId: string;
    url: string;
    title: string;
    artist: string;
    thumbnailUrl: string;
    durationSec: number;
    user: UserProfile;
    pitchSemitones?: number;
    championshipId?: string | null;
    championshipMatchId?: string | null;
  }): { item: QueueItem; startedImmediately: boolean } {
    const item: QueueItem = {
      id: crypto.randomUUID(),
      videoId: input.videoId,
      url: input.url,
      title: input.title,
      artist: input.artist,
      thumbnailUrl: input.thumbnailUrl,
      durationSec: input.durationSec,
      userId: input.user.id,
      userName: input.user.name,
      userAvatarEmoji: input.user.avatarEmoji,
      userAvatarColor: input.user.avatarColor,
      pitchSemitones: Math.max(-6, Math.min(6, Math.round(input.pitchSemitones ?? 0))),
      status: 'queued',
      championshipId: input.championshipId ?? null,
      championshipMatchId: input.championshipMatchId ?? null,
      addedAt: new Date().toISOString(),
    };

    if (!this.currentItem) {
      this.currentItem = { ...item, status: 'preparing' };
      return { item: this.currentItem, startedImmediately: true };
    }

    this.queue.push(item);
    if (!this.manualOrderActive) {
      this.applyFairRotation();
    }
    return { item, startedImmediately: false };
  }

  /**
   * Ordena a fila pendente por rotacao justa:
   * calcula em qual "rodada" (0, 1, 2...) cada musica do mesmo usuario entra,
   * considerando tambem se o usuario ja esta cantando agora.
   */
  public applyFairRotation(): void {
    const userCounts = new Map<string, number>();

    if (this.currentItem) {
      userCounts.set(this.currentItem.userId, 1);
    }

    const withRound = this.queue.map((item, originalIndex) => {
      const round = userCounts.get(item.userId) ?? 0;
      userCounts.set(item.userId, round + 1);
      return { item, round, originalIndex };
    });

    withRound.sort((a, b) => {
      if (a.round !== b.round) return a.round - b.round;
      return a.originalIndex - b.originalIndex;
    });

    this.queue = withRound.map((entry) => entry.item);
  }

  /**
   * Reordena manualmente um item na fila (uso por Admins).
   * Preserva a ordem manual ate que a fila esvazie.
   */
  public moveItem(itemId: string, action: QueueMoveAction): boolean {
    const idx = this.queue.findIndex((i) => i.id === itemId);
    if (idx === -1) return false;

    if (action === 'up' && idx > 0) {
      [this.queue[idx - 1], this.queue[idx]] = [this.queue[idx], this.queue[idx - 1]];
      this.manualOrderActive = true;
      return true;
    }

    if (action === 'down' && idx < this.queue.length - 1) {
      [this.queue[idx + 1], this.queue[idx]] = [this.queue[idx], this.queue[idx + 1]];
      this.manualOrderActive = true;
      return true;
    }

    if (action === 'top' && idx > 0) {
      const [item] = this.queue.splice(idx, 1);
      this.queue.unshift(item);
      this.manualOrderActive = true;
      return true;
    }

    return true;
  }

  /**
   * Atribui ou altera quem vai cantar uma musica (tanto no palco quanto na fila).
   */
  public assignSinger(
    itemId: string,
    user: UserProfile,
    championship?: { championshipId?: string | null; championshipMatchId?: string | null },
  ): QueueItem | null {
    const applyFields = (target: QueueItem): QueueItem => ({
      ...target,
      userId: user.id,
      userName: user.name,
      userAvatarEmoji: user.avatarEmoji,
      userAvatarColor: user.avatarColor,
      championshipId:
        championship?.championshipId !== undefined
          ? championship.championshipId
          : target.championshipId,
      championshipMatchId:
        championship?.championshipMatchId !== undefined
          ? championship.championshipMatchId
          : target.championshipMatchId,
    });

    if (this.currentItem && this.currentItem.id === itemId) {
      this.currentItem = applyFields(this.currentItem);
      return this.currentItem;
    }

    const idx = this.queue.findIndex((i) => i.id === itemId);
    if (idx === -1) return null;
    this.queue[idx] = applyFields(this.queue[idx]);
    return this.queue[idx];
  }

  public removeFromQueue(itemId: string): boolean {
    const idx = this.queue.findIndex((i) => i.id === itemId);
    if (idx === -1) return false;
    this.queue.splice(idx, 1);
    if (this.queue.length === 0) {
      this.manualOrderActive = false;
    } else if (!this.manualOrderActive) {
      this.applyFairRotation();
    }
    return true;
  }

  public updatePitch(itemId: string, pitchSemitones: number): QueueItem | null {
    const clamped = Math.max(-6, Math.min(6, Math.round(pitchSemitones)));
    if (this.currentItem && this.currentItem.id === itemId) {
      this.currentItem = { ...this.currentItem, pitchSemitones: clamped };
      return this.currentItem;
    }
    const found = this.queue.find((i) => i.id === itemId);
    if (!found) return null;
    found.pitchSemitones = clamped;
    return found;
  }

  public setCurrentStatus(status: QueueItem['status']): void {
    if (this.currentItem) {
      this.currentItem = { ...this.currentItem, status };
    }
  }

  public advanceToNext(): QueueItem | null {
    this.isPlaying = false;
    const next = this.queue.shift() ?? null;
    if (next) {
      this.currentItem = { ...next, status: 'preparing' };
      if (!this.manualOrderActive) {
        this.applyFairRotation();
      }
    } else {
      this.currentItem = null;
      this.manualOrderActive = false;
    }
    return this.currentItem;
  }

  public getNextUpUserId(): string | null {
    return this.queue[0]?.userId ?? null;
  }

  public getUserPosition(userId: string): number {
    if (this.currentItem?.userId === userId) return 0;
    const idx = this.queue.findIndex((item) => item.userId === userId);
    return idx === -1 ? -1 : idx + 1;
  }
}
