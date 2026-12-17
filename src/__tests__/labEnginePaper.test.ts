import { describe, it, expect } from 'vitest';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';
import { mulberry32 } from '../app/services/patternLab/stats';
import { buildSymRanking } from '../app/services/patternLab/ranking';

const SYM = 'R_100', KEY = 'over:1';
const W = 5, L = 0;
const toDigits = (s: string) => s.split('').map(c => (c === 'W' ? W : L));

let epoch = 100000;
function make(over: Partial<LabConfig> = {}, seedDigits: number[] = []) {
  epoch = 100000;
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, ...over },
    { store: memoryTickStore(), now: () => Date.UTC(2026, 10, 28, 15, 0, 0), seed: 1234 },
  );
  e.seed(SYM, seedDigits.map(d => ({ sym: SYM, epoch: epoch++, digit: d })));
  e.setPayout(SYM, KEY, 0.2);
  e.setPayout(SYM, 'under:7', 0.4);
  return e;
}
const feed = (e: PatternLabEngine, ds: number[], sym = SYM) => ds.forEach(d => e.onTick({ sym, epoch: epoch++, digit: d }));
const random = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };

describe('engine — papel operacional manual', () => {
  it('trava o padrão, entra quando completa e liquida no próximo tick com o payout real', () => {
    const e = make({}, random(400, 1));
    const r = e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    expect(r.ok).toBe(true);
    feed(e, toDigits('WWWL'));
    expect(e.getView().paper.phase).toBe('pending');
    feed(e, [7]);
    const p = e.getView().paper;
    expect(p.records).toHaveLength(1);
    expect(p.records[0]).toMatchObject({ result: 'WIN', payout: 0.2, mode: 'PAPEL', stake: 1 });
    expect(p.balance).toBeCloseTo(100.2, 10);
    expect(p.pnl).toBeCloseTo(0.2, 10);
  });

  it('o registro leva as métricas do item 18 no momento da entrada', () => {
    const e = make({}, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), 7]);
    const m = e.getView().paper.records[0].meta;
    expect(m.kind).toBe('padrao');
    expect(m.marginKind).toBe('estimada');
    expect(m.windowSize).toBe(300);
    expect(m.patternLen).toBe(4);
    expect(m.costPer1).toBeCloseTo(-0.04, 10);
    expect(m.costRank).not.toBeNull();
    expect(m.origins.length).toBeGreaterThan(0);
  });

  it('sem payout não entra', () => {
    const e = make({}, random(400, 1));
    e.clearPayouts();
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, toDigits('WWWL'));
    expect(e.getView().paper.phase).toBe('waiting');
    expect(e.getView().paper.skippedNoPayout).toBe(1);
  });

  it('seleção inválida: contrato fora dos ativos, padrão curto, sym desconhecido', () => {
    const e = make({}, random(400, 1));
    expect(e.selectManual({ sym: SYM, key: 'differ:3', pattern: 'WWWL' })).toMatchObject({ ok: false });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'WWL' })).toMatchObject({ ok: false });
    expect(e.selectManual({ sym: 'XXX', key: KEY, pattern: 'WWWL' })).toMatchObject({ ok: false });
    expect(e.getView().paper.selection).toBeNull();
  });

  it('padrão menor que minLen=5 é recusado com a mensagem da spec', () => {
    const e = make({ minLen: 5 }, random(400, 1));
    const r = e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    expect(r).toEqual({ ok: false, reason: 'Padrão muito curto. Mínimo de 5 resultados.' });
  });

  it('mudança de config no meio do gale mantém o ciclo (sym, contrato, padrão e stake base)', () => {
    const e = make({ stake: 1, galeMult: 2, maxGales: 2 }, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), L]);                 // loss → gale 1
    e.updateConfig({ stake: 5, windowSize: 200, contracts: [{ id: 'x', kind: 'under', digit: 7, enabled: true }] });
    const p = e.getView().paper;
    expect(p.galeLevel).toBe(1);
    expect(p.selection).toMatchObject({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), 7]);
    const rec = e.getView().paper.records[0];
    expect(rec).toMatchObject({ galeLevel: 1, baseStake: 1, stake: 2, key: KEY });
  });

  it('troca de seleção travada durante o gale; liberada depois', () => {
    const e = make({}, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), L]);
    expect(e.getView().paper.locked).toBe(true);
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLW' })).toMatchObject({ ok: false });
    expect(e.clearManual()).toMatchObject({ ok: false });
    feed(e, [...toDigits('WWWL'), 7]); // ganha o gale
    expect(e.getView().paper.locked).toBe(false);
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLW' }).ok).toBe(true);
  });

  it('ZERAR PAPEL zera saldo, registros e ciclo, mas não o histórico de ticks nem o controle', () => {
    const e = make({}, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, random(3000, 8));
    const controlBefore = e.getView().paper.controlAll.entries;
    e.resetPaper();
    const p = e.getView().paper;
    expect(p.balance).toBe(100);
    expect(p.records).toEqual([]);
    expect(p.galeLevel).toBe(0);
    expect(p.controlAll.entries).toBe(controlBefore);
    expect(e.getDigits(SYM).length).toBeGreaterThan(400);
  });

  it('saldo inicial configurável vale após ZERAR PAPEL', () => {
    const e = make({ paperBalanceStart: 250 }, random(400, 1));
    e.resetPaper();
    expect(e.getView().paper.balance).toBe(250);
  });

  it('stop loss do papel sobre o saldo de papel', () => {
    const e = make({ stopLoss: 1, maxGales: 0 }, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), L, ...toDigits('WWWL')]);
    const p = e.getView().paper;
    expect(p.phase).toBe('stopped');
    expect(p.stopReason).toMatch(/stop loss/i);
  });

  it('resumo do dia e por padrão no view', () => {
    const e = make({}, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), 7]);
    const p = e.getView().paper;
    expect(p.today).toMatchObject({ entries: 1, wins: 1, losses: 0 });
    expect(p.byPattern[0]).toMatchObject({ sym: SYM, key: KEY, pattern: 'WWWL', entries: 1 });
  });
});

