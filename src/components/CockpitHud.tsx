import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  CloudRain,
  Eye,
  Flame,
  Lightbulb,
  Moon,
  Music,
  PanelBottomClose,
  PanelBottomOpen,
  Pause,
  Play,
  Power,
  Siren,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CameraPreset,
  CockpitState,
  PnevmDirection,
  SGU_BOTTOM_ROW,
  SGU_TOP_ROW,
  SguButtonName,
  StrobeMode,
  WeatherMode,
} from '../types/sgu';

interface CockpitHudProps {
  state: CockpitState;
  onToggleIgnition: () => void;
  onWeatherChange: (weather: WeatherMode) => void;
  onStopAll: () => void;
  onPressSgu: (name: SguButtonName) => void;
  onReleaseSgu: (name: SguButtonName) => void;
  onPnevm: (dir: PnevmDirection) => void;
  onStrobe: (mode: StrobeMode) => void;
  onToggleHighBeam: () => void;
  onGas: (active: boolean) => void;
  onToggleWindow: () => void;
  onToggleMute: () => void;
  onCameraPreset: (preset: CameraPreset) => void;
  onLoadMusic: (file: File) => void;
  onToggleMusicPlay: () => void;
  onMusicVolume: (volume: number) => void;
  onClearMusic: () => void;
}

const ALL_SGU: readonly SguButtonName[] = [...SGU_TOP_ROW, ...SGU_BOTTOM_ROW];

const STROBE_ORDER: readonly StrobeMode[] = ['off', 'patrol', 'fast'];
const STROBE_LABEL: Record<StrobeMode, string> = {
  off: 'Строб',
  patrol: 'Строб',
  fast: 'Быстр',
};

