/** Tom de resultado: frequência (Hz), início e duração (s), forma de onda e ganho. */
export interface ResultTone { freq: number; start: number; dur: number; type: OscillatorType; gain: number }

/** Som de WIN do Bear Bot Ultra 2 (fonte única: o bot e o Laboratório W/L tocam o mesmo). */
export const WIN_TONES: readonly ResultTone[] = [
  { freq: 1318, start: 0, dur: 0.12, type: 'square', gain: 0.15 },
  { freq: 1568, start: 0.08, dur: 0.12, type: 'square', gain: 0.15 },
  { freq: 2093, start: 0.16, dur: 0.18, type: 'square', gain: 0.16 },
];

/** Som de LOSS do Bear Bot Ultra 2. */
export const LOSS_TONES: readonly ResultTone[] = [
  { freq: 440, start: 0, dur: 0.18, type: 'sawtooth', gain: 0.14 },
  { freq: 330, start: 0.16, dur: 0.2, type: 'sawtooth', gain: 0.13 },
  { freq: 220, start: 0.34, dur: 0.3, type: 'sawtooth', gain: 0.12 },
];

/** Toca um tom no contexto dado. Erro de áudio só vai ao console: som nunca derruba o bot. */
export function playToneOn(ctx: AudioContext, tone: ResultTone): void {
  try {
    if (ctx.state === 'suspended') void ctx.resume();
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = tone.type; osc.frequency.value = tone.freq;
    osc.connect(gainNode); gainNode.connect(ctx.destination);
    const t = ctx.currentTime + tone.start;
    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(tone.gain, t + 0.01);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, t + tone.dur);
    osc.start(t); osc.stop(t + tone.dur + 0.02);
  } catch (e) { console.error(e); }
}
