import { MUSIC_GENRES } from './catalog.js';

/**
 * Studio-quality Web Audio Engine for Festival Bygger:
 * - Loads real FluidSynth GM SoundFont multi-stem festival tracks (../assets/music/*.mp3)
 * - True 2D spatial audio panning & distance attenuation per active stage
 * - Synchronized 3-stem Soundcheck mixer (Drums, Bass, Melody)
 * - Natural Danish neural voice playback (../assets/voice/*.mp3) with custom Dad-voice override
 * - Rich Foley-style synthesized SFX (construction clunk, power zap, crane winch, fireworks, truck horn)
 */
export class FestivalAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.voiceBus = null;

    this.soundEnabled = true;
    this.voiceEnabled = true;
    this.musicEnabled = true;

    this.buffers = new Map();
    this.loadingPromises = new Map();

    // Live spatial genre decks: genreId -> { source, gain, panner, started }
    this.genreDecks = new Map();
    this.genreTargets = new Map();
    this.beatEnergy = 0;

    // Soundcheck isolated 3-stem playback
    this.soundcheckActive = false;
    this.soundcheckGenre = 'pop';
    this.soundcheckNodes = null;
    this.soundcheckLevels = { drums: 0.2, bass: 0.2, melody: 0.2 };

    // Voice playback control
    this.currentVoiceAudio = null;
    this.lastVoiceKey = '';
    this.lastVoiceTime = 0;
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;
      this.masterGain.connect(this.ctx.destination);

      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0.72;
      this.musicBus.connect(this.masterGain);

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 0.85;
      this.sfxBus.connect(this.masterGain);

      this.voiceBus = this.ctx.createGain();
      this.voiceBus.gain.value = 1.0;
      this.voiceBus.connect(this.masterGain);

      // Start preloading studio music in background
      this.preloadMusic();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  async loadBuffer(url) {
    if (this.buffers.has(url)) return this.buffers.get(url);
    if (this.loadingPromises.has(url)) return this.loadingPromises.get(url);

    const p = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        this.ensureContext();
        const decoded = await this.ctx.decodeAudioData(arr);
        this.buffers.set(url, decoded);
        return decoded;
      } catch {
        return null;
      }
    })();

    this.loadingPromises.set(url, p);
    return p;
  }

  async preloadMusic() {
    const tasks = [];
    for (const g of MUSIC_GENRES) {
      tasks.push(this.loadBuffer(`../assets/music/${g.id}_full.mp3`));
    }
    await Promise.all(tasks);
    this.startSpatialDecks();
  }

  startSpatialDecks() {
    if (!this.ctx) return;
    for (const g of MUSIC_GENRES) {
      if (this.genreDecks.has(g.id)) continue;
      const buf = this.buffers.get(`../assets/music/${g.id}_full.mp3`);
      if (!buf) continue;

      const source = this.ctx.createBufferSource();
      source.buffer = buf;
      source.loop = true;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.0001;

      const panner = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
      if (panner) {
        source.connect(gain);
        gain.connect(panner);
        panner.connect(this.musicBus);
      } else {
        source.connect(gain);
        gain.connect(this.musicBus);
      }

      source.start(0);
      this.genreDecks.set(g.id, { source, gain, panner, bpm: g.bpm });
    }
  }

  /**
   * Update 2D spatial music volumes & stereo pan based on active stages relative to camera center.
   * stages: [{ genre, screenDx, screenDy, distTiles, powerBoost }]
   */
  updateSpatialMusic(stages, timeSec) {
    if (!this.ctx || !this.musicBus) return;
    if (this.genreDecks.size < MUSIC_GENRES.length) {
      this.startSpatialDecks();
    }

    const active = this.soundEnabled && this.musicEnabled && !this.soundcheckActive;
    const now = this.ctx.currentTime;

    // Pick loudest stage per genre
    const best = new Map();
    if (active) {
      for (const st of stages) {
        const radius = st.coverage || 11;
        const atten = Math.max(0, 1 - st.distTiles / (radius * 1.9));
        const vol = atten * atten * (st.boost || 1.0);
        if (vol <= 0.01) continue;

        const prev = best.get(st.genre);
        if (!prev || vol > prev.vol) {
          best.set(st.genre, { vol: Math.min(0.95, vol), pan: Math.max(-0.85, Math.min(0.85, st.pan || 0)) });
        }
      }
    }

    let maxVol = 0;
    let activeBpm = 120;
    for (const g of MUSIC_GENRES) {
      const deck = this.genreDecks.get(g.id);
      if (!deck) continue;
      const target = best.get(g.id);
      const targetVol = target ? target.vol : 0.0001;
      const targetPan = target ? target.pan : 0;

      deck.gain.gain.setTargetAtTime(targetVol, now, 0.14);
      if (deck.panner) {
        deck.panner.pan.setTargetAtTime(targetPan, now, 0.12);
      }
      if (target && target.vol > maxVol) {
        maxVol = target.vol;
        activeBpm = g.bpm;
      }
    }

    // Smooth beat energy for bouncing speakers, spotlights, and dancing guests
    if (maxVol > 0.04 || this.soundcheckActive) {
      const phase = (timeSec * (activeBpm / 60)) % 1;
      this.beatEnergy = Math.pow(Math.max(0, 1 - phase * 2.8), 2) * Math.max(0.45, maxVol);
    } else {
      this.beatEnergy *= 0.9;
    }
  }

  // ---- INTERACTIVE 3-STEM SOUNDCHECK MIXER ----
  async startSoundcheck(genreId, levels) {
    this.ensureContext();
    this.stopSoundcheck();
    this.soundcheckActive = true;
    this.soundcheckGenre = genreId;
    this.soundcheckLevels = { ...levels };

    const [dBuf, bBuf, mBuf] = await Promise.all([
      this.loadBuffer(`../assets/music/${genreId}_drums.mp3`),
      this.loadBuffer(`../assets/music/${genreId}_bass.mp3`),
      this.loadBuffer(`../assets/music/${genreId}_melody.mp3`)
    ]);

    if (!this.soundcheckActive || !this.ctx) return;

    const startAt = this.ctx.currentTime + 0.05;
    const makeStem = (buf, lvl) => {
      if (!buf) return null;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = this.soundEnabled ? lvl : 0;
      src.connect(gain);
      gain.connect(this.musicBus);
      src.start(startAt);
      return { src, gain };
    };

    this.soundcheckNodes = {
      drums: makeStem(dBuf, levels.drums),
      bass: makeStem(bBuf, levels.bass),
      melody: makeStem(mBuf, levels.melody)
    };
  }

  setSoundcheckLevel(stem, value) {
    this.soundcheckLevels[stem] = value;
    if (!this.soundcheckNodes || !this.soundcheckNodes[stem] || !this.ctx) return;
    const g = this.soundcheckNodes[stem].gain.gain;
    g.setTargetAtTime(this.soundEnabled ? value : 0, this.ctx.currentTime, 0.04);
  }

  stopSoundcheck() {
    this.soundcheckActive = false;
    if (this.soundcheckNodes) {
      for (const node of Object.values(this.soundcheckNodes)) {
        if (node) {
          try { node.src.stop(); } catch {}
        }
      }
      this.soundcheckNodes = null;
    }
  }

  // ---- NATURAL DANISH NEURAL VOICE (with optional Dad-voice override) ----
  async playVoice(key, force = false) {
    if (!this.soundEnabled || !this.voiceEnabled || !key) return;
    const now = performance.now();
    if (!force && key === this.lastVoiceKey && now - this.lastVoiceTime < 8500) return;
    if (!force && now - this.lastVoiceTime < 2600) return;

    this.lastVoiceKey = key;
    this.lastVoiceTime = now;

    if (this.currentVoiceAudio) {
      try {
        this.currentVoiceAudio.pause();
        this.currentVoiceAudio.currentTime = 0;
      } catch {}
    }

    let url = `../assets/voice/${key}.mp3`;
    if (window.festivalAPI?.getCustomVoiceUrl) {
      try {
        const custom = await window.festivalAPI.getCustomVoiceUrl(key);
        if (custom) url = custom;
      } catch {}
    }

    const audio = new Audio(url);
    audio.volume = 0.92;
    this.currentVoiceAudio = audio;
    audio.play().catch(() => {});
  }

  repeatVoice() {
    if (this.lastVoiceKey) this.playVoice(this.lastVoiceKey, true);
    else this.playVoice('welcome', true);
  }

  // ---- TACTILE FOLEY SOUND EFFECTS ----
  tone(freq, dur, type = 'triangle', vol = 0.16, slideTo = null, delay = 0) {
    if (!this.soundEnabled) return;
    this.ensureContext();
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + dur);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  noise(dur, freq = 1400, vol = 0.15, delay = 0, q = 1.0) {
    if (!this.soundEnabled) return;
    this.ensureContext();
    const now = this.ctx.currentTime + delay;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(freq, now);
    flt.Q.value = q;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(flt);
    flt.connect(gain);
    gain.connect(this.sfxBus);
    src.start(now);
    src.stop(now + dur + 0.03);
  }

  playPlace(big = false) {
    if (big) {
      this.tone(110, 0.14, 'triangle', 0.28, 52, 0);
      this.noise(0.08, 650, 0.16, 0.01);
      this.tone(440, 0.14, 'triangle', 0.14, 660, 0.06);
      this.tone(660, 0.22, 'sine', 0.14, 880, 0.14);
    } else {
      this.tone(240, 0.07, 'triangle', 0.16, 130, 0);
      this.tone(540, 0.09, 'sine', 0.1, 720, 0.03);
    }
  }

  playCableZap() {
    this.tone(320, 0.08, 'sawtooth', 0.12, 920, 0);
    this.tone(920, 0.15, 'triangle', 0.14, 1280, 0.06);
  }

  playPowerUp() {
    [330, 440, 554, 659, 880].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.14, null, i * 0.055));
  }

  playBulldoze() {
    this.noise(0.24, 380, 0.24, 0, 0.7);
    this.tone(125, 0.22, 'sawtooth', 0.14, 48, 0);
  }

  playRotate() {
    this.tone(480, 0.06, 'sine', 0.1, 640, 0);
  }

  playCraneWinch(pct) {
    const f = 180 + pct * 3.1;
    this.tone(f, 0.08, 'sawtooth', 0.09, f + 40, 0);
  }

  playScannerBeep() {
    this.tone(1320, 0.06, 'sine', 0.09, null, 0);
    this.tone(1760, 0.09, 'sine', 0.1, null, 0.08);
  }

  playTruckHorn() {
    this.tone(392, 0.11, 'sawtooth', 0.1, 386, 0);
    this.tone(494, 0.11, 'sawtooth', 0.08, 488, 0);
    this.tone(392, 0.18, 'sawtooth', 0.1, 386, 0.15);
    this.tone(494, 0.18, 'sawtooth', 0.08, 488, 0.15);
  }

  playConfetti() {
    this.noise(0.16, 2000, 0.24, 0);
    this.tone(130, 0.14, 'sine', 0.24, 45, 0);
    [740, 980, 1240, 1580].forEach((f, i) => this.tone(f, 0.14, 'sine', 0.07, f * 1.15, 0.03 + i * 0.025));
  }

  playSmoke() {
    this.noise(0.65, 950, 0.22, 0, 0.8);
  }

  playFireworkLaunch() {
    this.tone(380, 0.48, 'sine', 0.09, 1480, 0);
    this.noise(0.35, 2400, 0.08, 0, 2.5);
  }

  playFireworkBoom() {
    this.tone(95, 0.36, 'sine', 0.32, 28, 0);
    this.noise(0.55, 650, 0.28, 0.01, 0.6);
    this.noise(0.42, 3400, 0.12, 0.08, 1.5);
  }

  playFanfare() {
    [523.25, 659.25, 783.99, 1046.5].forEach((n, i) => this.tone(n, 0.32, 'triangle', 0.16, null, i * 0.09));
  }

  setSoundEnabled(val) {
    this.soundEnabled = val;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(val ? 0.85 : 0.0001, this.ctx.currentTime, 0.05);
    }
    if (!val && this.currentVoiceAudio) {
      try { this.currentVoiceAudio.pause(); } catch {}
    }
  }
}
