/** Tipos do modo de análise por dígitos (plano 2026-12-10). Puro: sem React nem `window`. */

/** Estatísticas de uma sequência de 3 dígitos × contrato, num trecho do histórico. */
export interface DigitSeqStats {
  /** Três dígitos, com zero à esquerda (`'090'`). */
  seq: string;
  /** Chave do contrato do laboratório (`over:1`, `under:8`…). */
  key: string;
  cycles: number;
  directWins: number;
  recoveries: number;
  doubleLosses: number;
  /** (wins diretos + recuperações) ÷ ciclos; null sem ciclos. */
  accuracy: number | null;
  /** Limite inferior de Wilson da assertividade. */
  wilson: number | null;
  /** Lucro simulado com entrada de $1; null sem payout. */
  profit: number | null;
}

export interface ScanOptions {
  /** Lucro por $1 do contrato; null = indisponível (lucro fica null). */
  payoutFor(key: string): number | null;
  /** Stake da recuperação = 1 × este multiplicador. */
  recoveryMult: number;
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