describe('engine — grupo de controle', () => {
  it('roda em todos os contratos ativos e nunca mexe no saldo de papel', () => {
    const e = make({}, random(400, 1));
    feed(e, random(5000, 2));
    const p = e.getView().paper;
    expect(p.controlAll.entries).toBeGreaterThan(0);
    expect(p.balance).toBe(100);
    expect(p.records).toEqual([]);
  });

  it('mesma seed, mesmas entradas', () => {
    const a = make({}, random(400, 1)), b = make({}, random(400, 1));
    const ds = random(4000, 3);
    feed(a, ds); epoch = 100000 + 400; feed(b, ds);
    expect(a.getView().paper.controlAll).toEqual(b.getView().paper.controlAll);
  });

  it('sem padrão operado a taxa cai para 1/16', () => {
    const e = make({ contracts: [{ id: 'c', kind: 'over', digit: 1, enabled: true }] }, random(400, 1));
    feed(e, random(20000, 5));
    const entries = e.getView().paper.controlAll.entries;
    // com gale a entrada só abre quando livre: a taxa efetiva fica um pouco abaixo de 1/16
    expect(entries / 20000).toBeGreaterThan(0.03);
    expect(entries / 20000).toBeLessThan(1 / 16 + 0.01);
  }); // 20 mil ticks pelo engine inteiro: teste de lógica, o tempo é do labEngine
});

describe('engine — log e CSV', () => {
  it('exporta CSV com cabeçalho e as entradas de padrão e de controle', () => {
    const e = make({}, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), 7, ...random(3000, 6)]);
    const csv = e.exportTradesCSV();
    const lines = csv.split('\n');
    expect(lines[0]).toContain('modo,tipo,volatilidade,contrato,padrao');
    const kinds = new Set(lines.slice(1).map(l => l.split(',')[3]));
    expect(kinds.has('padrao')).toBe(true);
    expect(kinds.has('controle')).toBe(true);
  });
});

