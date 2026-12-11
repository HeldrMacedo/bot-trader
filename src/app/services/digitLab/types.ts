/** Tipos do modo de análise por dígitos (plano 2026-12-10). Puro: sem React nem `window`. */

/** Estatísticas de uma sequência de 3 dígitos × contrato, num trecho do histórico (ciclos de gale completos). */
export interface DigitSeqStats {
  /** Três dígitos, com zero à esquerda (`'090'`). */
  seq: string;
  /** Chave do contrato do laboratório (`over:1`, `under:8`…). */
  key: string;
  /** Ciclos de gale completos (WIN ou estouro). */
  cycles: number;
  /** Entradas dos ciclos completos (cada nível do gale é uma entrada). */
  entries: number;
  wins: number;
  busts: number;
  /** wins ÷ entries; null sem entradas. */
  accuracy: number | null;
  /** Limite inferior de Wilson sobre as entradas. */
  wilson: number | null;
  /** Lucro simulado com stake base $1 e o gale do laboratório; null sem payout. */
  profit: number | null;
}

export interface ScanOptions {
  /** Lucro por $1 do contrato; null = indisponível (lucro fica null). */
  payoutFor(key: string): number | null;
  /** Stake do nível k = 1 × galeMult^k (o gale do laboratório). */
  galeMult: number;
  /** Último nível de gale; LOSS nele é estouro. */
  maxGales: number;
  z?: number;
}

/** Linha do ranking: o histórico inteiro e os três períodos (Descoberta, Seleção, Validação). */
export interface DigitRankRow {
  seq: string;
  key: string;
  total: DigitSeqStats;
  discovery: DigitSeqStats | null;
  selection: DigitSeqStats | null;
  validation: DigitSeqStats | null;
  /** Lucro > 0 nos três períodos. */
  consistent: boolean;
  /** Lucro > 0 na Seleção e < 0 na Validação (caso do 587 nas imagens do cliente). */
  fellInValidation: boolean;
}
