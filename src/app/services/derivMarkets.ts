// Mercados da Deriv e regra W/L dos contratos de dígito, comuns aos bots e ao laboratório.
// Sem React, sem `window`: camada pura. `bearbot2.types.ts` re-exporta tudo daqui.

export interface Market {
  sym: string;
  nm: string;
  pip: number;
}

export const MARKETS: Market[] = [
  { sym: 'R_100', nm: 'Volatilidade 100', pip: 2 },
  { sym: 'R_75', nm: 'Volatilidade 75', pip: 4 },
  { sym: 'R_50', nm: 'Volatilidade 50', pip: 4 },
  { sym: 'R_25', nm: 'Volatilidade 25', pip: 3 },
  { sym: 'R_10', nm: 'Volatilidade 10', pip: 3 },
  { sym: 'RDBEAR', nm: 'Bear Market', pip: 4 },
  { sym: 'RDBULL', nm: 'Bull Market', pip: 4 },
];

export function isWinCheck(r: number, mode: string, digit: number, comboUnder = 4, comboOver = 5): boolean {
  if (mode === 'over') return r > digit;
  if (mode === 'under') return r < digit;
  if (mode === 'differ') return r !== digit;
  if (mode === 'combo') {
    const minD = Math.min(comboUnder, comboOver);
    const maxD = Math.max(comboUnder, comboOver);
    return r < minD || r > maxD;
  }
  return false;
}
