import { describe, it, expect } from 'vitest';
import {
  MAX_ACTIVE_CONTRACTS, contractKey, contractLabel, validateContract, validateContractList,
  activeContractKeys, outcomeOf, theoreticalP, toDerivContract, clampLabConfig,
} from '../app/services/patternLab/contracts';
import { DEFAULT_LAB_CONFIG } from '../app/services/patternLab/types';

const c = (id: string, kind: 'over' | 'under' | 'differ', digit: number, enabled = true) => ({ id, kind, digit, enabled });

describe('chave e rótulo', () => {
  it('formata', () => {
    expect(contractKey({ kind: 'over', digit: 1 })).toBe('over:1');
    expect(contractLabel('under:7')).toBe('Under 7');
    expect(contractLabel('differ:0')).toBe('Differ 0');
  });
});

describe('validateContract', () => {
  it('bloqueia Over 9, Under 0 e dígitos fora de 0..9', () => {
    expect(validateContract({ kind: 'over', digit: 9 })).toBe('Over 9 não existe na Deriv.');
    expect(validateContract({ kind: 'under', digit: 0 })).toBe('Under 0 não existe na Deriv.');
    expect(validateContract({ kind: 'differ', digit: 10 })).toBe('Dígito deve ser de 0 a 9.');
    expect(validateContract({ kind: 'differ', digit: -1 })).toBe('Dígito deve ser de 0 a 9.');
    expect(validateContract({ kind: 'over', digit: 1.5 })).toBe('Dígito deve ser de 0 a 9.');
  });
  it('aceita válidos', () => {
    expect(validateContract({ kind: 'over', digit: 1 })).toBeNull();
    expect(validateContract({ kind: 'under', digit: 9 })).toBeNull();
    expect(validateContract({ kind: 'differ', digit: 0 })).toBeNull();
    expect(validateContract({ kind: 'over', digit: 0 })).toBeNull();
  });
});

describe('validateContractList', () => {
  it('limite de 6 ativos', () => {
    const list = [1, 2, 3, 4, 5, 6, 7].map(d => c(`o${d}`, 'over', d));
    expect(validateContractList(list)).toBe('Máximo de 6 contratos ativos.');
    expect(validateContractList(list.slice(0, MAX_ACTIVE_CONTRACTS))).toBeNull();
  });
  it('desabilitados não contam no limite', () => {
    const list = [1, 2, 3, 4, 5, 6, 7].map(d => c(`o${d}`, 'over', d, d <= 6));
    expect(validateContractList(list)).toBeNull();
  });
  it('duplicado habilitado', () => {
    expect(validateContractList([c('a', 'over', 1), c('b', 'over', 1)])).toBe('Contrato duplicado: Over 1.');
    expect(validateContractList([c('a', 'over', 1), c('b', 'over', 1, false)])).toBeNull();
  });
  it('propaga erro de contrato inválido', () => {
    expect(validateContractList([c('a', 'over', 9)])).toBe('Over 9 não existe na Deriv.');
  });
});

describe('activeContractKeys', () => {
  it('só os habilitados', () => {
    expect(activeContractKeys(DEFAULT_LAB_CONFIG)).toEqual(['over:1', 'under:7']);
  });
  it('Differ todos adiciona differ:0..9 sem duplicar e sem contar no limite', () => {
    expect(activeContractKeys({ ...DEFAULT_LAB_CONFIG, differAll: true })).toEqual(
      ['over:1', 'under:7', 'differ:0', 'differ:1', 'differ:2', 'differ:3', 'differ:4',
        'differ:5', 'differ:6', 'differ:7', 'differ:8', 'differ:9']);
    const withDiffer5 = { ...DEFAULT_LAB_CONFIG, differAll: true, contracts: [c('x', 'differ', 5)] };
    expect(activeContractKeys(withDiffer5)).toHaveLength(10);
  });
  it('ignora contrato inválido habilitado', () => {
    expect(activeContractKeys({ ...DEFAULT_LAB_CONFIG, contracts: [c('x', 'over', 9), c('y', 'over', 2)] })).toEqual(['over:2']);
  });
});