describe('engine — persistência do papel', () => {
  it('snapshot e restore preservam saldo e registros', () => {
    const e = make({}, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), 7]);
    const snap = JSON.parse(JSON.stringify(e.snapshotPaper()));
    const e2 = make({}, random(400, 1));
    e2.restorePaper(snap);
    expect(e2.getView().paper.balance).toBeCloseTo(100.2, 10);
    expect(e2.getView().paper.records).toHaveLength(1);
  });

  it('flush grava o papel no store e loadPaper devolve', async () => {
    const store = memoryTickStore();
    const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store, now: () => 0, seed: 1 });
    e.seed(SYM, random(400, 1).map((d, i) => ({ sym: SYM, epoch: 1 + i, digit: d })));
    e.setPayout(SYM, KEY, 0.2);
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), 7]);
    await e.flush();
    const e2 = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store, now: () => 0, seed: 1 });
    await e2.loadPaper();
    expect(e2.getView().paper.records).toHaveLength(1);
    expect(e2.getView().paper.balance).toBeCloseTo(100.2, 10);
  });
});

describe('engine — ranking de menor custo (9B)', () => {
  it('view traz a tabela de custo de todas as volatilidades × contratos, ordenada por |custo|', () => {
    const e = make({}, random(600, 1));
    e.setPayout('R_50', KEY, 0.2);   // −4,0¢
    e.setPayout('R_10', 'under:7', 0.5); // 0,7·0,5 − 0,3 = +5¢
    const rows = e.getView().cost;
    expect(rows).toHaveLength(14); // 7 sym × 2 contratos padrão
    const withCost = rows.filter(r => r.costPer1 !== null);
    for (let i = 1; i < withCost.length; i++) {
      expect(Math.abs(withCost[i - 1].costPer1!)).toBeLessThanOrEqual(Math.abs(withCost[i].costPer1!) + 1e-9);
    }
    expect(withCost.slice(0, 3).every(r => r.top3)).toBe(true);
    expect(rows[rows.length - 1].costPer1).toBeNull();
  });

  it('traz a taxa medida e n do histórico longo; reordena quando o payout muda', () => {
    const e = make({}, random(2000, 1));
    const before = e.getView().cost.find(r => r.sym === SYM && r.key === KEY)!;
    expect(before.n).toBe(2000);
    expect(before.measured).toBeGreaterThan(0.7);
    e.setPayout(SYM, KEY, 0.1);
    const after = e.getView().cost.find(r => r.sym === SYM && r.key === KEY)!;
    expect(after.costPer1).toBeCloseTo(0.8 * 0.1 - 0.2, 10);
    expect(Math.abs(after.costPer1!)).toBeGreaterThan(Math.abs(before.costPer1!));
  });

  it('o menor custo aparece primeiro mesmo com uma volatilidade só com payout', () => {
    const e = make({}, random(600, 1));
    const first = e.getView().cost[0];
    expect(first.sym).toBe(SYM);
    expect(first.costPer1).not.toBeNull();
  });
});

