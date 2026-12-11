export type SguButtonName =
  | 'SHORT'
  | 'HORN'
  | 'PULSAR'
  | 'SIREN'
  | 'MANUAL'
  | 'MODE';

export type PnevmDirection =
  | 'up'
  | 'down'
  | 'fit'
  | 'front_up'
  | 'front_down'
  | 'rear_up'
  | 'rear_down';

export type StrobeMode = 'off' | 'patrol' | 'fast';

export type WeatherMode = 'rain' | 'clear';

export type CameraPreset = 'driver' | 'console';

export interface CockpitAudioSources {
  cityAmbience: string;
  cityWind?: string;
  cityRain: string;
  engineStart: string;
  engineStartFallback?: string;
  engineIdle: string;
  engineIdleFallback?: string;
  engineRev: string;
  engineRevFallback?: string;
  engineRevFallbackWav?: string;
}

export const DEFAULT_AUDIO_SOURCES: CockpitAudioSources = {
  cityAmbience: 'https://cdn.jsdelivr.net/gh/remvze/moodist@main/public/sounds/urban/traffic.mp3',
  cityWind: 'https://cdn.jsdelivr.net/gh/remvze/moodist@main/public/sounds/nature/wind.mp3',
  cityRain: 'https://cdn.jsdelivr.net/gh/remvze/moodist@main/public/sounds/rain/rain-on-car-roof.mp3',
  engineStart: 'https://assets.mixkit.co/active_storage/sfx/1559/1559-preview.mp3',
  engineStartFallback: 'https://actions.google.com/sounds/v1/transportation/engine_start_up.ogg',
  engineIdle: 'https://assets.mixkit.co/active_storage/sfx/1535/1535-preview.mp3',
  engineIdleFallback:
    'https://actions.google.com/sounds/v1/transportation/car_engine_idling_accelerating.ogg',
  engineRev:
    'https://upload.wikimedia.org/wikipedia/commons/b/b4/Mercedes-Benz_E_63_AMG_%28W212%29_with_Fi_Exhaust_system_-_engine_and_exhaust_sound_%28YouTube_pk3EPrMkGRQ%29.opus',
  engineRevFallback:
    'https://actions.google.com/sounds/v1/transportation/engine_revving_in_parking_garage.ogg',
  engineRevFallbackWav:
    'https://cdn.jsdelivr.net/gh/Caesor/racing-game@gh-pages/sounds/rev-trimmed.wav',
};

export interface SguBridge {
  onButtonPress: (name: SguButtonName) => void;
  onButtonRelease: (name: SguButtonName) => void;
  onPnevm: (dir: PnevmDirection) => void;
  onStrobeChange: (mode: StrobeMode) => void;
  onGas: (active: boolean) => void;
  onWindowChange: (isOpen: boolean) => void;
  onHighBeamChange?: (active: boolean) => void;
  onIgnitionChange?: (running: boolean) => void;
  onWeatherChange?: (weather: WeatherMode) => void;
  audioSources: CockpitAudioSources;
  setAudioSources: (sources: Partial<CockpitAudioSources>) => Promise<void>;
  getAudioContext: () => AudioContext | null;
  getExteriorFilter: () => BiquadFilterNode | null;
}

export interface CockpitState {
  engineRunning: boolean;
  weather: WeatherMode;
  pressedSgu: Record<SguButtonName, boolean>;
  latchedSgu: Record<'PULSAR' | 'SIREN', boolean>;
  sguModeIndex: number;
  frontLevel: number;
  rearLevel: number;
  frontBar: number;
  rearBar: number;
  strobeMode: StrobeMode;
  highBeam: boolean;
  gasActive: boolean;
  windowOpen: boolean;
  soundMuted: boolean;
  cameraPreset: CameraPreset;
  hoveredLabel: string | null;
  musicTrackName: string | null;
  musicPlaying: boolean;
  musicVolume: number;
}

declare global {
  interface Window {
    SGU_BRIDGE?: SguBridge;
  }
}

export const SGU_TOP_ROW: readonly SguButtonName[] = ['SHORT', 'HORN', 'PULSAR'];
export const SGU_BOTTOM_ROW: readonly SguButtonName[] = ['SIREN', 'MANUAL', 'MODE'];

export const INITIAL_COCKPIT_STATE: CockpitState = {
  engineRunning: false,
  weather: 'rain',
  pressedSgu: {
    SHORT: false,
    HORN: false,
    PULSAR: false,
    SIREN: false,
    MANUAL: false,
    MODE: false,
  },
  latchedSgu: {
    PULSAR: false,
    SIREN: false,
  },
  sguModeIndex: 1,
  frontLevel: 0.52,
  rearLevel: 0.52,
  frontBar: 5.5,
  rearBar: 5.5,
  strobeMode: 'off',
  highBeam: false,
  gasActive: false,
  windowOpen: false,
  soundMuted: false,
  cameraPreset: 'driver',
  hoveredLabel: null,
  musicTrackName: null,
  musicPlaying: false,
  musicVolume: 0.7,
};

const noop = () => {
  // Silent default slot for attaching external SGU audio files via window.SGU_BRIDGE.
};

export function initSguBridge(): SguBridge {
  const existing = window.SGU_BRIDGE;
  const bridge: SguBridge = {
    onButtonPress: existing?.onButtonPress ?? noop,
    onButtonRelease: existing?.onButtonRelease ?? noop,
    onPnevm: existing?.onPnevm ?? noop,
    onStrobeChange: existing?.onStrobeChange ?? noop,
    onGas: existing?.onGas ?? noop,
    onWindowChange: existing?.onWindowChange ?? noop,
    onHighBeamChange: existing?.onHighBeamChange ?? noop,
    onIgnitionChange: existing?.onIgnitionChange ?? noop,
    onWeatherChange: existing?.onWeatherChange ?? noop,
    audioSources: {
      ...DEFAULT_AUDIO_SOURCES,
      ...(existing?.audioSources ?? {}),
    },
    setAudioSources:
      existing?.setAudioSources ??
      (async (partial) => {
        bridge.audioSources = { ...bridge.audioSources, ...partial };
      }),
    getAudioContext: existing?.getAudioContext ?? (() => null),
    getExteriorFilter: existing?.getExteriorFilter ?? (() => null),
  };
  window.SGU_BRIDGE = bridge;
  return bridge;
}

export function levelToBar(level: number): number {
  const clamped = Math.max(0, Math.min(1, level));
  return Math.round((1.2 + clamped * 8.4) * 10) / 10;
}

export function getBridge(): SguBridge {
  return window.SGU_BRIDGE ?? initSguBridge();
}
