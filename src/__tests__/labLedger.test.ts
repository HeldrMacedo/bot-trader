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

describe('resumo do dia além do limite de registros (R09)', () => {
  const NOON = new Date(2026, 11, 15, 12).getTime();
  const at = (ms: number, over: Record<string, unknown> = {}) => rec({ t: new Date(ms).toISOString(), ...over });

  it('2.001 entradas no dia: a primeira, já fora da lista, segue no resumo, por contrato e depois de recarregar', () => {
    const l = new PaperLedger(0, true);
    l.add(at(NOON, { profit: -1, result: 'LOSS' }));
    for (let i = 0; i < 2000; i++) l.add(at(NOON + 1000));
    const check = (x: PaperLedger) => {
      expect(x.records).toHaveLength(2000);
      expect(x.summaryToday(NOON)).toMatchObject({ entries: 2001, losses: 1 });
      expect(x.summaryByContract(NOON)[0].today).toMatchObject({ entries: 2001, losses: 1 });
    };
    check(l);
    const back = new PaperLedger(0, true);
    back.restore(JSON.parse(JSON.stringify(l.snapshot())));
    check(back);
  });

  it('vira na meia-noite local e guarda só dois dias', () => {
    const l = new PaperLedger(0, true);
    const midnight = new Date(2026, 11, 16).getTime();
    l.add(at(midnight - 86_400_000 - 1));
    l.add(at(midnight - 1));
    l.add(at(midnight));
    expect(l.summaryToday(midnight - 1).entries).toBe(1);
    expect(l.summaryToday(midnight).entries).toBe(1);
    expect(l.snapshot().days).toHaveLength(2);
  });

  it('snapshot antigo, sem `days`, recalcula dos registros guardados; corrompido também', () => {
    const l = new PaperLedger(0, true);
    l.add(at(NOON));
    const snap = l.snapshot();
    for (const days of [undefined, 'lixo', [['2026-12-15', [['R_100|over:1', { entries: 'x' }]]]]]) {
      const back = new PaperLedger(0, true);
      back.restore({ ...snap, days });
      expect(back.summaryToday(NOON).entries).toBe(1);
    }
  });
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

  it('registro REAL sem dígito de saída (POC sem exit_tick) sobrevive ao restore', () => {
    const l = new PaperLedger(0, true);
    l.add(rec({ mode: 'REAL', exitDigit: null }));
    const l2 = new PaperLedger(0, true);
    l2.restore(JSON.parse(JSON.stringify(l.snapshot())));
    expect(l2.records).toHaveLength(1);
    expect(l2.records[0].exitDigit).toBeNull();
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

  it('Excel pt-BR (#20): ponto e vírgula entre colunas e vírgula decimal', () => {
    const l = new PaperLedger(100);
    l.add(rec({ meta: { ...META, origins: ['janela', 'manual'] } }));
    const lines = exportLabTradesCSV(l.records, { excelBr: true }).split('\n');
    expect(lines[0]).toBe(LAB_CSV_HEADER.join(';'));
    const cells = lines[1].split(';');
    expect(cells).toHaveLength(LAB_CSV_HEADER.length);
    expect(cells[LAB_CSV_HEADER.indexOf('wilson')]).toBe('0,7100');
    expect(cells[LAB_CSV_HEADER.indexOf('lucro')]).toBe('0,20');
    expect(cells[LAB_CSV_HEADER.indexOf('saldo')]).toBe('100,20');
    expect(cells[LAB_CSV_HEADER.indexOf('data')]).toBe('2026-11-28T15:00:00.000Z');
  });

  it('Excel pt-BR: texto com ponto e vírgula vai entre aspas', () => {
    const l = new PaperLedger(100);
    l.add(rec({ pattern: 'WW;WL' }));
    expect(exportLabTradesCSV(l.records, { excelBr: true }).split('\n')[1]).toContain('"WW;WL"');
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

describe('PaperLedger — totais cumulativos (#19)', () => {
  it('totais e por padrão passam das 2000 entradas guardadas', () => {
    const l = new PaperLedger(100);
    for (let i = 0; i < 2100; i++) l.add(rec({ profit: i % 2 ? -1 : 0.2, result: i % 2 ? 'LOSS' : 'WIN' }));
    expect(l.records).toHaveLength(2000);
    const t = l.totals();
    expect(t.entries).toBe(2100);
    expect(t.wins).toBe(1050);
    expect(t.pnl).toBeCloseTo(1050 * 0.2 - 1050, 6);
    expect(t.unitPnl).toBeCloseTo(1050 * 0.2 - 1050, 6);
    const [p] = l.byPattern();
    expect(p.entries).toBe(2100);
    expect(p.wins).toBe(1050);
    expect(p.losses).toBe(1050);
  });

  it('unitPnl divide o lucro pelo stake base de cada entrada', () => {
    const l = new PaperLedger(100);
    l.add(rec({ baseStake: 2, stake: 2, profit: 0.4 }));
    l.add(rec({ baseStake: 1, stake: 1, profit: -1, result: 'LOSS' }));
    expect(l.totals().unitPnl).toBeCloseTo(0.2 - 1, 10);
  });

  it('#38: o snapshot é uma cópia, não muda com as entradas seguintes', () => {
    const l = new PaperLedger(100);
    l.add(rec());
    const s = l.snapshot();
    l.add(rec({ result: 'LOSS', profit: -1 }));
    expect(s.records).toHaveLength(1);
    expect(s.totals).toMatchObject({ entries: 1, wins: 1 });
    expect(s.patterns![0]).toMatchObject({ entries: 1 });
    expect(s.contracts).toEqual([['R_100|over:1', { entries: 1, wins: 1, losses: 0, pnl: 0.2 }]]);
  });

  it('snapshot e restore mantêm os totais além dos registros', () => {
    const l = new PaperLedger(100);
    for (let i = 0; i < 2050; i++) l.add(rec());
    const m = new PaperLedger(100);
    m.restore(JSON.parse(JSON.stringify(l.snapshot())));
    expect(m.totals().entries).toBe(2050);
    expect(m.byPattern()[0].entries).toBe(2050);
    m.add(rec());
    expect(m.totals().entries).toBe(2051);
  });

  it('snapshot antigo (sem totais) é recalculado a partir dos registros', () => {
    const l = new PaperLedger(100);
    l.add(rec()); l.add(rec({ result: 'LOSS', profit: -1 }));
    const old = JSON.parse(JSON.stringify(l.snapshot()));
    delete old.totals; delete old.patterns;
    const m = new PaperLedger(100);
    m.restore(old);
    expect(m.totals()).toMatchObject({ entries: 2, wins: 1 });
    expect(m.byPattern()[0]).toMatchObject({ entries: 2, wins: 1, losses: 1 });
  });

  it('totais corrompidos no snapshot caem no recálculo', () => {
    const l = new PaperLedger(100);
    l.add(rec());
    const bad = JSON.parse(JSON.stringify(l.snapshot()));
    bad.totals = { entries: 'x' }; bad.patterns = 5;
    const m = new PaperLedger(100);
    m.restore(bad);
    expect(m.totals().entries).toBe(1);
  });

  it('reset zera os totais', () => {
    const l = new PaperLedger(100);
    l.add(rec());
    l.reset();
    expect(l.totals()).toMatchObject({ entries: 0, wins: 0, pnl: 0, unitPnl: 0 });
    expect(l.byPattern()).toEqual([]);
  });
});

describe('PaperLedger.summaryByContract (#37)', () => {
  it('resumo de hoje e total por volatilidade × contrato', () => {
    const l = new PaperLedger(0, true);
    const noon = new Date(2026, 10, 28, 12).toISOString();
    const yesterday = new Date(2026, 10, 27, 12).toISOString();
    l.add(rec({ t: yesterday, key: 'over:1', profit: 0.2 }));
    l.add(rec({ t: noon, key: 'over:1', profit: -1, result: 'LOSS' }));
    l.add(rec({ t: noon, key: 'under:7', profit: 0.4 }));
    const rows = l.summaryByContract(new Date(2026, 10, 28, 15).getTime());
    const o = rows.find(r => r.key === 'over:1')!;
    expect(o.today).toMatchObject({ entries: 1, wins: 0, losses: 1 });
    expect(o.total).toMatchObject({ entries: 2, wins: 1, losses: 1 });
    expect(o.total.pnl).toBeCloseTo(-0.8, 6);
    expect(rows.find(r => r.key === 'under:7')!.today.pnl).toBeCloseTo(0.4, 6);
  });
});

describe('registro restaurado sem saldo', () => {
  it('vira saldo vazio: a exportação CSV não quebra', () => {
    const l = new PaperLedger(100);
    l.add(rec());
    const snap = JSON.parse(JSON.stringify(l.snapshot()));
    delete snap.records[0].balance;
    const back = new PaperLedger(100);
    back.restore(snap);
    expect(back.records[0].balance).toBeNull();
    expect(() => exportLabTradesCSV(back.records)).not.toThrow();
  });
});