describe('engine — revisão da Fase 2', () => {
  function operated(e: PatternLabEngine) {
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    for (let i = 0; i < 6; i++) feed(e, [...toDigits('WWWL'), 7]);
    feed(e, random(600, 9));
  }
  const controlRows = (e: PatternLabEngine) => {
    const lines = e.exportTradesCSV().split('\n').slice(1).map(l => l.split(','));
    return lines.filter(c => c[3] === 'controle');
  };

  it('controle compara só os mesmos pares (sym × contrato) operados em papel', () => {
    const e = make({}, random(400, 1));
    operated(e);
    const rows = controlRows(e);
    expect(rows.some(c => c[5] === 'under:7')).toBe(true); // o controle roda nos dois
    const same = rows.filter(c => c[4] === SYM && c[5] === KEY);
    expect(e.getView().paper.control.entries).toBe(same.length);
  });

  it('sem entradas de papel o comparativo do controle fica vazio', () => {
    const e = make({}, random(400, 1));
    feed(e, random(600, 9));
    expect(controlRows(e).length).toBeGreaterThan(0);
    expect(e.getView().paper.control.entries).toBe(0);
    expect(e.getView().paper.controlAll.entries).toBe(controlRows(e).length);
  });

  it('o controle é gravado junto com o papel e volta após recarregar', () => {
    const e = make({}, random(400, 1));
    operated(e);
    const before = e.getView().paper.control;
    expect(before.entries).toBeGreaterThan(0);
    const e2 = make({}, random(400, 1));
    e2.restorePaper(JSON.parse(JSON.stringify(e.snapshotPaper())));
    expect(e2.getView().paper.control).toEqual(before);
    expect(controlRows(e2).length).toBe(controlRows(e).length);
  });

  it('ZERAR PAPEL não zera o controle', () => {
    const e = make({}, random(400, 1));
    operated(e);
    const n = controlRows(e).length;
    e.resetPaper();
    expect(controlRows(e).length).toBe(n);
  });

  it('padrão fora do ranking da janela: log com origem janela e métricas calculadas', () => {
    const e = make({ rankMinOcc: 1000 }, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), 7]);
    const m = e.getView().paper.records[0].meta;
    expect(m.origins).toEqual(['janela']);
    expect(m.rank).toBeNull();
    expect(m.wilson).not.toBeNull();
    expect(m.margin).not.toBeNull();
    expect(m.expectationPer1).not.toBeNull();
  });

  it('tick com entrada não reconstrói o SymView: a posição vem do último ranking calculado (#21)', () => {
    const e = make({}, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, toDigits('WWW'));
    // a tela acabou de calcular o ranking: é ele que o log leva como posição
    const shown = buildSymRanking(e.getView().syms[SYM], { topN: 1000, contractFilter: null, maxGales: DEFAULT_LAB_CONFIG.maxGales, galeMult: DEFAULT_LAB_CONFIG.galeMult }).exploratory;
    const idx = shown.findIndex(r => r.key === KEY && r.pattern === 'WWWL');
    expect(idx).toBeGreaterThanOrEqual(0);
    const eng = e as unknown as { buildSymView: (s: string) => unknown };
    const orig = eng.buildSymView.bind(e);
    let builds = 0;
    eng.buildSymView = (s: string) => { builds++; return orig(s); };
    feed(e, toDigits('L'));
    expect(builds).toBe(0);
    feed(e, [7]);
    const m = e.getView().paper.records[0].meta;
    expect(m.rank).toBe(idx + 1);
    expect(m.origins).toEqual(shown[idx].origins);
    expect(m.wilson).not.toBeNull();
  });

  it('padrão manual cadastrado fora do ranking: origem manual', () => {
    const e = make({ rankMinOcc: 1000, manualPatterns: [{ id: 'm1', pattern: 'LLLLW', contractKey: KEY, validate: false }] }, random(400, 1));
    const sel = e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLLW' });
    expect(sel.ok).toBe(true);
    feed(e, [...toDigits('LLLLW'), 7]);
    expect(e.getView().paper.records[0].meta.origins).toContain('manual');
  });

  it('entrada do controle leva a posição no ranking de custo', () => {
    const e = make({}, random(400, 1));
    feed(e, random(600, 9));
    const header = e.exportTradesCSV().split('\n')[0].split(',');
    const rows = controlRows(e).filter(c => c[4] === SYM);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(c => c[header.indexOf('posicao_custo')] !== '')).toBe(true);
  });
});

