"use client";

import { useEffect, useRef } from 'react';
import type { LabTradeRecord } from '../services/patternLab/types';
import { LOSS_TONES, WIN_TONES, playToneOn } from './resultTones';

/**
 * Decide se uma liquidação nova deve tocar som. `lastId` undefined = ainda sem base (primeira
 * leitura só marca, para não tocar o histórico carregado). Compara por diferença, não por "maior":
 * o ZERAR PAPEL recomeça os ids em 1.
 */
export function nextLabResult(
  lastId: number | null | undefined,
  records: LabTradeRecord[],
): { lastId: number | null; play: 'WIN' | 'LOSS' | null } {
  const newest = records[0] ?? null;
  const id = newest ? newest.id : null;
  if (lastId === undefined || id === null || id === lastId) return { lastId: id, play: null };
  return { lastId: id, play: newest!.result };
}

let audioCtx: AudioContext | null = null;

/** Som de resultado igual ao do Bear Bot Ultra 2 (mesmos tons, `resultTones.ts`). */
export function playLabResultSound(result: 'WIN' | 'LOSS'): void {
  if (typeof window === 'undefined') return;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  audioCtx ??= new Ctor();
  for (const tone of result === 'WIN' ? WIN_TONES : LOSS_TONES) playToneOn(audioCtx, tone);
}

type LabPaperRecords = { records: LabTradeRecord[]; realRecords: LabTradeRecord[] };

/**
 * Som de resultado do Laboratório W/L: papel e REAL próprio (ledgers separados, ids próprios,
 * por isso uma base por lista). `paper` undefined = laboratório desligado: zera as bases.
 */
export function useLabResultSound(
  paper: LabPaperRecords | undefined,
  play: (result: 'WIN' | 'LOSS') => void = playLabResultSound,
): void {
  const paperRef = useRef<number | null | undefined>(undefined);
  const realRef = useRef<number | null | undefined>(undefined);
  const records = paper?.records;
  const realRecords = paper?.realRecords;
  useEffect(() => {
    if (!records) { paperRef.current = undefined; return; }
    const r = nextLabResult(paperRef.current, records);
    paperRef.current = r.lastId;
    if (r.play) play(r.play);
  }, [records, play]);
  useEffect(() => {
    if (!realRecords) { realRef.current = undefined; return; }
    const r = nextLabResult(realRef.current, realRecords);
    realRef.current = r.lastId;
    if (r.play) play(r.play);
  }, [realRecords, play]);
}
