import { describe, it, expect } from 'vitest';
import { fmtPct, fmtPts, fmtCents, fmtEntries, contractTone } from '../app/(withSidebar)/bear-bot-ultra-2/components/patternLab/labFormat';

describe('labFormat', () => {
  it('percentual com vírgula e traço quando ausente', () => {
    expect(fmtPct(0.8333)).toBe('83,3%');
    expect(fmtPct(0.8, 0)).toBe('80%');
    expect(fmtPct(null)).toBe('—');
    expect(fmtPct(NaN)).toBe('—');
  });
  it('pontos percentuais com sinal', () => {
    expect(fmtPts(3.24)).toBe('+3,2 pts');
    expect(fmtPts(-1.05)).toBe('−1,1 pts');
    expect(fmtPts(0)).toBe('0,0 pts');
    expect(fmtPts(null)).toBe('—');
  });
  it('expectativa em centavos por $1', () => {
    expect(fmtCents(-0.031)).toBe('−3,1¢ por $1');
    expect(fmtCents(0.0249)).toBe('+2,5¢ por $1');
    expect(fmtCents(null)).toBe('—');
  });
  it('entradas necessárias', () => {
    expect(fmtEntries(186.28)).toBe('~187');
    expect(fmtEntries(null)).toBe('não comprovável');
    expect(fmtEntries(Infinity)).toBe('não comprovável');
  });
  it('cor por tipo de contrato: Over azul, Under laranja, Differ roxo', () => {
    expect(contractTone('over:1')).toContain('blue');
    expect(contractTone('under:7')).toContain('orange');
    expect(contractTone('differ:5')).toContain('purple');
  });
});
