import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { CockpitHud } from './components/CockpitHud';
import { W212CockpitEngine } from './three/w212Scene';
import {
  CameraPreset,
  CockpitState,
  INITIAL_COCKPIT_STATE,
  initSguBridge,
  PnevmDirection,
  SguButtonName,
  StrobeMode,
  WeatherMode,
} from './types/sgu';

initSguBridge();

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<W212CockpitEngine | null>(null);

  const [cockpitState, setCockpitState] = useState<CockpitState>(INITIAL_COCKPIT_STATE);
  const [loadPercent, setLoadPercent] = useState(0);
  const [loadStage, setLoadStage] = useState('Подготовка сцены…');
  const [isReady, setIsReady] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    initSguBridge();

    const engine = new W212CockpitEngine(mount, {
      onStateChange: (next) => setCockpitState(next),
      onLoadProgress: (percent, stage) => {
        setLoadPercent(percent);
        setLoadStage(stage);
      },
      onLoadReady: () => {
        setErrorMessage(null);
        setIsReady(true);
      },
      onLoadError: (message) => {
        setErrorMessage(message);
      },
    });
    engineRef.current = engine;

    return () => {
      engineRef.current = null;
      engine.dispose();
    };
  }, []);

  const handleToggleIgnition = useCallback(() => {
    engineRef.current?.toggleIgnition();
  }, []);

  const handleWeatherChange = useCallback((weather: WeatherMode) => {
    engineRef.current?.setWeather(weather);
  }, []);

  const handleStopAll = useCallback(() => {
    engineRef.current?.stopAll();
  }, []);

  const handlePressSgu = useCallback((name: SguButtonName) => {
    engineRef.current?.pressSgu(name);
  }, []);

  const handleReleaseSgu = useCallback((name: SguButtonName) => {
    engineRef.current?.releaseSgu(name);
  }, []);

  const handlePnevm = useCallback((dir: PnevmDirection) => {
    engineRef.current?.triggerPnevm(dir);
  }, []);

  const handleStrobe = useCallback((mode: StrobeMode) => {
    engineRef.current?.setStrobeMode(mode);
  }, []);

  const handleToggleHighBeam = useCallback(() => {
    engineRef.current?.toggleHighBeam();
  }, []);

  const handleGas = useCallback((active: boolean) => {
    engineRef.current?.setGas(active);
  }, []);

  const handleToggleWindow = useCallback(() => {
    engineRef.current?.toggleWindow();
  }, []);

  const handleToggleMute = useCallback(() => {
    engineRef.current?.toggleSoundMuted();
  }, []);

  const handleCameraPreset = useCallback((preset: CameraPreset) => {
    engineRef.current?.setCameraPreset(preset);
  }, []);

  const handleLoadMusic = useCallback((file: File) => {
    void engineRef.current?.loadMusicFile(file);
  }, []);

  const handleToggleMusicPlay = useCallback(() => {
    void engineRef.current?.toggleMusicPlay();
  }, []);

  const handleMusicVolume = useCallback((volume: number) => {
    engineRef.current?.setMusicVolume(volume);
  }, []);

  const handleClearMusic = useCallback(() => {
    engineRef.current?.clearMusic();
  }, []);

  const handleRetry = useCallback(() => {
    setErrorMessage(null);
    setLoadPercent(4);
    setLoadStage('Повторная загрузка…');
    engineRef.current?.retryLoad();
  }, []);

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-[#050609]">
      {/* Isolated empty WebGL container kept strictly separate from React HUD siblings */}
      <div
        ref={mountRef}
        className="canvas-viewport absolute inset-0 h-full w-full"
        aria-label="Интерактивный 3D-салон Mercedes-Benz E-Class W212"
      />

      {isReady && !errorMessage && (
        <CockpitHud
          state={cockpitState}
          onToggleIgnition={handleToggleIgnition}
          onWeatherChange={handleWeatherChange}
          onStopAll={handleStopAll}
          onPressSgu={handlePressSgu}
          onReleaseSgu={handleReleaseSgu}
          onPnevm={handlePnevm}
          onStrobe={handleStrobe}
          onToggleHighBeam={handleToggleHighBeam}
          onGas={handleGas}
          onToggleWindow={handleToggleWindow}
          onToggleMute={handleToggleMute}
          onCameraPreset={handleCameraPreset}
          onLoadMusic={handleLoadMusic}
          onToggleMusicPlay={handleToggleMusicPlay}
          onMusicVolume={handleMusicVolume}
          onClearMusic={handleClearMusic}
        />
      )}

      {/* Initial loading curtain styled in obsidian + crisp lavender-white progress bar */}
      {!isReady && !errorMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-30 flex flex-col items-center justify-center bg-[#050609] px-6 text-center"
        >
          <p className="text-lg font-extrabold tracking-tight text-white sm:text-xl">
            CHE <span className="text-[#ef4444]">K13</span>
          </p>
          <p className="mt-1 text-sm font-medium text-[#b9c2d4]">Mercedes-Benz E-Class W212</p>
          <div className="mt-5 h-[3px] w-56 overflow-hidden rounded-full bg-[#222a3f] sm:w-64">
            <div
              className="h-full origin-left bg-[#e8ecff] transition-transform duration-150 ease-out"
              style={{ transform: `scaleX(${Math.max(0.03, loadPercent / 100)})` }}
            />
          </div>
          <div className="mt-3 flex items-center gap-2 text-xs text-[#9aa5bd]">
            <span>{loadStage}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-[#e8ecff]">{loadPercent}%</span>
          </div>
        </div>
      )}

      {/* Network or WebGL error fallback */}
      {errorMessage && (
        <div
          role="alert"
          className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-[#050609] px-6 text-center"
        >
          <p className="text-base font-bold text-white">Mercedes-Benz E-Class W212</p>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-[#b4bcc8]">{errorMessage}</p>
          <button
            type="button"
            onClick={handleRetry}
            className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl border border-[#e8ecff] bg-[#e8ecff] px-4 text-sm font-semibold text-[#0a0d16] transition-colors hover:bg-white"
          >
            <RotateCw className="h-4 w-4" />
            <span>Повторить</span>
          </button>
        </div>
      )}
    </main>
  );
}