export function CockpitHud({
  state,
  onToggleIgnition,
  onWeatherChange,
  onStopAll,
  onPressSgu,
  onReleaseSgu,
  onPnevm,
  onStrobe,
  onToggleHighBeam,
  onGas,
  onToggleWindow,
  onToggleMute,
  onCameraPreset,
  onLoadMusic,
  onToggleMusicPlay,
  onMusicVolume,
  onClearMusic,
}: CockpitHudProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [musicOpen, setMusicOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'KeyH') {
        setCollapsed((v) => !v);
      } else if (e.code === 'KeyW' || e.code === 'Space') {
        e.preventDefault();
        if (state.engineRunning) onGas(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyW' || e.code === 'Space') {
        onGas(false);
      }
    };
    const onBlur = () => onGas(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [onGas, state.engineRunning]);

  const avgBar = ((state.frontBar + state.rearBar) * 0.5).toFixed(1);
  const volPercent = Math.round(state.musicVolume * 100);
  const nextStrobe = STROBE_ORDER[(STROBE_ORDER.indexOf(state.strobeMode) + 1) % STROBE_ORDER.length];
  const nextWeather: WeatherMode = state.weather === 'rain' ? 'clear' : 'rain';
  const nextCamera: CameraPreset = state.cameraPreset === 'driver' ? 'console' : 'driver';

  const isSguActive = (name: SguButtonName) =>
    state.pressedSgu[name] ||
    (name === 'PULSAR' && state.latchedSgu.PULSAR) ||
    (name === 'SIREN' && state.latchedSgu.SIREN);

  const hasActiveSignal =
    state.latchedSgu.PULSAR ||
    state.latchedSgu.SIREN ||
    state.strobeMode !== 'off' ||
    state.highBeam;

  const btnBase =
    'touch-control inline-flex items-center justify-center rounded-lg border font-semibold transition-colors duration-100 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#e8ecff]';
  const btnIdle =
    'border-[#262f46] bg-[#121725] text-[#d5dceb] hover:border-[#394668] hover:bg-[#192033] hover:text-white';
  const btnActive =
    'border-[#e8ecff] bg-[#e8ecff] text-[#0a0d16] hover:bg-[#f4f6ff]';

  const getSguLabel = (name: SguButtonName) => {
    if (name === 'MANUAL') return 'MAN';
    if (name === 'MODE') return `M${state.sguModeIndex}`;
    return name;
  };

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onLoadMusic(file);
          e.target.value = '';
        }}
      />

      {/* TOP SLIM UTILITY BAR: Ignition, Weather, Window, Strobes, High Beam, Music, Camera, Mute */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex flex-col items-center px-2 pt-[max(8px,env(safe-area-inset-top))] sm:px-4 sm:pt-3">
        <div className="pointer-events-auto flex w-full max-w-[820px] items-center justify-between gap-1.5 rounded-xl border border-[#242d44] bg-[#0a0d16] px-1.5 py-1.5 shadow-[0_10px_28px_rgba(0,0,0,0.68)] sm:px-2.5">
          <h1 className="hidden items-baseline gap-1.5 pl-1 pr-1.5 text-xs font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 md:flex">
            <span>
              CHE <span className="text-[#ef4444]">K13</span>
            </span>
            <span className="font-medium text-[#9aa5bd]">W212</span>
          </h1>

          {/* Compact non-scrolling utility button grid sized cleanly for narrow 360px+ smartphones */}
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <button
              type="button"
              aria-pressed={state.engineRunning}
              onClick={onToggleIgnition}
              className={`${btnBase} h-8 flex-[1.25] gap-1 px-2 text-[10.5px] sm:h-9 sm:flex-none sm:px-3 sm:text-xs ${
                state.engineRunning
                  ? 'border-emerald-400/40 bg-[#101c1c] text-emerald-300 hover:bg-[#142525]'
                  : btnActive
              }`}
            >
              <Power className="h-3.5 w-3.5 shrink-0" />
              <span>{state.engineRunning ? 'Стоп' : 'Завести'}</span>
            </button>

            <button
              type="button"
              aria-pressed={state.weather === 'rain'}
              aria-label={state.weather === 'rain' ? 'Погода: дождь' : 'Погода: ясно'}
              onClick={() => onWeatherChange(nextWeather)}
              className={`${btnBase} ${state.weather === 'rain' ? btnActive : btnIdle} h-8 flex-1 gap-1 px-1.5 text-[10.5px] sm:h-9 sm:flex-none sm:px-2.5 sm:text-xs`}
            >
              {state.weather === 'rain' ? (
                <CloudRain className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Moon className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="hidden sm:inline">
                {state.weather === 'rain' ? 'Дождь' : 'Ясно'}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={state.windowOpen}
              aria-label={state.windowOpen ? 'Закрыть окно' : 'Открыть окно'}
              onClick={onToggleWindow}
              className={`${btnBase} ${state.windowOpen ? btnActive : btnIdle} h-8 flex-1 gap-1 px-1.5 text-[10.5px] sm:h-9 sm:flex-none sm:px-2.5 sm:text-xs`}
            >
              {state.windowOpen ? (
                <PanelBottomOpen className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <PanelBottomClose className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="hidden sm:inline">Окно</span>
            </button>

            <button
              type="button"
              aria-pressed={state.strobeMode !== 'off'}
              onClick={() => onStrobe(nextStrobe)}
              className={`${btnBase} ${state.strobeMode !== 'off' ? btnActive : btnIdle} h-8 flex-[1.1] gap-1 px-1.5 text-[10.5px] sm:h-9 sm:flex-none sm:px-2.5 sm:text-xs`}
            >
              <Siren className="h-3.5 w-3.5 shrink-0" />
              <span>{STROBE_LABEL[state.strobeMode]}</span>
            </button>

            <button
              type="button"
              aria-pressed={state.highBeam}
              aria-label="Дальний свет"
              onClick={onToggleHighBeam}
              className={`${btnBase} ${state.highBeam ? btnActive : btnIdle} h-8 flex-1 gap-1 px-1.5 text-[10.5px] sm:h-9 sm:flex-none sm:px-2.5 sm:text-xs`}
            >
              <Lightbulb className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Дальний</span>
            </button>

            <button
              type="button"
              aria-pressed={musicOpen || state.musicPlaying}
              aria-label="Музыка"
              onClick={() => setMusicOpen((v) => !v)}
              className={`${btnBase} ${musicOpen || state.musicPlaying ? btnActive : btnIdle} h-8 flex-1 gap-1 px-1.5 text-[10.5px] sm:h-9 sm:flex-none sm:px-2.5 sm:text-xs`}
            >
              <Music className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Музыка</span>
            </button>

            <button
              type="button"
              aria-pressed={state.cameraPreset === 'console'}
              aria-label="Сменить камеру"
              onClick={() => onCameraPreset(nextCamera)}
              className={`${btnBase} ${state.cameraPreset === 'console' ? btnActive : btnIdle} h-8 flex-[1.05] gap-1 px-1.5 text-[10.5px] sm:h-9 sm:flex-none sm:px-2.5 sm:text-xs`}
            >
              <Eye className="h-3.5 w-3.5 shrink-0" />
              <span>{state.cameraPreset === 'console' ? 'Салон' : 'Пульт'}</span>
            </button>

            <button
              type="button"
              aria-pressed={!state.soundMuted}
              aria-label={state.soundMuted ? 'Включить звук' : 'Выключить звук'}
              onClick={onToggleMute}
              className={`${btnBase} ${state.soundMuted ? 'border-[#20273b] bg-[#0e121e] text-[#6d778e]' : btnIdle} h-8 w-8 sm:h-9 sm:w-9`}
            >
              {state.soundMuted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Slim floating music bar toggled cleanly from top toolbar */}
        {musicOpen && (
          <div className="pointer-events-auto mt-1.5 flex w-full max-w-[540px] flex-col gap-2 rounded-xl border border-[#242d44] bg-[#0a0d16] p-2.5 shadow-[0_14px_38px_rgba(0,0,0,0.78)] sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`${btnBase} h-9 gap-1.5 px-3 text-xs ${
                  state.musicTrackName ? btnIdle : btnActive
                }`}
              >
                <Upload className="h-3.5 w-3.5 shrink-0" />
                <span>{state.musicTrackName ? 'Файл' : 'Загрузить'}</span>
              </button>

              {state.musicTrackName ? (
                <>
                  <button
                    type="button"
                    aria-label={state.musicPlaying ? 'Пауза' : 'Воспроизвести'}
                    onClick={onToggleMusicPlay}
                    className={`${btnBase} h-9 w-9 ${state.musicPlaying ? btnActive : btnIdle}`}
                  >
                    {state.musicPlaying ? (
                      <Pause className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                  </button>
                  <span className="min-w-0 flex-1 truncate px-1 text-xs font-medium text-[#e4e8f4]">
                    {state.musicTrackName}
                  </span>
                  <button
                    type="button"
                    aria-label="Удалить трек"
                    onClick={onClearMusic}
                    className={`${btnBase} ${btnIdle} h-8 w-8`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </>
              ) : (
                <span className="min-w-0 flex-1 truncate px-1 text-xs text-[#8f9ab2]">
                  MP3 / WAV / OGG · бас качает салон
                </span>
              )}
            </div>

            <label className="flex items-center gap-2 rounded-lg border border-[#20283d] bg-[#0e1220] px-2.5 py-1.5 sm:w-44 sm:shrink-0">
              <Volume2 className="h-3.5 w-3.5 text-[#cfd6e6] shrink-0" />
              <input
                type="range"
                min={0}
                max={100}
                value={volPercent}
                aria-label="Громкость музыки"
                onChange={(e) => onMusicVolume(Number(e.target.value) / 100)}
                className="k13-slider w-full"
              />
              <span className="w-8 text-right font-mono text-[11px] tabular-nums text-[#e8ecff]">
                {volPercent}%
              </span>
            </label>
          </div>
        )}
      </header>

      {/* BOTTOM ULTRA-COMPACT COMBAT DOCK: SGU (6 keys) + Air Suspension + Stop + Gas (zero scroll) */}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-0 z-20 flex flex-col items-center px-2 pb-[max(8px,env(safe-area-inset-bottom))] transition-transform duration-200 ease-out sm:px-4 sm:pb-3 ${
          collapsed ? 'translate-y-[calc(100%-26px)]' : 'translate-y-0'
        }`}
      >
        {state.hoveredLabel && !collapsed && (
          <div className="mb-1 text-xs font-medium text-[#e8ecff] drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] whitespace-nowrap">
            {state.hoveredLabel}
          </div>
        )}

        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          className="pointer-events-auto touch-control flex h-6 items-center gap-1 rounded-t-lg border border-b-0 border-[#242d44] bg-[#0a0d16] px-3.5 text-[10px] font-semibold text-[#c7d0e2] transition-colors hover:text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#e8ecff]"
        >
          {collapsed ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          <span>{collapsed ? 'Пульт' : 'Скрыть'}</span>
        </button>

        <nav
          aria-label="Боевая панель управления"
          className="pointer-events-auto flex w-full max-w-[660px] flex-col gap-1.5 rounded-2xl border border-[#242d44] bg-[#0a0d16] p-1.5 shadow-[0_16px_44px_rgba(0,0,0,0.78)] sm:p-2"
        >
          {/* Row 1: All 6 SGU K-13 keys inline without horizontal scroll */}
          <div className="grid grid-cols-6 gap-1 sm:gap-1.5">
            {ALL_SGU.map((name) => {
              const active = isSguActive(name);
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={active}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    onPressSgu(name);
                  }}
                  onPointerUp={() => onReleaseSgu(name)}
                  onPointerLeave={() => onReleaseSgu(name)}
                  onPointerCancel={() => onReleaseSgu(name)}
                  className={`${btnBase} h-10 px-1 text-[10px] tracking-tight sm:text-xs sm:tracking-wide ${
                    active ? btnActive : btnIdle
                  }`}
                >
                  {getSguLabel(name)}
                </button>
              );
            })}
          </div>

          {/* Row 2: Compact Air Suspension + Stop All + Holdable Gas */}
          <div className="flex items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => onPnevm('down')}
              aria-label="Опустить пневму"
              className={`${btnBase} ${btnIdle} h-10 flex-1 gap-1 px-2 text-[11px] sm:text-xs`}
            >
              <ArrowDown className="h-3.5 w-3.5 shrink-0" />
              <span>Вниз</span>
            </button>

            <button
              type="button"
              onClick={() => onPnevm('fit')}
              className={`${btnBase} border-[#343f5e] bg-[#141a2b] text-[#eef0ff] hover:bg-[#1b233a] h-10 min-w-[74px] gap-1 px-2 text-[10.5px] sm:min-w-[96px] sm:px-3 sm:text-xs`}
            >
              <span>FIT</span>
              <span className="font-mono text-[10px] tabular-nums text-[#b8c3db] sm:text-[11px]">
                {avgBar}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onPnevm('up')}
              aria-label="Поднять пневму"
              className={`${btnBase} ${btnIdle} h-10 flex-1 gap-1 px-2 text-[11px] sm:text-xs`}
            >
              <ArrowUp className="h-3.5 w-3.5 shrink-0" />
              <span>Вверх</span>
            </button>

            <button
              type="button"
              onClick={onStopAll}
              aria-label="Стоп всё"
              className={`${btnBase} h-10 gap-1 px-2.5 text-[10.5px] font-bold sm:px-3.5 sm:text-xs ${
                hasActiveSignal
                  ? btnActive
                  : 'border-[#2c3650] bg-[#161c2c] text-[#dde2f0] hover:bg-[#1f273d]'
              }`}
            >
              <Square className="h-2.5 w-2.5 fill-current shrink-0" />
              <span className="hidden sm:inline">СТОП ВСЁ</span>
            </button>

            <button
              type="button"
              disabled={!state.engineRunning}
              aria-pressed={state.gasActive}
              onPointerDown={(e) => {
                if (!state.engineRunning) return;
                e.preventDefault();
                onGas(true);
              }}
              onPointerUp={() => onGas(false)}
              onPointerLeave={() => onGas(false)}
              onPointerCancel={() => onGas(false)}
              className={`${btnBase} h-10 flex-[1.25] gap-1 px-3 text-xs font-bold ${
                !state.engineRunning
                  ? 'cursor-not-allowed border-[#1e2538] bg-[#0e121e] text-[#5e687e]'
                  : state.gasActive
                    ? btnActive
                    : 'border-[#e8ecff]/70 bg-[#1a2238] text-[#f2f4ff] hover:bg-[#232e4d]'
              }`}
            >
              <Flame className="h-3.5 w-3.5 shrink-0" />
              <span>ГАЗ</span>
            </button>
          </div>
        </nav>
      </div>
    </>
  );
}
