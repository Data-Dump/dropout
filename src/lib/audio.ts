/**
 * Audio Alert Utility for DROPOUT Cafe Kitchen & SuperAdmin POS
 *
 * - /kitchen: plays /order-ring-5sec.mp3 for incoming orders (with Web Audio fallback).
 * - /admin: plays 4 crisp counter chimes via Web Audio API.
 */

let audioCtx: AudioContext | null = null;
let ringAudio: HTMLAudioElement | null = null;
let activeOscillators: OscillatorNode[] = [];
let chimeTimeoutId: ReturnType<typeof setTimeout> | null = null;

function getStaffAudioTarget(): "kitchen" | "admin" | null {
  if (typeof window === "undefined") return null;
  const path = window.location.pathname || "";
  if (path.startsWith("/kitchen")) return "kitchen";
  if (path.startsWith("/admin")) return "admin";
  return null;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;

  if (!audioCtx) {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }

  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }

  return audioCtx;
}

function getRingAudio(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;

  if (!ringAudio) {
    ringAudio = new Audio("/order-ring-5sec.mp3");
    ringAudio.preload = "auto";
    ringAudio.volume = 1.0;
  }

  return ringAudio;
}

/**
 * Stops any actively playing order ring or chime immediately.
 */
export function stopNewOrderChime(): void {
  try {
    if (ringAudio) {
      ringAudio.pause();
      ringAudio.currentTime = 0;
    }
    if (chimeTimeoutId) {
      clearTimeout(chimeTimeoutId);
      chimeTimeoutId = null;
    }
    activeOscillators.forEach((osc) => {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // ignore
      }
    });
    activeOscillators = [];
  } catch {
    // ignore
  }
}

/**
 * Plays 4 clear, gentle chimes for the SuperAdmin panel.
 */
function playAdminOrderChimes(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const newActiveOscs: OscillatorNode[] = [];
    // 4 spaced counter chimes (~2.8s total)
    const chimeOffsets = [0, 0.65, 1.3, 1.95];

    chimeOffsets.forEach((offset, idx) => {
      const notes =
        idx === chimeOffsets.length - 1
          ? [
              { freq: 783.99, delay: 0, dur: 0.45, gain: 0.35 },
              { freq: 1046.5, delay: 0.1, dur: 0.65, gain: 0.45 },
            ]
          : [{ freq: 880.0, delay: 0, dur: 0.42, gain: 0.38 }];

      notes.forEach(({ freq, delay, dur, gain }) => {
        const startTime = now + offset + delay;
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, startTime);

        gainNode.gain.setValueAtTime(0, startTime);
        gainNode.gain.linearRampToValueAtTime(gain, startTime + 0.02);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

        osc.connect(gainNode);
        gainNode.connect(ctx.destination);

        osc.start(startTime);
        osc.stop(startTime + dur + 0.05);
        newActiveOscs.push(osc);
      });
    });

    activeOscillators = newActiveOscs;
    chimeTimeoutId = setTimeout(() => {
      activeOscillators = [];
      chimeTimeoutId = null;
    }, 3000);
  } catch (err) {
    console.warn("Unable to play admin order chimes:", err);
  }
}

function playKitchenFallbackChime(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const newActiveOscs: OscillatorNode[] = [];
    const cycles = [0, 1.6, 3.2];

    cycles.forEach((cycleStart) => {
      const notes = [
        { freq: 698.25, time: cycleStart + 0.0, dur: 0.55, gain: 0.8 },
        { freq: 880.0, time: cycleStart + 0.16, dur: 0.65, gain: 0.85 },
        { freq: 1046.5, time: cycleStart + 0.32, dur: 0.9, gain: 0.9 },
      ];

      notes.forEach(({ freq, time, dur, gain }) => {
        const startTime = now + time;
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, startTime);

        gainNode.gain.setValueAtTime(0, startTime);
        gainNode.gain.linearRampToValueAtTime(gain, startTime + 0.03);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

        osc.connect(gainNode);
        gainNode.connect(ctx.destination);

        osc.start(startTime);
        osc.stop(startTime + dur + 0.05);
        newActiveOscs.push(osc);
      });
    });

    activeOscillators = newActiveOscs;
    chimeTimeoutId = setTimeout(() => {
      activeOscillators = [];
      chimeTimeoutId = null;
    }, 5000);
  } catch (err) {
    console.warn("Unable to play kitchen fallback chime:", err);
  }
}

/**
 * Plays order notification sound:
 * - Kitchen: /order-ring-5sec.mp3
 * - SuperAdmin: 4-chime alert
 */
export function playNewOrderChime(mode?: "kitchen" | "admin"): void {
  try {
    const target = mode || getStaffAudioTarget();
    if (!target) return;

    stopNewOrderChime();

    if (target === "admin") {
      playAdminOrderChimes();
      return;
    }

    const audio = getRingAudio();
    if (!audio) {
      playKitchenFallbackChime();
      return;
    }

    audio.muted = false;
    audio.volume = 1.0;
    audio.currentTime = 0;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch((err) => {
        console.warn("order-ring-5sec.mp3 playback blocked or failed, using fallback chime:", err);
        playKitchenFallbackChime();
      });
    }
  } catch (err) {
    console.warn("Unable to play order notification audio:", err);
    if ((mode || getStaffAudioTarget()) === "admin") {
      playAdminOrderChimes();
    } else {
      playKitchenFallbackChime();
    }
  }
}

/**
 * Unlocks browser audio playback on user interaction (login / button click).
 */
export function unlockAudioContext(): void {
  try {
    const target = getStaffAudioTarget();
    if (!target) return;

    const ctx = getAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    if (target === "kitchen") {
      const audio = getRingAudio();
      if (audio && audio.paused) {
        audio.muted = true;
        const p = audio.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            audio.pause();
            audio.currentTime = 0;
            audio.muted = false;
          }).catch(() => {
            audio.muted = false;
          });
        } else {
          audio.muted = false;
        }
      }
    }
  } catch {
    // ignore
  }
}

/**
 * Play a double-beep kitchen alert chime for delayed orders (>20m)
 */
export function playDelayedOrderAlert(): void {
  try {
    if (!getStaffAudioTarget()) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    [0, 0.22].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(659.25, now + offset);

      gain.gain.setValueAtTime(0, now + offset);
      gain.gain.linearRampToValueAtTime(0.25, now + offset + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.18);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + offset);
      osc.stop(now + offset + 0.2);
    });
  } catch (err) {
    console.warn("Unable to play alert chime:", err);
  }
}