describe('engine — colunas "hoje" (#38)', () => {
  it('viram na meia-noite local mesmo sem tick nem entrada novos', () => {
    let now = new Date(2026, 10, 28, 23, 58).getTime();
    const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store: memoryTickStore(), now: () => now, seed: 1 });
    e.seed(SYM, random(400, 1).map((d, i) => ({ sym: SYM, epoch: 1 + i, digit: d })));
    e.setPayout(SYM, KEY, 0.2);
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), 7]);
    expect(e.getView().paper.today.entries).toBe(1);
    now = new Date(2026, 10, 29, 0, 1).getTime();
    expect(e.getView().paper.today.entries).toBe(0);
  });
});

describe('engine — ciclo do papel sobrevive a recarregar (#18)', () => {
  it('seleção, gale e stake voltam; o padrão reforma e o gale reentra no nível certo', () => {
    const a = make({}, random(400, 1));
    a.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(a, [...toDigits('WWWL'), L]);                // perde: gale 1
    expect(a.getView().paper.galeLevel).toBe(1);
    const snap = JSON.parse(JSON.stringify(a.snapshotPaper()));

    const b = make({}, random(400, 1));
    b.restorePaper(snap);
    const p = b.getView().paper;
    expect(p.selection).toMatchObject({ sym: SYM, key: KEY, pattern: 'WWWL' });
    expect(p.galeLevel).toBe(1);
    expect(p.locked).toBe(true);
    feed(b, toDigits('WWWL'));
    expect(b.getView().paper.phase).toBe('pending');
    feed(b, [7]);
    expect(b.getView().paper.records[0]).toMatchObject({ galeLevel: 1, stake: 2.1 });
  });

  it('o seed do histórico depois do restore reabastece o buffer: o padrão já formado nos últimos ticks não dispara sozinho', () => {
    const a = make({}, random(400, 1));
    a.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    const snap = JSON.parse(JSON.stringify(a.snapshotPaper()));
    const b = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store: memoryTickStore(), now: () => Date.UTC(2026, 10, 28, 15), seed: 1 });
    b.restorePaper(snap);
    b.setPayout(SYM, KEY, 0.2);
    b.seed(SYM, [...random(396, 1), ...toDigits('WWWL')].map((d, i) => ({ sym: SYM, epoch: 1 + i, digit: d })));
    expect(b.getView().paper.phase).toBe('waiting');
    feed(b, [W, W, W, L]);
    expect(b.getView().paper.phase).toBe('pending');
  });

  it('#38: seleção restaurada de contrato desativado ou tamanho fora da config é descartada com o ciclo', () => {
    const a = make({}, random(400, 1));
    a.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(a, [...toDigits('WWWL'), L]);
    const snap = JSON.parse(JSON.stringify(a.snapshotPaper()));

    const off = make({ contracts: DEFAULT_LAB_CONFIG.contracts.map(c => ({ ...c, enabled: false })), differAll: false }, random(400, 1));
    off.restorePaper(snap);
    expect(off.getView().paper).toMatchObject({ selection: null, galeLevel: 0, locked: false });

    const longer = make({ minLen: 5 }, random(400, 1));
    longer.restorePaper(snap);
    expect(longer.getView().paper.selection).toBeNull();

    const ok = make({}, random(400, 1));
    ok.restorePaper(snap);
    expect(ok.getView().paper.selection).not.toBeNull();
  });

  it('snapshot antigo sem operador carrega só o ledger', () => {
    const a = make({}, random(400, 1));
    const snap = JSON.parse(JSON.stringify(a.snapshotPaper()));
    delete snap.operator;
    const b = make({}, random(400, 1));
    expect(() => b.restorePaper(snap)).not.toThrow();
    expect(b.getView().paper.selection).toBeNull();
  });
});

