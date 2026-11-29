import { describe, it, expect } from 'vitest';
import { PaperLedger, exportLabTradesCSV, LAB_CSV_HEADER } from '../app/services/patternLab/ledger';
import type { LabTradeMeta, LabTradeRecord } from '../app/services/patternLab/types';

const META: LabTradeMeta = {
  kind: 'padrao', origins: ['janela', 'manual'], status: null, rank: 2, patternLen: 4,
  wilson: 0.71, margin: 0.012, marginKind: 'estimada', expectationPer1: 0.01, windowSize: 300,
  validationEntries: null, llr: null, costPer1: -0.04, costRank: 1,
};
type NewRec = Omit<LabTradeRecord, 'id' | 'balance'>;
const rec = (over: Partial<NewRec> = {}): NewRec => ({
  t: '2026-11-28T15:00:00.000Z', mode: 'PAPEL', sym: 'R_100', key: 'over:1', pattern: 'WWWL',
  galeLevel: 0, baseStake: 1, stake: 1, payout: 0.2, entryDigit: 5, exitDigit: 7,
  result: 'WIN', profit: 0.2, meta: META, ...over,
});

describe('PaperLedger', () => {
  it('saldo move com cada registro e grava o saldo depois da entrada', () => {
    const l = new PaperLedger(100);
    const a = l.add(rec({ profit: 0.2 }));
    const b = l.add(rec({ result: 'LOSS', profit: -1 }));
    expect(a.balance).toBeCloseTo(100.2, 10);
    expect(b.balance).toBeCloseTo(99.2, 10);
    expect(l.balance).toBeCloseTo(99.2, 10);
    expect(l.pnl()).toBeCloseTo(-0.8, 10);
    expect(l.records.map(r => r.id)).toEqual([2, 1]); // mais novo primeiro
  });

  it('ZERAR PAPEL: volta ao saldo inicial e limpa os registros', () => {
    const l = new PaperLedger(100);
    l.add(rec());
    l.reset(250);
    expect(l.balance).toBe(250);
    expect(l.start).toBe(250);
    expect(l.records).toEqual([]);
    expect(l.pnl()).toBe(0);
  });

  it('guarda no máximo 2000 registros', () => {
    const l = new PaperLedger(100);
    for (let i = 0; i < 2100; i++) l.add(rec({ profit: 0 }));
    expect(l.records).toHaveLength(2000);
    expect(l.records[0].id).toBe(2100);
  });

  it('resumo do dia: só o que caiu depois da meia-noite local', () => {
    const l = new PaperLedger(100);
    const noon = new Date(2026, 10, 28, 12, 0, 0).toISOString();
    const yesterday = new Date(2026, 10, 27, 23, 59, 0).toISOString();
    l.add(rec({ t: yesterday, profit: -5, result: 'LOSS' }));
    l.add(rec({ t: noon, profit: 0.2 }));
    l.add(rec({ t: noon, profit: -1, result: 'LOSS' }));
    const s = l.summaryToday(new Date(2026, 10, 28, 15, 0, 0).getTime());
    expect(s.entries).toBe(2);
    expect(s.wins).toBe(1);
    expect(s.losses).toBe(1);
    expect(s.pnl).toBeCloseTo(-0.8, 10);
  });

  it('resumo por padrão × sym × contrato', () => {
    const l = new PaperLedger(100);
    l.add(rec({ profit: 0.2 }));
    l.add(rec({ result: 'LOSS', profit: -1 }));
    l.add(rec({ pattern: 'LLLW', profit: 0.2 }));
    const rows = l.byPattern();
    expect(rows).toHaveLength(2);
    const a = rows.find(r => r.pattern === 'WWWL')!;
    expect(a).toMatchObject({ sym: 'R_100', key: 'over:1', entries: 2, wins: 1, losses: 1 });
    expect(a.pnl).toBeCloseTo(-0.8, 10);
  });

  it('snapshot e restore preservam saldo e registros', () => {
    const l = new PaperLedger(100);
    l.add(rec());
    const l2 = new PaperLedger(1);
    l2.restore(JSON.parse(JSON.stringify(l.snapshot())));
    expect(l2.balance).toBeCloseTo(100.2, 10);
    expect(l2.records).toHaveLength(1);
    expect(l2.start).toBe(100);
  });

  it('restore ignora lixo sem lançar', () => {
    const l = new PaperLedger(100);
    for (const bad of [null, undefined, 3, 'x', { balance: 'a' }, { records: 7 }]) {
      expect(() => l.restore(bad as never)).not.toThrow();
    }
    expect(l.balance).toBe(100);
  });
});

