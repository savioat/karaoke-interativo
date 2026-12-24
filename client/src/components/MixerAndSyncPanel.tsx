import React from 'react';
import {
  Activity,
  AudioLines,
  BookOpen,
  Gauge,
  Headphones,
  Mic,
  MicOff,
  Music,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Smartphone,
  Sparkles,
  Volume2,
  Wand2,
} from 'lucide-react';
import type { ConnectedMobileMic, SongAnalysis } from '../../../shared/types';
import type { AudioInputDeviceOption, LiveMeters, MixerSettings } from '../audio/audioEngine';

interface MixerAndSyncPanelProps {
  settings: MixerSettings;
  meters: LiveMeters;
  notebookMicEnabled: boolean;
  audioInputDevices: AudioInputDeviceOption[];
  selectedMicDeviceId: string;
  connectedMics: ConnectedMobileMic[];
  analysis: SongAnalysis | null;
  onChangeSettings: (patch: Partial<MixerSettings>) => void;
  onToggleNotebookMic: () => void;
  onSelectMicDevice: (deviceId: string) => void;
  onRefreshMicDevices: () => void;
  onNudgeVideoSync: (deltaMs: number) => void;
  onPlaySyncBeep: () => void;
  onResumeAudio: () => void;
}

function LevelBar({ value, colorClass }: { value: number; colorClass: string }) {
  const pct = Math.round(Math.min(100, Math.max(0, value * 100)));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
      <div
        className={`h-full transition-all duration-75 ${colorClass}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function MixerAndSyncPanel({
  settings,
  meters,
  notebookMicEnabled,
  audioInputDevices,
  selectedMicDeviceId,
  connectedMics,
  analysis,
  onChangeSettings,
  onToggleNotebookMic,
  onSelectMicDevice,
  onRefreshMicDevices,
  onNudgeVideoSync,
  onPlaySyncBeep,
  onResumeAudio,
}: MixerAndSyncPanelProps) {
  const selectedDevice = audioInputDevices.find((d) => d.deviceId === selectedMicDeviceId) ?? null;
  const hasDetectedVirtualMic = audioInputDevices.some((d) => d.isVirtualMic);
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 backdrop-blur">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-fuchsia-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
            Mixer de Áudio, Tom & Sync
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {meters.audioSuspended && (
            <button
              type="button"
              onClick={onResumeAudio}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/60 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/30"
            >
              Liberar Áudio do Navegador
            </button>
          )}

          <button
            type="button"
            onClick={() => onChangeSettings({ fillerMusicEnabled: !settings.fillerMusicEnabled })}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              settings.fillerMusicEnabled
                ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            Som Ambiente: {settings.fillerMusicEnabled ? 'ON' : 'OFF'}
            {meters.fillerMusicPlaying && (
              <span className="ml-1 h-2 w-2 animate-pulse rounded-full bg-indigo-400" title="Tocando música ambiente" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onChangeSettings({ antiFeedback: !settings.antiFeedback })}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              settings.antiFeedback
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Anti-Microfonia: {settings.antiFeedback ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={() => onChangeSettings({ autoMix: !settings.autoMix })}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              settings.autoMix
                ? 'border-fuchsia-500/60 bg-fuchsia-500/20 text-fuchsia-200'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
            Mixer Automático: {settings.autoMix ? 'ON' : 'OFF'}
            {meters.autoDuckingActive && (
              <span className="ml-1 h-2 w-2 rounded-full bg-emerald-400" title="Auto-ducking ativo" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onChangeSettings({ autoNormalize: !settings.autoNormalize })}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
              settings.autoNormalize
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            Normalizar Volume {analysis ? `(${analysis.recommendedGainDb >= 0 ? '+' : ''}${analysis.recommendedGainDb} dB)` : ''}
          </button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        {/* Canal 1: Musica do Video */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-slate-200">
              <Music className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
              Música (Vídeo)
            </span>
            <span className="font-mono text-slate-400">{Math.round(settings.musicVolume * 100)}%</span>
          </div>
          <input
            type="range"
            aria-label="Volume da música"
            min={0}
            max={150}
            value={Math.round(settings.musicVolume * 100)}
            onChange={(e) => onChangeSettings({ musicVolume: Number(e.target.value) / 100 })}
            className="mb-2 w-full accent-cyan-500"
          />
          <LevelBar value={meters.musicLevel} colorClass="bg-cyan-400" />
          {analysis && (
            <p className="mt-2 text-[11px] text-slate-400">
              Tom original: <strong className="text-slate-200">{analysis.keyName}</strong> • {analysis.bpm} BPM
            </p>
          )}
        </div>

        {/* Canal 2: Microfone do Notebook / AudioRelay */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-slate-200">
              {notebookMicEnabled ? (
                <Mic className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <MicOff className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              )}
              Mic PC / AudioRelay
            </span>
            <button
              type="button"
              onClick={onToggleNotebookMic}
              className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                notebookMicEnabled
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {notebookMicEnabled ? 'Ligado' : 'Ativar'}
            </button>
          </div>

          {/* Seletor de entrada (Microfone Interno, USB, AudioRelay, VB-CABLE, BlackHole) */}
          <div className="mb-2 flex items-center gap-1">
            <select
              aria-label="Selecionar dispositivo de microfone (incluindo AudioRelay)"
              value={selectedMicDeviceId}
              onChange={(e) => onSelectMicDevice(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              <option value="default">Microfone padrão do sistema</option>
              {audioInputDevices.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.isVirtualMic ? `📱 ${dev.label} (Virtual)` : dev.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onRefreshMicDevices}
              title="Atualizar lista de microfones (detectar AudioRelay)"
              aria-label="Atualizar lista de microfones"
              className="rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {selectedDevice?.isVirtualMic && (
            <p className="mb-1.5 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
              📱 AudioRelay / Microfone virtual ativo (modo canto limpo)
            </p>
          )}
          {!selectedDevice?.isVirtualMic && hasDetectedVirtualMic && (
            <p className="mb-1.5 text-[10px] text-cyan-300">
              AudioRelay / Virtual detectado! Selecione acima.
            </p>
          )}

          <input
            type="range"
            aria-label="Volume do microfone do notebook ou AudioRelay"
            min={0}
            max={200}
            value={Math.round(settings.notebookMicVolume * 100)}
            onChange={(e) => onChangeSettings({ notebookMicVolume: Number(e.target.value) / 100 })}
            className="mb-2 w-full accent-emerald-500"
          />
          <LevelBar value={meters.notebookMicLevel} colorClass="bg-emerald-400" />
          <div className="mt-2 flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <input
                type="checkbox"
                checked={settings.notebookMonitorEnabled}
                onChange={(e) => onChangeSettings({ notebookMonitorEnabled: e.target.checked })}
                className="accent-emerald-500"
              />
              <Headphones className="h-3 w-3" aria-hidden="true" />
              <span>Sair nas caixas</span>
            </label>
            <a
              href="/tutorial#audiorelay"
              className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-300 hover:underline"
            >
              <BookOpen className="h-3 w-3" aria-hidden="true" />
              Guia AudioRelay
            </a>
          </div>
          <p className="mt-1 text-[10px] leading-snug text-slate-500">
            {settings.notebookMonitorEnabled
              ? 'Anti-microfonia ativo. Use caixa afastada ou AudioRelay/fone.'
              : 'Retorno desligado: pontua normalmente sem risco de microfonia.'}
          </p>
        </div>

        {/* Canal 3: Microfone Smartphone (WebRTC) */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-slate-200">
              <Smartphone className="h-3.5 w-3.5 text-fuchsia-400" aria-hidden="true" />
              Mic Smartphone ({connectedMics.filter((m) => m.micActive).length})
            </span>
            <span className="font-mono text-slate-400">{Math.round(settings.mobileMicVolume * 100)}%</span>
          </div>
          <input
            type="range"
            aria-label="Volume do microfone do smartphone"
            min={0}
            max={200}
            value={Math.round(settings.mobileMicVolume * 100)}
            onChange={(e) => onChangeSettings({ mobileMicVolume: Number(e.target.value) / 100 })}
            className="mb-2 w-full accent-fuchsia-500"
          />
          <LevelBar value={meters.mobileMicLevel} colorClass="bg-fuchsia-400" />
          <label className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
            <input
              type="checkbox"
              checked={settings.mobileMonitorEnabled}
              onChange={(e) => onChangeSettings({ mobileMonitorEnabled: e.target.checked })}
              className="accent-fuchsia-500"
            />
            <Volume2 className="h-3 w-3" aria-hidden="true" />
            <span>Sair nas caixas ao vivo</span>
          </label>
        </div>
      </div>

      {/* Controles de Tom (Pitch Shift), Andamento (Tempo), Voz Guia & Sync */}
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-3">
          {/* Pitch Shift */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">Ajuste de Tom (Pitch Shift)</span>
              <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-fuchsia-300">
                {settings.pitchSemitones > 0 ? `+${settings.pitchSemitones}` : settings.pitchSemitones} st
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onChangeSettings({ pitchSemitones: Math.max(-6, settings.pitchSemitones - 1) })
                }
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-bold hover:bg-slate-800"
              >
                -1
              </button>
              <input
                type="range"
                aria-label="Ajuste de tom em semitons"
                min={-6}
                max={6}
                step={1}
                value={settings.pitchSemitones}
                onChange={(e) => onChangeSettings({ pitchSemitones: Number(e.target.value) })}
                className="flex-1 accent-fuchsia-500"
              />
              <button
                type="button"
                onClick={() =>
                  onChangeSettings({ pitchSemitones: Math.min(6, settings.pitchSemitones + 1) })
                }
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-bold hover:bg-slate-800"
              >
                +1
              </button>
              <button
                type="button"
                onClick={() => onChangeSettings({ pitchSemitones: 0 })}
                className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:text-white"
              >
                0
              </button>
            </div>
          </div>

          {/* Andamento (Tempo) sem mudar o tom */}
          <div className="border-t border-slate-800/80 pt-2.5">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-slate-200">
                <Gauge className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                Andamento (Tempo — mantém tom)
              </span>
              <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-cyan-300">
                {Math.round(settings.tempoRate * 100)}%
                {analysis ? ` (${Math.round(analysis.bpm * settings.tempoRate)} BPM)` : ''}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onChangeSettings({
                    tempoRate: Math.round(Math.max(0.75, settings.tempoRate - 0.05) * 100) / 100,
                  })
                }
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-bold hover:bg-slate-800"
              >
                -5%
              </button>
              <input
                type="range"
                aria-label="Ajuste de andamento da música"
                min={75}
                max={125}
                step={5}
                value={Math.round(settings.tempoRate * 100)}
                onChange={(e) => onChangeSettings({ tempoRate: Number(e.target.value) / 100 })}
                className="flex-1 accent-cyan-500"
              />
              <button
                type="button"
                onClick={() =>
                  onChangeSettings({
                    tempoRate: Math.round(Math.min(1.25, settings.tempoRate + 0.05) * 100) / 100,
                  })
                }
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-bold hover:bg-slate-800"
              >
                +5%
              </button>
              <button
                type="button"
                onClick={() => onChangeSettings({ tempoRate: 1.0 })}
                className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:text-white"
              >
                1x
              </button>
            </div>
          </div>

          {/* Controle de Voz Guia (Mid/Side) */}
          <div className="border-t border-slate-800/80 pt-2.5">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-slate-200">
                <AudioLines className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                Controle de Voz Guia (Centro)
              </span>
              <span className="font-mono text-[11px] text-emerald-300">
                {settings.guideVocalLevel === 50
                  ? 'Original'
                  : settings.guideVocalLevel < 50
                    ? `Atenuar (${settings.guideVocalLevel}%)`
                    : `Reforçar (${settings.guideVocalLevel}%)`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onChangeSettings({ guideVocalLevel: 10 })}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-800"
              >
                Menos voz
              </button>
              <input
                type="range"
                aria-label="Controle de voz guia"
                min={0}
                max={100}
                step={5}
                value={settings.guideVocalLevel}
                onChange={(e) => onChangeSettings({ guideVocalLevel: Number(e.target.value) })}
                className="flex-1 accent-emerald-500"
              />
              <button
                type="button"
                onClick={() => onChangeSettings({ guideVocalLevel: 50 })}
                className="rounded-lg border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-white"
              >
                50%
              </button>
              <button
                type="button"
                onClick={() => onChangeSettings({ guideVocalLevel: 90 })}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-emerald-200 hover:bg-slate-800"
              >
                + Guia
              </button>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-3">
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-slate-200">
                <Activity className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                Sync & Latência (Adiantar / Atrasar)
              </span>
              <button
                type="button"
                onClick={onPlaySyncBeep}
                className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/25"
              >
                Bip de teste
              </button>
            </div>

            <div className="space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Atraso áudio música: {settings.audioDelayMs} ms</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onNudgeVideoSync(-100)}
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700"
                    title="Adiantar vídeo em 100ms"
                  >
                    -100ms
                  </button>
                  <button
                    type="button"
                    onClick={() => onNudgeVideoSync(100)}
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700"
                    title="Atrasar vídeo em 100ms"
                  >
                    +100ms
                  </button>
                </div>
              </div>
              <input
                type="range"
                aria-label="Atraso do áudio da música em milissegundos"
                min={0}
                max={500}
                step={10}
                value={settings.audioDelayMs}
                onChange={(e) => onChangeSettings({ audioDelayMs: Number(e.target.value) })}
                className="w-full accent-amber-500"
              />
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Compensação mic (nota): {settings.micLatencyMs} ms</span>
              </div>
              <input
                type="range"
                aria-label="Compensação de latência do microfone em milissegundos"
                min={0}
                max={500}
                step={10}
                value={settings.micLatencyMs}
                onChange={(e) => onChangeSettings({ micLatencyMs: Number(e.target.value) })}
                className="w-full accent-amber-400"
              />
            </div>
          </div>

          {/* Volume da Musica Ambiente nos intervalos */}
          <div className="border-t border-slate-800/80 pt-2.5 text-[11px]">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-slate-300">Volume da Música Ambiente (intervalos)</span>
              <span className="font-mono text-indigo-300">{Math.round(settings.fillerMusicVolume * 100)}%</span>
            </div>
            <input
              type="range"
              aria-label="Volume da música ambiente nos intervalos"
              min={0}
              max={100}
              value={Math.round(settings.fillerMusicVolume * 100)}
              onChange={(e) => onChangeSettings({ fillerMusicVolume: Number(e.target.value) / 100 })}
              className="w-full accent-indigo-500"
            />
          </div>
        </div>
      </div>

      {/* Fase 3: Efeitos no Microfone (Reverb de Palco, Equalizador 3 bandas, Compressor e Gate) */}
      <details className="mt-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
        <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-slate-200">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-fuchsia-400" aria-hidden="true" />
            Efeitos no Microfone (Reverb, Equalizador, Compressor & Gate)
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            Reverb {Math.round(settings.micReverbWet * 100)}% • Comp {settings.micCompressorEnabled ? 'ON' : 'OFF'}
          </span>
        </summary>

        <div className="mt-3 space-y-3 border-t border-slate-800/80 pt-3">
          {/* Presets rapidos */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">Presets:</span>
            <button
              type="button"
              onClick={() =>
                onChangeSettings({
                  micReverbWet: 0,
                  micEqLow: 0,
                  micEqMid: 0,
                  micEqHigh: 0,
                  micCompressorEnabled: false,
                })
              }
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-300 hover:bg-slate-800"
            >
              Limpo
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeSettings({
                  micReverbWet: 0.28,
                  micEqLow: -1,
                  micEqMid: 2,
                  micEqHigh: 3,
                  micCompressorEnabled: true,
                })
              }
              className="rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 px-2 py-1 text-fuchsia-200 hover:bg-fuchsia-500/25"
            >
              Palco / Show
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeSettings({
                  micReverbWet: 0.14,
                  micEqLow: 3,
                  micEqMid: 1,
                  micEqHigh: 2,
                  micCompressorEnabled: true,
                })
              }
              className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-cyan-200 hover:bg-cyan-500/25"
            >
              Estúdio Quente
            </button>
            <label className="ml-auto inline-flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={settings.micCompressorEnabled}
                onChange={(e) => onChangeSettings({ micCompressorEnabled: e.target.checked })}
                className="accent-fuchsia-500"
              />
              <span>Compressor</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={settings.reactionsSoundEnabled}
                onChange={(e) => onChangeSettings({ reactionsSoundEnabled: e.target.checked })}
                className="accent-amber-500"
              />
              <span>Sons de Reações</span>
            </label>
          </div>

          <div className="grid gap-3 text-[11px] sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <div className="mb-1 flex justify-between">
                <span className="text-slate-400">Reverb Palco</span>
                <span className="font-mono text-fuchsia-300">{Math.round(settings.micReverbWet * 100)}%</span>
              </div>
              <input
                type="range"
                aria-label="Nível de reverb do microfone"
                min={0}
                max={65}
                value={Math.round(settings.micReverbWet * 100)}
                onChange={(e) => onChangeSettings({ micReverbWet: Number(e.target.value) / 100 })}
                className="w-full accent-fuchsia-500"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between">
                <span className="text-slate-400">EQ Grave</span>
                <span className="font-mono text-slate-300">{settings.micEqLow} dB</span>
              </div>
              <input
                type="range"
                aria-label="Equalizador grave do microfone"
                min={-12}
                max={12}
                value={settings.micEqLow}
                onChange={(e) => onChangeSettings({ micEqLow: Number(e.target.value) })}
                className="w-full accent-cyan-500"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between">
                <span className="text-slate-400">EQ Médio</span>
                <span className="font-mono text-slate-300">{settings.micEqMid} dB</span>
              </div>
              <input
                type="range"
                aria-label="Equalizador médio do microfone"
                min={-12}
                max={12}
                value={settings.micEqMid}
                onChange={(e) => onChangeSettings({ micEqMid: Number(e.target.value) })}
                className="w-full accent-cyan-500"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between">
                <span className="text-slate-400">EQ Agudo</span>
                <span className="font-mono text-slate-300">{settings.micEqHigh} dB</span>
              </div>
              <input
                type="range"
                aria-label="Equalizador agudo do microfone"
                min={-12}
                max={12}
                value={settings.micEqHigh}
                onChange={(e) => onChangeSettings({ micEqHigh: Number(e.target.value) })}
                className="w-full accent-cyan-500"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between">
                <span className="text-slate-400">Gate Ruído</span>
                <span className="font-mono text-emerald-300">
                  {Math.round(settings.micNoiseGateThreshold * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Limiar do gate de ruído"
                min={2}
                max={25}
                value={Math.round(settings.micNoiseGateThreshold * 100)}
                onChange={(e) =>
                  onChangeSettings({ micNoiseGateThreshold: Number(e.target.value) / 100 })
                }
                className="w-full accent-emerald-500"
              />
            </div>
          </div>
        </div>
      </details>
    </section>
  );
}
