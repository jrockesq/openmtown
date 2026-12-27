import { PropKind, SurfaceType } from '../types';

/**
 * Pure procedural Web Audio SFX engine (ZERO music, zero external audio assets).
 * All buses feed masterGain so the `M` mute toggle silences everything cleanly.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;

  // 1. Layered engine hum (low purr + soft harmonic buzz)
  private engineSubOsc: OscillatorNode | null = null;
  private engineBuzzOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // 2. Tire screech / skid (high-Q filtered white noise)
  private skidGain: GainNode | null = null;
  private skidFilter: BiquadFilterNode | null = null;

  // 3. Gravel / grass off-road rumble
  private offRoadGain: GainNode | null = null;
  private offRoadFilter: BiquadFilterNode | null = null;

  // 4. Dual-tone car horn
  private hornGain: GainNode | null = null;
  private hornOsc1: OscillatorNode | null = null;
  private hornOsc2: OscillatorNode | null = null;

  // 5. Police siren
  private sirenOsc: OscillatorNode | null = null;
  private sirenGain: GainNode | null = null;
  private sirenPhase = 0;

  private noiseBuffer: AudioBuffer | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.48;
      this.masterGain.connect(this.ctx.destination);

      this.createNoiseBuffer();
      this.createEngine();
      this.createTireScreech();
      this.createOffRoadRumble();
      this.createHorn();
      this.createSiren();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private createNoiseBuffer(): void {
    if (!this.ctx) return;
    const len = this.ctx.sampleRate * 1.0;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  private createEngine(): void {
    if (!this.ctx || !this.masterGain) return;
    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 175;
    this.engineFilter.Q.value = 1.4;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;

    this.engineSubOsc = this.ctx.createOscillator();
    this.engineSubOsc.type = 'triangle';
    this.engineSubOsc.frequency.value = 44;

    this.engineBuzzOsc = this.ctx.createOscillator();
    this.engineBuzzOsc.type = 'sawtooth';
    this.engineBuzzOsc.frequency.value = 88;

    const buzzMix = this.ctx.createGain();
    buzzMix.gain.value = 0.42;

    this.engineSubOsc.connect(this.engineFilter);
    this.engineBuzzOsc.connect(buzzMix);
    buzzMix.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);

    this.engineSubOsc.start();
    this.engineBuzzOsc.start();
  }

  private createTireScreech(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    this.skidFilter = this.ctx.createBiquadFilter();
    this.skidFilter.type = 'bandpass';
    this.skidFilter.frequency.value = 1950;
    this.skidFilter.Q.value = 9.0;

    this.skidGain = this.ctx.createGain();
    this.skidGain.gain.value = 0;

    src.connect(this.skidFilter);
    this.skidFilter.connect(this.skidGain);
    this.skidGain.connect(this.masterGain);
    src.start();
  }

  private createOffRoadRumble(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    this.offRoadFilter = this.ctx.createBiquadFilter();
    this.offRoadFilter.type = 'lowpass';
    this.offRoadFilter.frequency.value = 260;
    this.offRoadFilter.Q.value = 0.9;

    this.offRoadGain = this.ctx.createGain();
    this.offRoadGain.gain.value = 0;

    src.connect(this.offRoadFilter);
    this.offRoadFilter.connect(this.offRoadGain);
    this.offRoadGain.connect(this.masterGain);
    src.start();
  }

  private createHorn(): void {
    if (!this.ctx || !this.masterGain) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1150;

    this.hornGain = this.ctx.createGain();
    this.hornGain.gain.value = 0;

    // Classic American dual-tone car horn
    this.hornOsc1 = this.ctx.createOscillator();
    this.hornOsc1.type = 'sawtooth';
    this.hornOsc1.frequency.value = 415;

    this.hornOsc2 = this.ctx.createOscillator();
    this.hornOsc2.type = 'sawtooth';
    this.hornOsc2.frequency.value = 523;

    this.hornOsc1.connect(filter);
    this.hornOsc2.connect(filter);
    filter.connect(this.hornGain);
    this.hornGain.connect(this.masterGain);

    this.hornOsc1.start();
    this.hornOsc2.start();
  }

  private createSiren(): void {
    if (!this.ctx || !this.masterGain) return;
    this.sirenOsc = this.ctx.createOscillator();
    this.sirenOsc.type = 'triangle';
    this.sirenOsc.frequency.value = 660;

    this.sirenGain = this.ctx.createGain();
    this.sirenGain.gain.value = 0;

    this.sirenOsc.connect(this.sirenGain);
    this.sirenGain.connect(this.masterGain);
    this.sirenOsc.start();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.48, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  }

  public updateEngine(speedMph: number, throttleAmount: number, active: boolean): void {
    if (!this.ctx || !this.engineSubOsc || !this.engineBuzzOsc || !this.engineFilter || !this.engineGain) return;
    const now = this.ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }
    const norm = Math.min(1, speedMph / 62);
    const load = Math.max(0, Math.min(1, throttleAmount));
    // Subtle simulated gear step feel across town/highway speed bands
    const gearMod = norm < 0.28 ? norm / 0.28 : norm < 0.58 ? 0.3 + (norm - 0.28) / 0.42 : 0.42 + (norm - 0.58) / 0.58;
    const baseFreq = 42 + gearMod * 72 + load * 16;

    this.engineSubOsc.frequency.setTargetAtTime(baseFreq, now, 0.06);
    this.engineBuzzOsc.frequency.setTargetAtTime(baseFreq * 1.99, now, 0.06);
    this.engineFilter.frequency.setTargetAtTime(160 + gearMod * 360 + load * 260, now, 0.06);
    this.engineGain.gain.setTargetAtTime(0.055 + norm * 0.06 + load * 0.032, now, 0.06);
  }

  public updateTireScreech(intensity: number): void {
    if (!this.ctx || !this.skidGain || !this.skidFilter) return;
    const now = this.ctx.currentTime;
    const c = Math.max(0, Math.min(1, intensity));
    if (c < 0.03) {
      this.skidGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }
    this.skidFilter.frequency.setTargetAtTime(1750 + c * 520, now, 0.04);
    this.skidGain.gain.setTargetAtTime(0.04 + c * 0.14, now, 0.04);
  }

  public updateOffRoadRumble(surface: SurfaceType, speedMph: number): void {
    if (!this.ctx || !this.offRoadGain || !this.offRoadFilter) return;
    const now = this.ctx.currentTime;
    if (surface === 'asphalt' || speedMph < 1.2) {
      this.offRoadGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }
    const isGrass = surface === 'grass';
    const norm = Math.min(1, speedMph / (isGrass ? 14 : 38));
    this.offRoadFilter.frequency.setTargetAtTime(isGrass ? 210 + norm * 140 : 480 + norm * 320, now, 0.06);
    this.offRoadGain.gain.setTargetAtTime((isGrass ? 0.06 : 0.028) + norm * (isGrass ? 0.15 : 0.07), now, 0.06);
  }

  public updateHorn(active: boolean): void {
    if (!this.ctx || !this.hornGain) return;
    const now = this.ctx.currentTime;
    this.hornGain.gain.setTargetAtTime(active ? 0.14 : 0, now, active ? 0.015 : 0.04);
  }

  public updateSiren(dt: number, active: boolean, nearestDist: number): void {
    if (!this.ctx || !this.sirenOsc || !this.sirenGain) return;
    const now = this.ctx.currentTime;
    if (!active) {
      this.sirenGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }
    this.sirenPhase += dt * 4.8;
    const sweep = 0.5 + 0.5 * Math.sin(this.sirenPhase);
    const freq = 590 + sweep * 460;
    const atten = Math.max(0.18, Math.min(1, 1 - nearestDist / 140));
    this.sirenOsc.frequency.setTargetAtTime(freq, now, 0.03);
    this.sirenGain.gain.setTargetAtTime(0.11 * atten, now, 0.05);
  }

  /** Rhythmic relay tick-tock click for turn signals */
  public playBlinkerClick(isOn = true): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(isOn ? 980 : 740, now);
    g.gain.setValueAtTime(isOn ? 0.042 : 0.028, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.024);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.028);
  }

  public playCrossingBell(distance: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const atten = Math.max(0, Math.min(1, 1 - distance / 110));
    if (atten <= 0.04) return;
    const now = this.ctx.currentTime;
    for (const [f, amp] of [[1460, 0.14], [2190, 0.09], [3120, 0.05]] as const) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = f === 1460 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, now);
      g.gain.setValueAtTime(amp * atten, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.32);
    }
  }

  /** Rich 3-partial locomotive air horn with subtle distant-to-near Doppler glide */
  public playTrainHorn(distance: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const atten = Math.max(0.18, Math.min(1, 1 - distance / 240));
    const now = this.ctx.currentTime;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(560, now);
    filter.frequency.linearRampToValueAtTime(420, now + 1.5);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24 * atten, now + 0.14);
    g.gain.setValueAtTime(0.22 * atten, now + 1.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.6);

    for (const base of [142, 178, 212]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(base * 1.04, now);
      o.frequency.linearRampToValueAtTime(base * 0.94, now + 1.55); // Doppler drop
      o.connect(filter);
      o.start(now);
      o.stop(now + 1.65);
    }
    filter.connect(g);
    g.connect(this.masterGain);
  }

  public playCowBump(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    this.playImpact(0.7, false);

    // Springy boing
    const boing = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    boing.type = 'sine';
    boing.frequency.setValueAtTime(160, now + 0.02);
    boing.frequency.exponentialRampToValueAtTime(440, now + 0.14);
    boing.frequency.exponentialRampToValueAtTime(250, now + 0.34);
    bg.gain.setValueAtTime(0.22, now + 0.02);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    boing.connect(bg);
    bg.connect(this.masterGain);
    boing.start(now + 0.02);
    boing.stop(now + 0.4);

    // Comical formant-swept MOO!
    const moo = this.ctx.createOscillator();
    const mf = this.ctx.createBiquadFilter();
    const mg = this.ctx.createGain();
    moo.type = 'sawtooth';
    moo.frequency.setValueAtTime(150, now + 0.08);
    moo.frequency.linearRampToValueAtTime(182, now + 0.24);
    moo.frequency.exponentialRampToValueAtTime(112, now + 0.66);
    mf.type = 'lowpass';
    mf.frequency.setValueAtTime(380, now + 0.08);
    mf.frequency.linearRampToValueAtTime(520, now + 0.26);
    mf.frequency.exponentialRampToValueAtTime(280, now + 0.66);
    mf.Q.value = 3.2;
    mg.gain.setValueAtTime(0.001, now + 0.08);
    mg.gain.linearRampToValueAtTime(0.24, now + 0.16);
    mg.gain.setValueAtTime(0.2, now + 0.46);
    mg.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    moo.connect(mf);
    mf.connect(mg);
    mg.connect(this.masterGain);
    moo.start(now + 0.08);
    moo.stop(now + 0.72);
  }

  public playPropHit(kind: PropKind): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    if (kind === 'sign' || kind === 'lamp') {
      // Hollow metallic clang + delayed secondary clatter bounce
      const triggerClang = (tOffset: number, gain: number, pitchScale: number) => {
        if (!this.ctx || !this.masterGain) return;
        const t = now + tOffset;
        const o1 = this.ctx.createOscillator();
        const o2 = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o1.type = 'triangle';
        o2.type = 'sine';
        o1.frequency.setValueAtTime((kind === 'lamp' ? 430 : 590) * pitchScale, t);
        o1.frequency.exponentialRampToValueAtTime((kind === 'lamp' ? 270 : 380) * pitchScale, t + 0.24);
        o2.frequency.setValueAtTime((kind === 'lamp' ? 760 : 960) * pitchScale, t);
        o2.frequency.exponentialRampToValueAtTime((kind === 'lamp' ? 500 : 680) * pitchScale, t + 0.28);
        g.gain.setValueAtTime(gain, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        o1.connect(g);
        o2.connect(g);
        g.connect(this.masterGain);
        o1.start(t);
        o2.start(t);
        o1.stop(t + 0.32);
        o2.stop(t + 0.32);
      };
      triggerClang(0, 0.22, 1.0);
      triggerClang(0.14, 0.1, 1.12);
      this.playImpact(0.38, true);
    } else if (kind === 'fence') {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(210, now);
      o.frequency.exponentialRampToValueAtTime(75, now + 0.14);
      g.gain.setValueAtTime(0.14, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      o.connect(g);
      g.connect(this.masterGain);
      o.start(now);
      o.stop(now + 0.18);
      this.playImpact(0.45, false);
    } else {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(340, now);
      o.frequency.exponentialRampToValueAtTime(140, now + 0.11);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      o.connect(g);
      g.connect(this.masterGain);
      o.start(now);
      o.stop(now + 0.14);
    }
  }

  public playPedStopAlarm(): void {
    this.playNotes([880, 620, 880], 0.09, 0.18, 'sawtooth', 0.18);
  }

  public playCitationStamp(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(165, now);
    o.frequency.exponentialRampToValueAtTime(44, now + 0.15);
    g.gain.setValueAtTime(0.38, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    o.connect(g);
    g.connect(this.masterGain);
    o.start(now);
    o.stop(now + 0.19);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 1450;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.18, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      src.connect(f);
      f.connect(ng);
      ng.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.095);
    }
  }

  public playPickupChime(): void {
    this.playNotes([523.25, 659.25], 0.11, 0.24, 'triangle', 0.2);
  }

  public playDropoffChime(): void {
    this.playNotes([523.25, 659.25, 783.99, 1046.5], 0.09, 0.34, 'triangle', 0.22);
  }

  /** Bright metallic twin-ping bicycle bell */
  public playBikeBell(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const ring = (offset: number) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + offset;
      for (const [freq, type, vol] of [
        [2240, 'sine', 0.14],
        [3380, 'triangle', 0.07],
      ] as const) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(vol, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.3);
      }
    };
    ring(0);
    ring(0.11);
  }

  /** Crisp upward pop for bike bunny hop / foot jump */
  public playBunnyHop(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(170, now);
    osc.frequency.exponentialRampToValueAtTime(360, now + 0.11);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playTicketBuzzer(): void {
    this.playNotes([220, 175], 0.14, 0.28, 'sawtooth', 0.14);
  }

  public playImpact(intensity = 0.6, metallic = true): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const clamped = Math.max(0.2, Math.min(1, intensity));
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    g.gain.setValueAtTime(0.32 * clamped, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.22);

    if (metallic) {
      const mOsc = this.ctx.createOscillator();
      const mg = this.ctx.createGain();
      mOsc.type = 'square';
      mOsc.frequency.setValueAtTime(280 + Math.random() * 60, now);
      mOsc.frequency.exponentialRampToValueAtTime(140, now + 0.1);
      mg.gain.setValueAtTime(0.07 * clamped, now);
      mg.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      mOsc.connect(mg);
      mg.connect(this.masterGain);
      mOsc.start(now);
      mOsc.stop(now + 0.12);
    }

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = (metallic ? 850 : 520) + clamped * 650;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.22 * clamped, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      src.connect(filter);
      filter.connect(ng);
      ng.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.19);
    }
  }

  private playNotes(
    freqs: number[],
    stepSec: number,
    durSec: number,
    type: OscillatorType,
    volume: number,
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    freqs.forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + i * stepSec;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(volume, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + durSec);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + durSec + 0.02);
    });
  }
}