describe('outcomeOf / theoreticalP / toDerivContract', () => {
  it('delega para isWinCheck', () => {
    expect(outcomeOf(3, 'over:1')).toBe(true);
    expect(outcomeOf(1, 'over:1')).toBe(false);
    expect(outcomeOf(3, 'under:7')).toBe(true);
    expect(outcomeOf(3, 'differ:3')).toBe(false);
    expect(outcomeOf(3, 'differ:5')).toBe(true);
  });
  it('probabilidade teórica', () => {
    expect(theoreticalP('over:1')).toBeCloseTo(0.8);
    expect(theoreticalP('over:0')).toBeCloseTo(0.9);
    expect(theoreticalP('under:8')).toBeCloseTo(0.8);
    expect(theoreticalP('under:1')).toBeCloseTo(0.1);
    expect(theoreticalP('differ:4')).toBeCloseTo(0.9);
  });
  it('contrato Deriv', () => {
    expect(toDerivContract('under:7')).toEqual({ ct: 'DIGITUNDER', barrier: 7, kind: 'under' });
    expect(toDerivContract('over:1')).toEqual({ ct: 'DIGITOVER', barrier: 1, kind: 'over' });
    expect(toDerivContract('differ:5')).toEqual({ ct: 'DIGITDIFF', barrier: 5, kind: 'differ' });
  });
});

describe('clampLabConfig', () => {
  it('padrão intacto sem argumentos', () => {
    expect(clampLabConfig({})).toEqual(DEFAULT_LAB_CONFIG);
  });
  it('aplica faixas', () => {
    expect(clampLabConfig({ sprtMinEntries: 10 }).sprtMinEntries).toBe(50);
    expect(clampLabConfig({ windowSize: 9999 }).windowSize).toBe(500);
    expect(clampLabConfig({ windowSize: 10 }).windowSize).toBe(120);
    expect(clampLabConfig({ historyMax: 99999 }).historyMax).toBe(20000);
    expect(clampLabConfig({ bhQ: 0.5 }).bhQ).toBe(0.1);
    expect(clampLabConfig({ bhQ: 0 }).bhQ).toBe(0.01);
    expect(clampLabConfig({ pauseMinutes: 999 }).pauseMinutes).toBe(60);
    expect(clampLabConfig({ maxGales: 99 }).maxGales).toBe(10);
  });
  it('minLen só 4 ou 5; maxLen entre minLen e 8', () => {
    expect(clampLabConfig({ minLen: 6 as any }).minLen).toBe(4);
    expect(clampLabConfig({ minLen: 5, maxLen: 4 }).maxLen).toBe(5);
    expect(clampLabConfig({ maxLen: 20 }).maxLen).toBe(8);
  });
  it('topN e autoTop só aceitam os valores válidos', () => {
    expect(clampLabConfig({ topN: 7 as any }).topN).toBe(5);
    expect(clampLabConfig({ autoTop: 2 as any }).autoTop).toBe(1);
    expect(clampLabConfig({ topN: 10 }).topN).toBe(10);
  });
  it('NaN e tipos errados caem no padrão', () => {
    expect(clampLabConfig({ windowSize: NaN }).windowSize).toBe(300);
    expect(clampLabConfig({ labOn: 'sim' as any }).labOn).toBe(false);
  });
  it('descarta contratos malformados dentro da lista (storage corrompido)', () => {
    const dirty = [null, 'x', 7, { kind: 'banana', digit: 1, enabled: true }, { kind: 'over', digit: 'a', enabled: true },
      { id: 'ok', kind: 'under', digit: 3, enabled: true }, { kind: 'differ', digit: 5 }];
    const out = clampLabConfig({ contracts: dirty as any }).contracts;
    expect(out.map(c => `${c.kind}:${c.digit}:${c.enabled}`)).toEqual(['under:3:true', 'differ:5:false']);
    expect(out.every(c => typeof c.id === 'string' && c.id.length > 0)).toBe(true);
  });
  it('manualPatterns malformados são descartados', () => {
    const out = clampLabConfig({ manualPatterns: [null, 1, { id: 'a', pattern: 'LWWL', contractKey: 'over:1', validate: true }, { pattern: 5 }] as any }).manualPatterns;
    expect(out).toEqual([{ id: 'a', pattern: 'LWWL', contractKey: 'over:1', validate: true }]);
  });
  it('lista de contratos inválida volta ao padrão', () => {
    expect(clampLabConfig({ contracts: 'x' as any }).contracts).toEqual(DEFAULT_LAB_CONFIG.contracts);
  });
});

describe('clampLabConfig — campos sem uso (dívida 45)', () => {
  it('config salva com manualSym, manualSymLocked e manualSelection volta sem eles', () => {
    const old = { ...DEFAULT_LAB_CONFIG, manualSym: 'R_100', manualSymLocked: true, manualSelection: { sym: 'R_100', contractKey: 'over:1', pattern: 'WWWL' } };
    const c = clampLabConfig(old as Partial<typeof DEFAULT_LAB_CONFIG>) as unknown as Record<string, unknown>;
    expect('manualSym' in c).toBe(false);
    expect('manualSymLocked' in c).toBe(false);
    expect('manualSelection' in c).toBe(false);
  });
});