describe('PaperLedger.restore — registros corrompidos', () => {
  const good = () => ({ ...rec(), id: 1, balance: 100.2 });
  const cases: Array<[string, Record<string, unknown>]> = [
    ['baseStake ausente', { baseStake: undefined }],
    ['baseStake zero', { baseStake: 0 }],
    ['stake texto', { stake: 'x' }],
    ['profit NaN', { profit: Number.NaN }],
    ['resultado inválido', { result: 'EMPATE' }],
    ['exitDigit ausente', { exitDigit: undefined }],
    ['entryDigit texto', { entryDigit: '5' }],
    ['galeLevel ausente', { galeLevel: undefined }],
    ['t não é data', { t: 'x' }],
    ['meta sem origins', { meta: { ...META, origins: undefined } }],
    ['meta vazia', { meta: {} }],
  ];
  for (const [name, over] of cases) {
    it(`descarta registro com ${name} e o CSV não lança`, () => {
      const l = new PaperLedger(100);
      l.restore({ start: 100, balance: 100.2, nextId: 2, records: [good(), { ...good(), id: 2, ...over }] });
      expect(l.records).toHaveLength(1);
      expect(() => exportLabTradesCSV(l.records)).not.toThrow();
    });
  }
});

describe('exportLabTradesCSV', () => {
  it('cabeçalho com todas as colunas do item 18 e uma linha por entrada', () => {
    const l = new PaperLedger(100);
    l.add(rec());
    const lines = exportLabTradesCSV(l.records).split('\n');
    expect(lines[0]).toBe(LAB_CSV_HEADER.join(','));
    expect(lines).toHaveLength(2);
    for (const col of ['modo', 'volatilidade', 'contrato', 'padrao', 'tamanho', 'origem', 'status', 'posicao_ranking',
      'wilson', 'margem', 'margem_tipo', 'expectativa_por_1', 'payout', 'janela', 'entradas_validacao', 'llr',
      'custo_por_1', 'posicao_custo', 'tipo']) {
      expect(LAB_CSV_HEADER).toContain(col);
    }
    const cells = lines[1].split(',');
    expect(cells).toHaveLength(LAB_CSV_HEADER.length);
    expect(cells[LAB_CSV_HEADER.indexOf('origem')]).toBe('janela+manual');
    expect(cells[LAB_CSV_HEADER.indexOf('modo')]).toBe('PAPEL');
    expect(cells[LAB_CSV_HEADER.indexOf('tipo')]).toBe('padrao');
  });

  it('campos ausentes saem vazios e vírgulas no texto não quebram a linha', () => {
    const l = new PaperLedger(100);
    l.add(rec({ meta: { ...META, wilson: null, llr: null, validationEntries: null, rank: null } }));
    const row = exportLabTradesCSV(l.records).split('\n')[1].split(',');
    expect(row).toHaveLength(LAB_CSV_HEADER.length);
    expect(row[LAB_CSV_HEADER.indexOf('llr')]).toBe('');
    expect(row[LAB_CSV_HEADER.indexOf('posicao_ranking')]).toBe('');
  });

  it('quebra de linha \\r também vai entre aspas', () => {
    const l = new PaperLedger(100);
    l.add(rec({ pattern: 'WW\rWL' }));
    expect(exportLabTradesCSV(l.records).split('\n')[1]).toContain('"WW\rWL"');
  });

  it('lista vazia: só o cabeçalho', () => {
    expect(exportLabTradesCSV([])).toBe(LAB_CSV_HEADER.join(','));
  });
});

describe('CSV: id único entre papel, real e controle (#20)', () => {
  it('prefixa o id pelo tipo para não repetir entre as três listas', async () => {
    const { exportLabTradesCSV } = await import('../app/services/patternLab/ledger');
    const base = { t: '2026-11-28T15:00:00.000Z', sym: 'R_100', key: 'over:1', pattern: 'LLLL', galeLevel: 0, baseStake: 1, stake: 1, payout: 0.2, entryDigit: 0, exitDigit: 7, result: 'WIN' as const, profit: 0.2, balance: null };
    const meta = (kind: 'padrao' | 'controle') => ({ kind, origins: [], status: null, rank: null, patternLen: 4, wilson: null, margin: null, marginKind: 'estimada' as const, expectationPer1: null, windowSize: 300, validationEntries: null, llr: null, costPer1: null, costRank: null });
    const csv = exportLabTradesCSV([
      { ...base, id: 1, mode: 'PAPEL', meta: meta('padrao') },
      { ...base, id: 1, mode: 'REAL', meta: meta('padrao') },
      { ...base, id: 1, mode: 'PAPEL', meta: meta('controle') },
    ]);
    const ids = csv.split('\n').slice(1).map(l => l.split(',')[0]);
    expect(ids).toEqual(['P1', 'R1', 'C1']);
    expect(new Set(ids).size).toBe(3);
  });
});
