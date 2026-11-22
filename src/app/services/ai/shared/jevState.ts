// Constrói o `state` do Jev: só rótulos semânticos (Jev não é confiável com números crus).
// Função pura; sem imports. Ver ARQUITETURA_IA.md seção 6.

export type AiContractKind = 'differ' | 'over' | 'under' | 'combo';

/**
 * Snapshot numérico cru do motor (BearBot2Engine.getAiSnapshot, Task 1.12).
 */
export interface AiSnapshot {
  /** Símbolo Deriv do mercado, ex.: '1HZ100V'. */
  symbol: string;
  /** Nome legível, ex.: 'Volatility 100 (1s)'. */
  displayName: string;
  /** Tipo de contrato (BotMode do motor). */
  kind: AiContractKind;
  /** Dígito alvo (differ) ou barreira (over/under/combo), 0..9. */
  barrier: number;
  /** Score de oportunidade 0..100 (mesma escala do motor). */
  opportunityScore: number;
  /** Perdas virtuais acumuladas no mercado. */
  virtualLossCount: number;
  /** Quantidade de perdas virtuais que dispara a entrada. */
  virtualLossTrigger: number;
  /** Frequência observada do dígito alvo nos últimos 20 ticks menos a esperada (0.10); fração, -0.1..0.9. */
  digitFreqDeviation: number;
  /** Sincronia entre mercados, 0..100 (percentual de mercados em sincronia). */
  crossMarketSync: number;
  /** Acerto virtual recente, fração 0..1. */
  recentVirtualAccuracy: number;
  /** Acerto virtual médio da sessão, fração 0..1. */
  sessionVirtualAccuracy: number;
  /** Drawdown da sessão como FRAÇÃO da banca/stake inicial da sessão (0.05 = 5%), >= 0. */
  sessionDrawdown: number;
  /** Perdas reais consecutivas, inteiro >= 0. */
  consecutiveLosses: number;
  /** Entrada candidata: simples ou combo. */
  candidate: 'single' | 'combo';
  /** Conta paper. NÃO entra no state (paper e real geram o mesmo state). */
  isPaper: boolean;
}

export interface Bucket { below: number; label: string }

/** Faixas: primeiro bucket cujo `below` > valor vence (valor == limite cai na faixa seguinte). */
export interface JevBuckets {
  opportunity: Bucket[];
  crossMarketSync: Bucket[];
  sessionDrawdown: Bucket[];
  digitFreqDeviation: Bucket[];
  /** Diferença recente - sessão do acerto virtual. */
  accuracyVsSession: Bucket[];
}

export const JEV_BUCKETS: JevBuckets = {
  opportunity: [
    { below: 40, label: 'baixa' },
    { below: 70, label: 'média' },
    { below: Infinity, label: 'alta' },
  ],
  crossMarketSync: [
    { below: 34, label: 'fraca' },
    { below: 67, label: 'moderada' },
    { below: Infinity, label: 'forte' },
  ],
  sessionDrawdown: [
    { below: 0.02, label: 'nenhum' },
    { below: 0.05, label: 'leve' },
    { below: 0.1, label: 'moderado' },
    { below: Infinity, label: 'severo' },
  ],
  digitFreqDeviation: [
    { below: -0.05, label: 'abaixo do esperado' },
    { below: 0.05, label: 'dentro do esperado' },
    { below: Infinity, label: 'acima do esperado' },
  ],
  accuracyVsSession: [
    { below: -0.05, label: 'abaixo da média da sessão' },
    { below: 0.05, label: 'na média da sessão' },
    { below: Infinity, label: 'acima da média da sessão' },
  ],
};

export interface JevState {
  market: string;
  contract: string;
  opportunity: string;
  virtual_loss: string;
  recent_digits_pattern: string;
  cross_market_sync: string;
  recent_virtual_accuracy: string;
  session_drawdown: string;
  consecutive_losses: string;
  candidate_entry: string;
}

const pick = (buckets: Bucket[], v: number): string => {
  const x = Math.round(v * 1e9) / 1e9;
  return (buckets.find((b) => x < b.below) ?? buckets[buckets.length - 1]).label;
};

function contractLabel(kind: AiContractKind, barrier: number): string {
  switch (kind) {
    case 'differ': return `DIFFER contra o dígito ${barrier}`;
    case 'over': return `OVER com barreira ${barrier}`;
    case 'under': return `UNDER com barreira ${barrier}`;
    default: return `COMBO (OVER e UNDER) com barreira ${barrier}`;
  }
}

function lossesLabel(n: number): string {
  if (n <= 0) return 'nenhuma';
  if (n === 1) return 'uma';
  if (n === 2) return 'duas';
  return 'três ou mais';
}

export function buildJevState(snapshot: AiSnapshot, buckets: JevBuckets = JEV_BUCKETS): JevState {
  const reached = snapshot.virtualLossCount >= snapshot.virtualLossTrigger;
  return {
    market: snapshot.displayName,
    contract: contractLabel(snapshot.kind, snapshot.barrier),
    opportunity: pick(buckets.opportunity, snapshot.opportunityScore),
    virtual_loss: `${reached ? 'gatilho atingido agora' : 'gatilho não atingido'}, ${snapshot.virtualLossCount} de ${snapshot.virtualLossTrigger} perdas virtuais`,
    recent_digits_pattern: `dígito ${snapshot.barrier} apareceu ${pick(buckets.digitFreqDeviation, snapshot.digitFreqDeviation)} nos últimos 20 ticks`,
    cross_market_sync: pick(buckets.crossMarketSync, snapshot.crossMarketSync),
    recent_virtual_accuracy: pick(buckets.accuracyVsSession, snapshot.recentVirtualAccuracy - snapshot.sessionVirtualAccuracy),
    session_drawdown: pick(buckets.sessionDrawdown, snapshot.sessionDrawdown),
    consecutive_losses: lossesLabel(snapshot.consecutiveLosses),
    candidate_entry: snapshot.candidate === 'combo' ? 'combo' : 'simples',
  };
}

/** Estimador simples: ceil(caracteres / 4) sobre o JSON de cada parte. */
export function estimateTokens(...parts: unknown[]): number {
  return Math.ceil(parts.reduce<number>((n, p) => n + JSON.stringify(p).length, 0) / 4);
}