describe('engine — contrato desativado com seleção do papel (#17)', () => {
  const without = (key: string) => DEFAULT_LAB_CONFIG.contracts.map(c => (`${c.kind}:${c.digit}` === key ? { ...c, enabled: false } : c));

  it('seleção sem ciclo aberto é solta', () => {
    const e = make({}, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    e.updateConfig({ contracts: without(KEY) });
    expect(e.getView().paper.selection).toBeNull();
  });

  it('seleção no meio do gale termina o ciclo (D29) e é solta no fim dele', () => {
    const e = make({}, random(400, 1));
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), L]);                 // gale 1
    e.updateConfig({ contracts: without(KEY) });
    expect(e.getView().paper.selection).not.toBeNull();
    feed(e, [...toDigits('WWWL'), 7]);                 // gale 1 vence com o payout guardado
    expect(e.getView().paper.records[0]).toMatchObject({ galeLevel: 1, result: 'WIN' });
    expect(e.getView().paper.selection).toBeNull();
  });
});

describe('engine — D2 vale entre sessões', () => {
  it('ticks de antes da liquidação não completam o padrão do gale depois de reabrir', () => {
    const ticks = random(400, 1).map((d, i) => ({ sym: SYM, epoch: 1 + i, digit: d }));
    const create = () => {
      const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store: memoryTickStore(), now: () => Date.UTC(2026, 10, 28, 15), seed: 1 });
      e.setPayout(SYM, KEY, 0.2);
      return e;
    };
    let ep = 401;
    const push = (e: PatternLabEngine, ds: number[]) => ds.forEach(d => { const t = { sym: SYM, epoch: ep++, digit: d }; ticks.push(t); e.onTick(t); });
    const a = create();
    a.seed(SYM, ticks);
    a.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' });
    push(a, [W, L, L, L, L, L]);                    // entra e perde no 5º L: gale 1
    expect(a.getView().paper.galeLevel).toBe(1);
    const snap = JSON.parse(JSON.stringify(a.snapshotPaper()));

    const b = create();
    b.restorePaper(snap);
    b.seed(SYM, ticks);
    push(b, [L, L, L]);
    expect(b.getView().paper.phase).toBe('waiting'); // só 3 L depois da liquidação
    push(b, [L]);
    expect(b.getView().paper.phase).toBe('pending');

    const c = create();                              // fechado enquanto 3 L passaram: eles contam
    c.restorePaper(snap);
    c.seed(SYM, ticks.filter(t => t.epoch <= ep - 2));
    c.onTick({ sym: SYM, epoch: ep - 1, digit: L });
    expect(c.getView().paper.phase).toBe('pending');
  });
});

describe('engine — controle com a lista de registros cheia', () => {
  it('liquidação nova continua sendo gravada e aparece na tela', async () => {
    const store = memoryTickStore();
    const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true, maxGales: 0 }, { store, now: () => Date.UTC(2026, 10, 28, 15), seed: 1 });
    e.setPayout(SYM, KEY, 0.2);
    const control = (e as unknown as { control: { pair(s: string, k: string): unknown; ledger: { add(r: unknown): void } } }).control;
    const meta = { kind: 'controle', origins: [], status: null, rank: null, patternLen: 0, wilson: null, margin: null, marginKind: 'estimada', expectationPer1: null, windowSize: 300, validationEntries: null, llr: null, costPer1: null, costRank: null };
    for (let i = 0; i < 2000; i++) control.ledger.add({ t: '2026-11-28T15:00:00.000Z', mode: 'PAPEL', sym: SYM, key: KEY, pattern: '', galeLevel: 0, baseStake: 1, stake: 1, payout: 0.2, entryDigit: 5, exitDigit: 7, result: 'WIN', profit: 0.2, meta });
    await e.flush();
    let ep = 1;
    for (const d of random(200, 3)) e.onTick({ sym: SYM, epoch: ep++, digit: d });
    const entries = e.getView().paper.controlAll.entries;
    expect(entries).toBeGreaterThan(0);
    await e.flush();
    const saved = await store.getState('bb2_lab_paper') as { control: { pairs: Record<string, { stats: { entries: number } }> } };
    expect(saved.control.pairs[`${SYM}|${KEY}`].stats.entries).toBe(entries);
  });
});

