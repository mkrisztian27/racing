/** What the audio engine needs to know about the device. Every question has a safe answer. */

/**
 * A phone, a tablet or a small computer: it gets the lighter mix (shorter hall, larger output
 * buffer). Anything that cannot be asked counts as "no".
 */
export function isLightDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  if ((navigator.hardwareConcurrency || 8) <= 4) return true;
  // Laptops with a touch screen have touch points too, but their main pointer is fine.
  return navigator.maxTouchPoints > 0 && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

/** iPhone, iPad or iPod; an iPad calls itself a Mac, but no Mac has a touch screen. */
function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iP(hone|ad|od)/.test(navigator.userAgent ?? '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** Half a second of silence as a WAV file: 8 kHz, 8 bits, one channel. */
export function silentWav(): string {
  const samples = 4000;
  const u16 = (n: number) => String.fromCharCode(n & 255, (n >> 8) & 255);
  const u32 = (n: number) => u16(n & 0xffff) + u16(n >>> 16);
  const format = `fmt ${u32(16)}${u16(1)}${u16(1)}${u32(8000)}${u32(8000)}${u16(1)}${u16(8)}`;
  return `RIFF${u32(36 + samples)}WAVE${format}data${u32(samples)}${'\x80'.repeat(samples)}`;
}

export interface SilentTrack {
  /** Call inside a gesture; does nothing while it already plays. Never throws. */
  play(): void;
  pause(): void;
}

/**
 * iOS before 16.4 has no navigator.audioSession, and there the ring/silent switch mutes Web Audio,
 * but not media elements. While one plays, Web Audio is heard as well: so these phones loop a
 * silent one. Null everywhere else.
 */
export function createSilentTrack(): SilentTrack | null {
  if (!isIos() || 'audioSession' in navigator || typeof document === 'undefined') return null;
  try {
    const el = document.createElement('audio');
    el.setAttribute('playsinline', '');
    el.setAttribute('x-webkit-airplay', 'deny');
    el.loop = true;
    el.src = `data:audio/wav;base64,${btoa(silentWav())}`;
    return {
      play() {
        if (!el.paused) return;
        try {
          // Refused outside a gesture: the next tap tries again. Old versions return nothing.
          el.play()?.catch(() => {});
        } catch {
          // Sound still works with the switch on "ring".
        }
      },
      pause() {
        try {
          el.pause();
        } catch {
          // Nothing to stop.
        }
      },
    };
  } catch {
    return null;
  }
}
