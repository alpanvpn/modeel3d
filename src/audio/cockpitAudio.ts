import {
  CockpitAudioSources,
  DEFAULT_AUDIO_SOURCES,
  getBridge,
  WeatherMode,
} from '../types/sgu';

function enableAmbientAudioMixing() {
  // Keep iOS/Safari & supporting mobile browsers in ambient mixing mode so external
  // background playback (e.g. Telegram, Spotify) is not paused when cabin audio wakes.
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  try {
    if (nav.audioSession && nav.audioSession.type !== 'ambient') {
      nav.audioSession.type = 'ambient';
    }
  } catch {
    // Ignore read-only or unsupported audioSession implementations.
  }
}

/**
 * Sample-only Web Audio controller for exterior night ambience/weather, Mercedes ignition
 * startup + petrol idle + exhaust rev, cabin insulation window acoustics, and an optional
 * user-uploaded music player with zero-GC bass energy tracking.
 *
 * Zero OscillatorNode synthesis is used anywhere; every built-in sound is a real CORS-enabled
 * recording hot-swappable via window.SGU_BRIDGE.setAudioSources({...}).
 */
export class CockpitAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Exterior street / weather bus shaped by door window glass position
  private ambienceFilter: BiquadFilterNode | null = null;
  private ambienceGain: GainNode | null = null;
  private trafficGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private externalSguFilter: BiquadFilterNode | null = null;

  // Real engine bus (ignition crank, warm low-end idle, throaty exhaust rev)
  private engineFilter: BiquadFilterNode | null = null;
  private engineWarmth: BiquadFilterNode | null = null;
  private enginePunch: BiquadFilterNode | null = null;
  private startGain: GainNode | null = null;
  private idleGain: GainNode | null = null;
  private revGain: GainNode | null = null;

  // Active sample source nodes
  private trafficSource: AudioBufferSourceNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private startSource: AudioBufferSourceNode | null = null;
  private idleSource: AudioBufferSourceNode | null = null;
  private revSource: AudioBufferSourceNode | null = null;

  // Decoded sample buffers & discovered energetic rev attack offsets
  private startBuffer: AudioBuffer | null = null;
  private revBuffers: AudioBuffer[] = [];
  private revCues: { bufIndex: number; offset: number }[] = [];
  private lastRevCueIndex = -1;
  private revPlayCount = 0;
  private pendingStartSound = false;
  private revStopTimer: number | null = null;

  // Optional user-loaded cabin music player (created lazily so background apps stay untouched)
  private musicEl: HTMLAudioElement | null = null;
  private musicObjectUrl: string | null = null;
  private musicSource: MediaElementAudioSourceNode | null = null;
  private musicBassFilter: BiquadFilterNode | null = null;
  private musicAirFilter: BiquadFilterNode | null = null;
  private musicGain: GainNode | null = null;
  private musicAnalyser: AnalyserNode | null = null;
  private musicBins: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(128));
  private smoothedBass = 0;
  private musicVolume = 0.7;
  private musicPlaying = false;
  private onMusicEndedCb?: () => void;

  private sources: CockpitAudioSources;
  private loadStarted = false;
  private disposed = false;

  private engineRunning = false;
  private weather: WeatherMode = 'rain';
  private windowOpen = false;
  private gasActive = false;
  private muted = false;

  constructor(initialSources?: Partial<CockpitAudioSources>, onMusicEnded?: () => void) {
    this.onMusicEndedCb = onMusicEnded;
    const bridge = getBridge();
    this.sources = {
      ...DEFAULT_AUDIO_SOURCES,
      ...bridge.audioSources,
      ...initialSources,
    };
    bridge.audioSources = { ...this.sources };
    bridge.setAudioSources = async (partial) => {
      await this.setSources(partial);
    };
    bridge.getAudioContext = () => this.ctx;
    bridge.getExteriorFilter = () => this.externalSguFilter;
  }

  public unlock() {
    if (this.disposed) return;
    enableAmbientAudioMixing();

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx({ latencyHint: 'playback' });
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 1;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Exterior night street & weather bus (quiet luxury E-Class seal; restrained when open)
      const ambFilter = ctx.createBiquadFilter();
      ambFilter.type = 'lowpass';
      ambFilter.frequency.value = this.windowOpen ? 5600 : 390;
      ambFilter.Q.value = 0.62;

      const ambGain = ctx.createGain();
      ambGain.gain.value = this.windowOpen ? 0.145 : 0.032;

      const trafficGain = ctx.createGain();
      trafficGain.gain.value = this.weather === 'rain' ? 0.44 : 0.28;
      trafficGain.connect(ambFilter);

      const windGain = ctx.createGain();
      windGain.gain.value = this.weather === 'rain' ? 0.08 : 0.24;
      windGain.connect(ambFilter);

      const rainGain = ctx.createGain();
      rainGain.gain.value = this.weather === 'rain' ? 0.72 : 0;
      rainGain.connect(ambFilter);

      ambFilter.connect(ambGain);
      ambGain.connect(master);

      this.ambienceFilter = ambFilter;
      this.ambienceGain = ambGain;
      this.trafficGain = trafficGain;
      this.windGain = windGain;
      this.rainGain = rainGain;

      // Exposed exterior insulation filter for user-supplied SGU audio routed via window.SGU_BRIDGE
      const sguFilter = ctx.createBiquadFilter();
      sguFilter.type = 'lowpass';
      sguFilter.frequency.value = this.windowOpen ? 6200 : 440;
      sguFilter.Q.value = 0.65;
      sguFilter.connect(master);
      this.externalSguFilter = sguFilter;

      // Muscular low-end warmed engine & exhaust bus shaped by the driver door window
      const engWarmth = ctx.createBiquadFilter();
      engWarmth.type = 'lowshelf';
      engWarmth.frequency.value = 105;
      engWarmth.gain.value = 6.5;

      const engPunch = ctx.createBiquadFilter();
      engPunch.type = 'peaking';
      engPunch.frequency.value = 195;
      engPunch.Q.value = 1.05;
      engPunch.gain.value = 3.2;

      const engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = this.windowOpen ? 6800 : 540;
      engFilter.Q.value = 0.72;

      engWarmth.connect(engPunch);
      engPunch.connect(engFilter);
      engFilter.connect(master);
      this.engineWarmth = engWarmth;
      this.enginePunch = engPunch;
      this.engineFilter = engFilter;

      const startGain = ctx.createGain();
      startGain.gain.value = this.windowOpen ? 0.88 : 0.56;
      startGain.connect(engWarmth);
      this.startGain = startGain;

      const idleGain = ctx.createGain();
      idleGain.gain.value = this.engineRunning ? (this.windowOpen ? 0.24 : 0.125) : 0;
      idleGain.connect(engWarmth);
      this.idleGain = idleGain;

      const revGain = ctx.createGain();
      revGain.gain.value = 0;
      revGain.connect(engWarmth);
      this.revGain = revGain;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    if (!this.loadStarted) {
      this.loadStarted = true;
      void this.loadAllBuffers();
    }
  }

  private async fetchAndDecode(url: string): Promise<AudioBuffer | null> {
    if (!url || !this.ctx || this.disposed) return null;
    try {
      const response = await fetch(url, { mode: 'cors' });
      if (!response.ok) return null;
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) return null;
      const arrayBuf = await response.arrayBuffer();
      if (this.disposed || !this.ctx || arrayBuf.byteLength < 1024) return null;
      return await this.ctx.decodeAudioData(arrayBuf.slice(0));
    } catch {
      return null;
    }
  }

  private async fetchFirstAvailable(urls: (string | undefined)[]): Promise<AudioBuffer | null> {
    for (const url of urls) {
      if (!url) continue;
      const decoded = await this.fetchAndDecode(url);
      if (decoded) return decoded;
    }
    return null;
  }

  private stopNode(node: AudioBufferSourceNode | null) {
    if (!node) return;
    try {
      node.stop();
      node.disconnect();
    } catch {
      // Ignore already ended buffer node.
    }
  }

  private startLoop(
    buffer: AudioBuffer,
    destination: AudioNode,
    existing: AudioBufferSourceNode | null,
    options?: { loopStart?: number; loopEnd?: number; playbackRate?: number },
  ): AudioBufferSourceNode | null {
    if (!this.ctx || this.disposed) return null;
    this.stopNode(existing);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const startAt =
      options?.loopStart !== undefined && options.loopStart < buffer.duration - 0.8
        ? options.loopStart
        : 0;
    if (startAt > 0) src.loopStart = startAt;
    if (
      options?.loopEnd !== undefined &&
      options.loopEnd > startAt + 0.8 &&
      options.loopEnd < buffer.duration
    ) {
      src.loopEnd = options.loopEnd;
    }
    if (options?.playbackRate !== undefined) {
      src.playbackRate.value = options.playbackRate;
    }
    src.connect(destination);
    src.start(0, startAt);
    return src;
  }

  private async loadAllBuffers() {
    await Promise.all([
      this.loadSlot('cityAmbience'),
      this.loadSlot('cityWind'),
      this.loadSlot('cityRain'),
      this.loadSlot('engineStart'),
      this.loadSlot('engineIdle'),
      this.loadSlot('engineRev'),
    ]);
  }

  private async loadSlot(
    key: 'cityAmbience' | 'cityWind' | 'cityRain' | 'engineStart' | 'engineIdle' | 'engineRev',
  ) {
    if (!this.ctx || this.disposed) return;

    if (key === 'cityAmbience' && this.trafficGain) {
      const buf = await this.fetchAndDecode(this.sources.cityAmbience);
      if (buf && this.trafficGain && !this.disposed) {
        this.trafficSource = this.startLoop(buf, this.trafficGain, this.trafficSource);
      }
    } else if (key === 'cityWind' && this.windGain && this.sources.cityWind) {
      const buf = await this.fetchAndDecode(this.sources.cityWind);
      if (buf && this.windGain && !this.disposed) {
        this.windSource = this.startLoop(buf, this.windGain, this.windSource);
      }
    } else if (key === 'cityRain' && this.rainGain) {
      const buf = await this.fetchAndDecode(this.sources.cityRain);
      if (buf && this.rainGain && !this.disposed) {
        this.rainSource = this.startLoop(buf, this.rainGain, this.rainSource);
      }
    } else if (key === 'engineStart') {
      const buf = await this.fetchFirstAvailable([
        this.sources.engineStart,
        this.sources.engineStartFallback,
      ]);
      if (buf && !this.disposed) {
        this.startBuffer = buf;
        if (this.pendingStartSound && this.engineRunning) {
          this.pendingStartSound = false;
          this.playStartOnce();
        }
      }
    } else if (key === 'engineIdle' && this.idleGain) {
      const buf = await this.fetchFirstAvailable([
        this.sources.engineIdle,
        this.sources.engineIdleFallback,
      ]);
      if (buf && this.idleGain && !this.disposed) {
        // Skip the initial starter segment on multi-second ignition+idle recordings
        const isLongIgnitionClip = buf.duration >= 7.5;
        this.idleSource = this.startLoop(buf, this.idleGain, this.idleSource, {
          loopStart: isLongIgnitionClip ? 3.8 : 0.25,
          loopEnd: isLongIgnitionClip ? Math.min(buf.duration - 0.35, 8.8) : buf.duration - 0.15,
          playbackRate: 0.82,
        });
      }
    } else if (key === 'engineRev') {
      const candidates = [
        this.sources.engineRev,
        this.sources.engineRevFallback,
        this.sources.engineRevFallbackWav,
      ];
      const loaded: AudioBuffer[] = [];
      for (const url of candidates) {
        if (!url) continue;
        const decoded = await this.fetchAndDecode(url);
        if (decoded && !this.disposed) {
          loaded.push(decoded);
          // Load up to 2 valid exhaust recordings so throttle hits stay varied across clips too
          if (loaded.length >= 2) break;
        }
      }
      if (loaded.length > 0 && !this.disposed) {
        this.revBuffers = loaded;
        this.rebuildRevCues();
        if (this.gasActive && this.engineRunning) {
          this.beginRevPlayback();
        }
      }
    }
  }

  private extractPeakOffsets(buffer: AudioBuffer, maxCues: number): number[] {
    const sr = buffer.sampleRate;
    const dur = buffer.duration;
    if (dur <= 2.2) return [0];

    const data = buffer.getChannelData(0);
    const winSamples = Math.max(1, Math.floor(sr * 0.14));
    const endLimit = Math.floor(Math.max(0.5, dur - 0.9) * sr);
    const energies: { t: number; rms: number }[] = [];
    let peakRms = 0;

    for (let pos = 0; pos + winSamples < endLimit; pos += winSamples) {
      let sum = 0;
      // Stride by 4 samples for instant zero-lag peak detection on smartphones
      for (let i = 0; i < winSamples; i += 4) {
        const s = data[pos + i];
        sum += s * s;
      }
      const rms = Math.sqrt(sum / (winSamples * 0.25));
      if (rms > peakRms) peakRms = rms;
      energies.push({ t: pos / sr, rms });
    }

    if (peakRms < 0.005) return [0];
    energies.sort((a, b) => b.rms - a.rms);

    const chosen: number[] = [];
    const minSpacing = Math.max(1.15, Math.min(2.1, dur / (maxCues + 1)));
    for (const item of energies) {
      if (item.rms < peakRms * 0.42) break;
      const cue = Math.max(0, item.t - 0.14);
      if (chosen.every((prev) => Math.abs(prev - cue) >= minSpacing)) {
        chosen.push(cue);
        if (chosen.length >= maxCues) break;
      }
    }

    if (chosen.length === 0) chosen.push(dur > 4.5 ? 0.55 : 0);
    return chosen.sort((a, b) => a - b);
  }

  private rebuildRevCues() {
    const cues: { bufIndex: number; offset: number }[] = [];
    this.revBuffers.forEach((buf, bufIndex) => {
      const offsets = this.extractPeakOffsets(buf, bufIndex === 0 ? 5 : 3);
      for (const offset of offsets) {
        cues.push({ bufIndex, offset });
      }
    });
    this.revCues = cues.length > 0 ? cues : [{ bufIndex: 0, offset: 0 }];
    this.lastRevCueIndex = -1;
  }

  public async setSources(partial: Partial<CockpitAudioSources>) {
    this.sources = { ...this.sources, ...partial };
    getBridge().audioSources = { ...this.sources };
    if (!this.ctx || !this.loadStarted) return;

    const tasks: Promise<void>[] = [];
    if (partial.cityAmbience !== undefined) tasks.push(this.loadSlot('cityAmbience'));
    if (partial.cityWind !== undefined) tasks.push(this.loadSlot('cityWind'));
    if (partial.cityRain !== undefined) tasks.push(this.loadSlot('cityRain'));
    if (partial.engineStart !== undefined || partial.engineStartFallback !== undefined) {
      tasks.push(this.loadSlot('engineStart'));
    }
    if (partial.engineIdle !== undefined || partial.engineIdleFallback !== undefined) {
      tasks.push(this.loadSlot('engineIdle'));
    }
    if (
      partial.engineRev !== undefined ||
      partial.engineRevFallback !== undefined ||
      partial.engineRevFallbackWav !== undefined
    ) {
      tasks.push(this.loadSlot('engineRev'));
    }
    await Promise.all(tasks);
  }

  private playStartOnce() {
    if (!this.ctx || !this.startGain || !this.startBuffer) return;
    this.stopNode(this.startSource);
    const src = this.ctx.createBufferSource();
    src.buffer = this.startBuffer;
    src.loop = false;
    src.playbackRate.value = 0.94;
    src.connect(this.startGain);
    const now = this.ctx.currentTime;
    const playDur = Math.min(this.startBuffer.duration, 3.1);
    this.startGain.gain.cancelScheduledValues(now);
    this.startGain.gain.setValueAtTime(this.windowOpen ? 0.92 : 0.62, now);
    this.startGain.gain.setTargetAtTime(0.0001, now + Math.max(0.9, playDur - 0.55), 0.24);
    src.start(now, 0, playDur);
    src.onended = () => {
      if (this.startSource === src) this.startSource = null;
    };
    this.startSource = src;
  }

  public setEngineRunning(running: boolean) {
    if (this.engineRunning === running) return;
    this.engineRunning = running;

    if (running) {
      this.unlock();
      if (this.startBuffer) {
        this.pendingStartSound = false;
        this.playStartOnce();
      } else {
        this.pendingStartSound = true;
      }
      if (this.ctx && this.idleGain) {
        const now = this.ctx.currentTime;
        const targetIdle = this.windowOpen ? 0.24 : 0.125;
        this.idleGain.gain.cancelScheduledValues(now);
        this.idleGain.gain.setValueAtTime(this.idleGain.gain.value, now);
        this.idleGain.gain.setTargetAtTime(targetIdle, now + 0.55, 0.34);
      }
    } else {
      this.pendingStartSound = false;
      this.setGasActive(false);
      this.stopNode(this.startSource);
      this.startSource = null;
      if (this.ctx && this.idleGain) {
        const now = this.ctx.currentTime;
        this.idleGain.gain.cancelScheduledValues(now);
        this.idleGain.gain.setValueAtTime(this.idleGain.gain.value, now);
        this.idleGain.gain.setTargetAtTime(0, now, 0.14);
      }
    }
  }

  public setWeather(weather: WeatherMode) {
    this.weather = weather;
    if (!this.ctx || !this.rainGain || !this.trafficGain || !this.windGain) return;
    const now = this.ctx.currentTime;
    const isRain = weather === 'rain';
    // Strictly silent rain channel in clear weather so only soft calm night ambience remains
    this.rainGain.gain.setTargetAtTime(isRain ? 0.72 : 0, now, 0.22);
    this.trafficGain.gain.setTargetAtTime(isRain ? 0.44 : 0.28, now, 0.28);
    this.windGain.gain.setTargetAtTime(isRain ? 0.08 : 0.24, now, 0.28);
  }

  private updateMusicAcoustics() {
    if (!this.ctx || !this.musicBassFilter || !this.musicAirFilter || !this.musicGain) return;
    const now = this.ctx.currentTime;
    const vol = this.musicVolume;
    // Closed cabin creates tighter sub-bass pressure; open window vents low end slightly
    const loudnessCurve = Math.max(0, (vol - 0.25) / 0.75);
    const maxBassDb = this.windowOpen ? 5.8 : 11.2;
    const bassDb = 1.0 + loudnessCurve * maxBassDb;
    this.musicBassFilter.gain.setTargetAtTime(bassDb, now, 0.14);
    this.musicAirFilter.frequency.setTargetAtTime(this.windowOpen ? 12800 : 16800, now, 0.14);
    this.musicGain.gain.setTargetAtTime(vol * (this.windowOpen ? 0.94 : 1.08), now, 0.06);
  }

  public setWindowOpen(open: boolean) {
    this.windowOpen = open;
    this.updateMusicAcoustics();
    if (
      !this.ctx ||
      !this.ambienceFilter ||
      !this.ambienceGain ||
      !this.engineFilter ||
      !this.idleGain ||
      !this.externalSguFilter
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    this.ambienceFilter.frequency.setTargetAtTime(open ? 5600 : 390, now, 0.16);
    this.ambienceGain.gain.setTargetAtTime(open ? 0.145 : 0.032, now, 0.16);
    this.externalSguFilter.frequency.setTargetAtTime(open ? 6200 : 440, now, 0.16);
    this.engineFilter.frequency.setTargetAtTime(open ? 6800 : 520, now, 0.16);

    if (this.engineRunning) {
      this.idleGain.gain.setTargetAtTime(open ? 0.24 : 0.125, now, 0.16);
    }
    if (this.gasActive && this.engineRunning && this.revGain) {
      this.revGain.gain.setTargetAtTime(open ? 0.96 : 0.56, now, 0.1);
    }
  }

  private beginRevPlayback() {
    if (!this.ctx || !this.revGain || this.revBuffers.length === 0 || !this.engineRunning) return;
    if (this.revStopTimer !== null) {
      window.clearTimeout(this.revStopTimer);
      this.revStopTimer = null;
    }
    this.stopNode(this.revSource);

    // Pick a distinct rev cue from the detected exhaust transients (never repeat the previous start twice)
    let cueIdx = 0;
    if (this.revCues.length > 1) {
      let candidate = Math.floor(Math.random() * this.revCues.length);
      if (candidate === this.lastRevCueIndex) {
        candidate = (candidate + 1 + (this.revPlayCount % (this.revCues.length - 1))) % this.revCues.length;
      }
      cueIdx = candidate;
    }
    this.lastRevCueIndex = cueIdx;
    this.revPlayCount += 1;

    const cue = this.revCues[cueIdx] ?? { bufIndex: 0, offset: 0 };
    const buf = this.revBuffers[cue.bufIndex] ?? this.revBuffers[0];

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const jitter = (Math.random() - 0.5) * 0.12;
    const startOffset = Math.max(0, Math.min(Math.max(0, buf.duration - 0.75), cue.offset + jitter));
    if (buf.duration > 3.2) {
      src.loopStart = Math.min(startOffset, Math.max(0, buf.duration - 1.6));
      src.loopEnd = Math.min(buf.duration - 0.1, src.loopStart + Math.min(5.8, buf.duration * 0.65));
    }

    // Subtle per-blip pitch contour: crisp throttle surge rising from slightly deeper bite
    const baseRate = 0.93 + Math.random() * 0.12;
    const now = this.ctx.currentTime;
    src.playbackRate.setValueAtTime(baseRate * 0.9, now);
    src.playbackRate.exponentialRampToValueAtTime(baseRate * 1.07, now + 0.26);

    src.connect(this.revGain);
    src.start(now, startOffset);
    this.revSource = src;

    if (this.enginePunch) {
      this.enginePunch.frequency.setTargetAtTime(175 + Math.random() * 55, now, 0.08);
    }

    this.revGain.gain.cancelScheduledValues(now);
    this.revGain.gain.setValueAtTime(Math.max(0.0001, this.revGain.gain.value), now);
    this.revGain.gain.setTargetAtTime(this.windowOpen ? 0.96 : 0.58, now, 0.055);
  }

  public setGasActive(active: boolean) {
    const allowed = active && this.engineRunning;
    if (this.gasActive === allowed) return;
    this.gasActive = allowed;

    if (allowed) {
      this.unlock();
      if (this.revBuffers.length > 0) {
        this.beginRevPlayback();
      }
    } else if (this.ctx && this.revGain) {
      const now = this.ctx.currentTime;
      const activeNode = this.revSource;
      if (activeNode) {
        // Gentle pitch drop on throttle lift-off lets overrun burbles relax naturally
        const curRate = Math.max(0.75, activeNode.playbackRate.value);
        activeNode.playbackRate.cancelScheduledValues(now);
        activeNode.playbackRate.setValueAtTime(curRate, now);
        activeNode.playbackRate.setTargetAtTime(curRate * 0.84, now, 0.24);
      }
      this.revGain.gain.cancelScheduledValues(now);
      this.revGain.gain.setValueAtTime(this.revGain.gain.value, now);
      this.revGain.gain.setTargetAtTime(0.0001, now, 0.32);
      if (activeNode) {
        if (this.revStopTimer !== null) window.clearTimeout(this.revStopTimer);
        this.revStopTimer = window.setTimeout(() => {
          this.revStopTimer = null;
          if (!this.gasActive && this.revSource === activeNode) {
            this.stopNode(activeNode);
            this.revSource = null;
          }
        }, 1020);
      }
    }
  }

  public syncRpm(rpmNormalized: number) {
    if (!this.ctx || !this.idleSource || !this.engineRunning) return;
    const targetRate = 0.76 + Math.max(0, Math.min(1, rpmNormalized)) * 0.72;
    this.idleSource.playbackRate.setTargetAtTime(targetRate, this.ctx.currentTime, 0.08);
  }

  // -------------------------------------------------------------------------
  // Custom local cabin music player (lazy creation to avoid seizing audio focus)
  // -------------------------------------------------------------------------
  private ensureMusicGraph() {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    if (!this.musicEl) {
      const el = document.createElement('audio');
      el.loop = true;
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      el.addEventListener('ended', () => {
        this.musicPlaying = false;
        this.onMusicEndedCb?.();
      });
      this.musicEl = el;

      const src = this.ctx.createMediaElementSource(el);
      const bass = this.ctx.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = 78;
      bass.gain.value = 4;

      const air = this.ctx.createBiquadFilter();
      air.type = 'lowpass';
      air.frequency.value = this.windowOpen ? 12800 : 16800;
      air.Q.value = 0.5;

      const gain = this.ctx.createGain();
      gain.gain.value = this.musicVolume;

      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.62;

      src.connect(bass);
      bass.connect(air);
      air.connect(gain);
      gain.connect(analyser);
      analyser.connect(this.masterGain);

      this.musicSource = src;
      this.musicBassFilter = bass;
      this.musicAirFilter = air;
      this.musicGain = gain;
      this.musicAnalyser = analyser;
      this.musicBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.updateMusicAcoustics();
    }
  }

  public async loadMusicFile(file: File): Promise<boolean> {
    if (this.disposed) return false;
    this.ensureMusicGraph();
    if (!this.musicEl) return false;

    if (this.musicObjectUrl) {
      URL.revokeObjectURL(this.musicObjectUrl);
    }
    const url = URL.createObjectURL(file);
    this.musicObjectUrl = url;
    this.musicEl.src = url;
    this.musicEl.currentTime = 0;

    try {
      await this.musicEl.play();
      this.musicPlaying = true;
      return true;
    } catch {
      this.musicPlaying = false;
      return false;
    }
  }

  public async toggleMusicPlay(): Promise<boolean> {
    if (!this.musicEl || !this.musicObjectUrl) return false;
    this.unlock();
    if (this.musicEl.paused) {
      try {
        await this.musicEl.play();
        this.musicPlaying = true;
      } catch {
        this.musicPlaying = false;
      }
    } else {
      this.musicEl.pause();
      this.musicPlaying = false;
      this.smoothedBass = 0;
    }
    return this.musicPlaying;
  }

  public setMusicVolume(volume: number) {
    this.musicVolume = Math.max(0, Math.min(1, volume));
    this.updateMusicAcoustics();
  }

  public clearMusic() {
    if (this.musicEl) {
      this.musicEl.pause();
      this.musicEl.removeAttribute('src');
      this.musicEl.load();
    }
    if (this.musicObjectUrl) {
      URL.revokeObjectURL(this.musicObjectUrl);
      this.musicObjectUrl = null;
    }
    this.musicPlaying = false;
    this.smoothedBass = 0;
  }

  /**
   * Returns normalized sub-bass energy (0..1) from ~40–150 Hz with zero heap allocations.
   */
  public getBassEnergy(): number {
    if (!this.musicPlaying || !this.musicAnalyser || this.muted || this.musicVolume < 0.08) {
      this.smoothedBass *= 0.8;
      return this.smoothedBass < 0.005 ? 0 : this.smoothedBass;
    }
    this.musicAnalyser.getByteFrequencyData(this.musicBins);
    // For 44.1/48kHz & fftSize 256, each bin is ~172–187Hz wide; bins 0..2 capture deep kick & sub-bass
    const raw = (this.musicBins[0] * 0.55 + this.musicBins[1] * 0.35 + this.musicBins[2] * 0.1) / 255;
    // Emphasize actual bass hits above steady noise floor
    const punch = Math.max(0, (raw - 0.36) / 0.64);
    const weighted = punch * punch * Math.pow(this.musicVolume, 1.45);
    this.smoothedBass = weighted > this.smoothedBass
      ? this.smoothedBass + (weighted - this.smoothedBass) * 0.62
      : this.smoothedBass * 0.82;
    return this.smoothedBass;
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.08);
    }
  }

  public dispose() {
    this.disposed = true;
    if (this.revStopTimer !== null) {
      window.clearTimeout(this.revStopTimer);
      this.revStopTimer = null;
    }
    this.stopNode(this.trafficSource);
    this.stopNode(this.windSource);
    this.stopNode(this.rainSource);
    this.stopNode(this.startSource);
    this.stopNode(this.idleSource);
    this.stopNode(this.revSource);
    this.trafficSource = null;
    this.windSource = null;
    this.rainSource = null;
    this.startSource = null;
    this.idleSource = null;
    this.revSource = null;

    this.clearMusic();
    this.musicSource?.disconnect();
    this.musicSource = null;
    this.musicEl = null;

    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