describe('engine — D2 ao operar de novo o mesmo padrão', () => {
  it('clicar outra vez no alvo travado não reaproveita os resultados de antes da liquidação', () => {
    const e = make({}, random(400, 1));
    const sel = { sym: SYM, key: KEY, pattern: 'WWWW' };
    e.selectManual(sel);
    feed(e, [L, W, W, W, W, W]);                    // entra e ganha no 5º W
    expect(e.getView().paper.records).toHaveLength(1);
    expect(e.selectManual(sel).ok).toBe(true);
    feed(e, [W, W, W]);
    expect(e.getView().paper.phase).toBe('waiting');
    feed(e, [W]);
    expect(e.getView().paper.phase).toBe('pending');
  });
});

describe('engine — D2 ao trocar de alvo e voltar', () => {
  it.each([
    ['outro padrão no meio', (e: PatternLabEngine) => { e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' }); }],
    ['destravar no meio', (e: PatternLabEngine) => { e.clearManual(); }],
  ])('%s: os resultados de antes da liquidação continuam sem valer', (_n, between) => {
    const e = make({}, random(400, 1));
    const sel = { sym: SYM, key: KEY, pattern: 'WWWW' };
    e.selectManual(sel);
    feed(e, [L, W, W, W, W, W]);                    // entra e ganha no 5º W
    between(e);
    expect(e.selectManual(sel).ok).toBe(true);
    feed(e, [W, W, W]);
    expect(e.getView().paper.phase).toBe('waiting');
    feed(e, [W]);
    expect(e.getView().paper.phase).toBe('pending');
  });
});

describe('engine — liquidação recuperada depois da meia-noite', () => {
  it('entra no dia do tick, não no da reconexão', () => {
    const midnight = new Date(2026, 10, 29).getTime();
    let now = midnight - 20_000;
    let ep = now / 1000 - 400;
    const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store: memoryTickStore(), now: () => now, seed: 1 });
    e.seed(SYM, random(400, 1).map(d => ({ sym: SYM, epoch: ep++, digit: d })));
    e.setPayout(SYM, KEY, 0.2);
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    for (const d of toDigits('WWWL')) e.onTick({ sym: SYM, epoch: ep++, digit: d });
    expect(e.getView().paper.phase).toBe('pending');
    now = midnight + 60_000;
    e.refill(SYM, [...e.getTicks(SYM), { sym: SYM, epoch: ep, digit: 7 }, { sym: SYM, epoch: now / 1000, digit: 3 }]);
    const p = e.getView().paper;
    expect(p.records[0]).toMatchObject({ result: 'WIN', t: new Date(ep * 1000).toISOString() });
    expect(p.today.entries).toBe(0);
  });
});

describe('engine — D2 depois de reabrir, destravar e escolher de novo', () => {
  it('a última liquidação do alvo restaurado continua valendo', () => {
    const a = make({}, random(400, 1));
    const sel = { sym: SYM, key: KEY, pattern: 'WWWW' };
    a.selectManual(sel);
    feed(a, [L, W, W, W, W, W]);                    // entra e ganha no 5º W
    const b = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store: memoryTickStore(), now: () => Date.UTC(2026, 10, 28, 15), seed: 1 });
    b.setPayout(SYM, KEY, 0.2);
    b.restorePaper(JSON.parse(JSON.stringify(a.snapshotPaper())));
    b.seed(SYM, a.getTicks(SYM));
    b.clearManual();
    b.selectManual(sel);
    feed(b, [W, W, W]);
    expect(b.getView().paper.phase).toBe('waiting');
    feed(b, [W]);
    expect(b.getView().paper.phase).toBe('pending');
  });
});
