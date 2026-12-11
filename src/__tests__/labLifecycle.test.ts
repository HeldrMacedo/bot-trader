import { describe, it, expect } from 'vitest';
import {
  PatternBook, TRANSITIONS, canTransition, patternId, validationStreaks,
  type BookCfg, type EntryInput,
} from '../app/services/patternLab/lifecycle';
import type { DiscoveryResult } from '../app/services/patternLab/discovery';
import { sprtBounds } from '../app/services/patternLab/stats';
import { DEFAULT_LAB_CONFIG, type LabStatus, type PatternStats } from '../app/services/patternLab/types';

const cfg: BookCfg = { ...DEFAULT_LAB_CONFIG, historyMax: 1000, maxActivePatterns: 3, sprtMinEntries: 50, sprtMaxEntries: 200 };
const ST: PatternStats = { occurrences: 40, wins: 38, losses: 2, rawAccuracy: 0.95, maxLossStreak: 1, minLossStreak: 1, avgLossStreak: 1, galeBusts: 0 };
const ctx = (epoch = 1000, seq = 5000, now = 1_700_000_000_000) => ({ epochOf: () => epoch, seqOf: () => seq, now });
const cand = (pattern: string, pValue = 0.0001, sym = 'R_100', key = 'over:1') => ({ sym, key, pattern, pValue, stats: ST });
const res = (...c: ReturnType<typeof cand>[]): DiscoveryResult => ({ N: 1000, candidates: c });
const win = (p0 = 0.8333): EntryInput => ({ win: true, p0, profit: 0.2, bust: false });
const loss = (p0 = 0.8333, bust = false): EntryInput => ({ win: false, p0, profit: -1, bust });
const ENT = { seq: 5100, now: 1_700_000_100_000, epoch: 1100 };

function bookWith(pattern = 'LLLL', c: BookCfg = cfg) {
  const b = new PatternBook();
  b.ingest(res(cand(pattern)), ctx(), c);
  return { b, id: patternId('R_100', 'over:1', pattern) };
}

describe('tabela de transições', () => {
  const allowed: [LabStatus, LabStatus][] = [
    ['candidato', 'em_prova'], ['em_prova', 'aprovado'], ['em_prova', 'reprovado'],
    ['aprovado', 'em_queda'], ['aprovado', 'suspenso'], ['em_queda', 'aprovado'], ['em_queda', 'suspenso'],
    ['suspenso', 'em_prova'], ['reprovado', 'candidato'],
  ];
  it.each(allowed)('%s → %s é permitida', (a, b) => expect(canTransition(a, b)).toBe(true));
  it('nenhuma outra transição existe (candidato não vai direto a aprovado)', () => {
    const all: LabStatus[] = ['candidato', 'em_prova', 'aprovado', 'em_queda', 'suspenso', 'reprovado'];
    for (const a of all) for (const b of all) {
      const ok = allowed.some(([x, y]) => x === a && y === b);
      expect(canTransition(a, b), `${a} → ${b}`).toBe(ok);
    }
    expect(Object.keys(TRANSITIONS)).toHaveLength(6);
  });
});

describe('ingest', () => {
  it('candidato nasce com corte, descoberta congelada e validação zerada', () => {
    const { b, id } = bookWith();
    const p = b.get(id)!;
    expect(p).toMatchObject({ status: 'candidato', origin: 'gerado', pinned: false, cutEpoch: 1000, createdSeq: 5000 });
    expect(p.discovery).toMatchObject({ pValue: 0.0001, N: 1000 });
    expect(p.discovery!.stats.occurrences).toBe(40);
    expect(p.validation).toMatchObject({ entries: 0, llr: 0, busts: 0 });
  });

  it('candidato já existente (qualquer status) é ignorado', () => {
    const { b, id } = bookWith();
    const r = b.ingest(res(cand('LLLL')), ctx(2000), cfg);
    expect(r.added).toBe(0);
    expect(b.get(id)!.cutEpoch).toBe(1000);
    expect(b.list()).toHaveLength(1);
  });

  it('limite: ao estourar, ficam os de menor p-valor (D16)', () => {
    const b = new PatternBook();
    b.ingest(res(cand('LLLL', 0.01), cand('WLLL', 0.02), cand('LWLL', 0.03)), ctx(), cfg);
    expect(b.list()).toHaveLength(3);
    b.ingest(res(cand('LLWL', 0.005)), ctx(), cfg);
    const pats = b.list().map(p => p.pattern).sort();
    expect(pats).toEqual(['LLLL', 'LLWL', 'WLLL']);
    const r = b.ingest(res(cand('WWLL', 0.9)), ctx(), cfg);
    expect(r.added).toBe(0);
    expect(b.list().map(p => p.pattern)).not.toContain('WWLL');
  });

  it('fixado nunca é removido pelo limite', () => {
    const b = new PatternBook();
    b.ingest(res(cand('LLLL', 0.5), cand('WLLL', 0.6), cand('LWLL', 0.7)), ctx(), cfg);
    b.pin(patternId('R_100', 'over:1', 'LWLL'), true);
    b.ingest(res(cand('LLWL', 0.001), cand('WWLL', 0.002)), ctx(), cfg);
    expect(b.get(patternId('R_100', 'over:1', 'LWLL'))).toBeTruthy();
  });

  it('EM PROVA também conta no limite, mas nunca é removido para abrir vaga', () => {
    const b = new PatternBook();
    b.ingest(res(cand('LLLL', 0.5), cand('WLLL', 0.6), cand('LWLL', 0.7)), ctx(), cfg);
    for (const p of ['LLLL', 'WLLL', 'LWLL']) b.recordEntry(patternId('R_100', 'over:1', p), win(), ENT, cfg);
    const r = b.ingest(res(cand('LLWL', 0.0001)), ctx(), cfg);
    expect(r.added).toBe(0);
    expect(b.list()).toHaveLength(3);
  });
});

describe('validação SPRT', () => {
  const { A, B } = sprtBounds(cfg.sprtAlpha, cfg.sprtBeta);

  it('primeira entrada leva CANDIDATO → EM PROVA', () => {
    const { b, id } = bookWith();
    b.recordEntry(id, win(), ENT, cfg);
    expect(b.get(id)!.status).toBe('em_prova');
    expect(b.get(id)!.validation.entries).toBe(1);
  });

  it('LLR cruza A só com piso de entradas: aprova no índice esperado', () => {
    const { b, id } = bookWith();
    let n = 0;
    while (b.get(id)!.status !== 'aprovado' && n < 500) { b.recordEntry(id, win(), ENT, cfg); n++; }
    const p = b.get(id)!;
    expect(p.status).toBe('aprovado');
    expect(n).toBeGreaterThanOrEqual(cfg.sprtMinEntries);
    expect(p.validation.llr).toBeGreaterThanOrEqual(A);
    expect(p.approval).toMatchObject({ entries: n, accuracy: 1 });
  });

  it('o piso de entradas segura a aprovação mesmo com o LLR já acima de A', () => {
    const low: BookCfg = { ...cfg, sprtMinEntries: 50 };
    const { b, id } = bookWith('LLLL', low);
    // p0 = 0,5: cada vitória soma ln(0,53/0,5) ≈ 0,058; A é cruzado na 48ª entrada, antes do piso de 50
    for (let i = 0; i < 49; i++) b.recordEntry(id, win(0.5), ENT, low);
    expect(b.get(id)!.validation.llr).toBeGreaterThanOrEqual(A);
    expect(b.get(id)!.status).toBe('em_prova');
    b.recordEntry(id, win(0.5), ENT, low);
    expect(b.get(id)!.status).toBe('aprovado');
  });

  it('estouro acima do limite reprova na hora (a aprovação ficou impossível)', () => {
    const strict = { ...cfg, approveMaxBusts: 0 };
    const { b, id } = bookWith('LLLL', strict);
    b.recordEntry(id, loss(0.8333, true), ENT, strict);
    const p = b.get(id)!;
    expect(p.status).toBe('reprovado');
    expect(p.validation.busts).toBe(1);
    expect(p.log.at(-1)!.text).toMatch(/estouros acima do limite/);
  });

  it('estouros dentro do limite não reprovam', () => {
    const { b, id } = bookWith('LLLL', { ...cfg, approveMaxBusts: 1 });
    b.recordEntry(id, loss(0.8333, true), ENT, { ...cfg, approveMaxBusts: 1 });
    expect(b.get(id)!.status).toBe('em_prova');
  });

  it('LLR ≤ B reprova e entra em quarentena', () => {
    const { b, id } = bookWith();
    let n = 0;
    while (b.get(id)!.status !== 'reprovado' && n < 100) { b.recordEntry(id, loss(), ENT, cfg); n++; }
    const p = b.get(id)!;
    expect(p.status).toBe('reprovado');
    expect(p.validation.llr).toBeLessThanOrEqual(B);
    expect(p.rejectedAtEpoch).toBe(ENT.epoch);
    expect(b.rejectionCount(id)).toBe(1);
  });

  it('teto de entradas sem decidir reprova', () => {
    const { b, id } = bookWith();
    // alterna para o LLR ficar entre B e A: 5 W para cada 1 L com p0 0,8333 não cruza nada
    let i = 0;
    while (b.get(id)!.status === 'candidato' || b.get(id)!.status === 'em_prova') {
      b.recordEntry(id, i % 6 === 5 ? loss() : win(), ENT, cfg);
      if (++i > 400) break;
    }
    const p = b.get(id)!;
    expect(p.status).toBe('reprovado');
    expect(p.validation.entries).toBe(cfg.sprtMaxEntries);
  });

  it('estatísticas de descoberta não mudam com a validação', () => {
    const { b, id } = bookWith();
    const before = JSON.stringify(b.get(id)!.discovery);
    for (let i = 0; i < 50; i++) b.recordEntry(id, i % 12 === 11 ? loss() : win(), ENT, cfg);
    expect(JSON.stringify(b.get(id)!.discovery)).toBe(before);
    expect(b.get(id)!.validation.entries).toBe(50);
  });
});

describe('quarentena e fixado', () => {
  function rejected(c: BookCfg = cfg) {
    const { b, id } = bookWith('LLLL', c);
    for (let i = 0; i < 60 && b.get(id)!.status !== 'reprovado'; i++) b.recordEntry(id, loss(), ENT, c);
    return { b, id };
  }

  const rel = (oldest: number | null, newest = 9999, seq = ENT.seq + 5000) =>
    ({ oldestEpochOf: () => oldest, newestEpochOf: () => newest, seqOf: () => seq, now: ENT.now });

  it('reprovado bloqueia a redescoberta até o histórico inteiro ser renovado (D8)', () => {
    const { b, id } = rejected();
    expect(b.ingest(res(cand('LLLL')), ctx(2000, ENT.seq + 999), cfg).added).toBe(0);
    b.release(rel(ENT.epoch));
    expect(b.get(id)).toBeTruthy();
    b.release(rel(null));
    expect(b.get(id)).toBeTruthy();
    b.release(rel(ENT.epoch + 1));
    expect(b.get(id)).toBeUndefined();
    expect(b.ingest(res(cand('LLLL')), ctx(3000, ENT.seq + 1000), cfg).added).toBe(1);
    expect(b.get(id)!.status).toBe('candidato');
    expect(b.rejectionCount(id)).toBe(1);
  });

  it('a quarentena sobrevive a recarregar (conta por epoch, não por contador da sessão)', () => {
    const { b, id } = rejected();
    const b2 = new PatternBook();
    b2.restore(JSON.parse(JSON.stringify(b.snapshot())));
    b2.release(rel(ENT.epoch));
    expect(b2.get(id)).toBeTruthy();
    b2.release(rel(ENT.epoch + 1));
    expect(b2.get(id)).toBeUndefined();
  });

  it('reprovado gravado sem epoch (versão antiga) recomeça a quarentena no último tick', () => {
    const { b, id } = rejected();
    const snap = JSON.parse(JSON.stringify(b.snapshot()));
    delete snap.patterns[0].rejectedAtEpoch;
    snap.patterns[0].rejectedAtSeq = 5100;
    const b2 = new PatternBook();
    b2.restore(snap);
    b2.release(rel(ENT.epoch + 10, 5000));
    expect(b2.get(id)).toBeTruthy();
    b2.release(rel(5001, 6000));
    expect(b2.get(id)).toBeUndefined();
  });

  it('fixado durante a quarentena não é apagado: volta a CANDIDATO com novo corte', () => {
    const { b, id } = rejected();
    b.pin(id, true);
    b.release(rel(ENT.epoch + 1, 7777));
    const p = b.get(id)!;
    expect(p.status).toBe('candidato');
    expect(p.cutEpoch).toBe(7777);
    expect(p.validation.llr).toBe(0);
  });

  it('fixado reprovado volta a CANDIDATO com novo corte e LLR 0', () => {
    const { b, id } = bookWith();
    b.pin(id, true);
    for (let i = 0; i < 60 && b.rejectionCount(id) === 0; i++) b.recordEntry(id, loss(), ENT, cfg);
    const p = b.get(id)!;
    expect(p.status).toBe('candidato');
    expect(p.pinned).toBe(true);
    expect(p.validation).toMatchObject({ entries: 0, llr: 0, busts: 0 });
    expect(p.cutEpoch).toBe(ENT.epoch);
    expect(b.rejectionCount(id)).toBe(1);
  });

  it('remove respeita o cadeado', () => {
    const { b, id } = bookWith();
    b.pin(id, true);
    expect(b.remove(id)).toBe(false);
    b.pin(id, false);
    expect(b.remove(id)).toBe(true);
    expect(b.get(id)).toBeUndefined();
  });
});

describe('reavaliação contínua e suspensão', () => {
  const rc: BookCfg = { ...cfg, rollingWindow: 60, reevalEvery: 10, fallingToSuspend: 3, suspendMinEntries: 30, suspendDropPts: 15, sprtMinEntries: 50 };
  /** Isola a regra da janela móvel (a) da regra de queda de assertividade (b). */
  const onlyRolling: BookCfg = { ...rc, suspendDropPts: 100 };

  function approved() {
    const { b, id } = bookWith('LLLL', rc);
    for (let i = 0; i < 80 && b.get(id)!.status !== 'aprovado'; i++) b.recordEntry(id, win(), ENT, rc);
    expect(b.get(id)!.status).toBe('aprovado');
    return { b, id };
  }
  const seventy = (i: number) => i % 10 < 7;
  const feed = (b: PatternBook, id: string, outcomes: boolean[], c: BookCfg = rc) =>
    outcomes.forEach(w => b.recordEntry(id, w ? win() : loss(), ENT, c));

  it('acertos altos mantêm APROVADO', () => {
    const { b, id } = approved();
    feed(b, id, Array(40).fill(true), onlyRolling);
    expect(b.get(id)!.status).toBe('aprovado');
  });

  it('Wilson da janela móvel abaixo do empate leva a EM QUEDA', () => {
    const { b, id } = approved();
    let n = 0;
    while (b.get(id)!.status === 'aprovado' && n < 60) { feed(b, id, [seventy(n)], onlyRolling); n++; }
    expect(b.get(id)!.status).toBe('em_queda');
    expect(b.get(id)!.fallingStreak).toBe(1);
  });

  it('após fallingToSuspend reavaliações seguidas abaixo do empate, SUSPENSO', () => {
    const { b, id } = approved();
    const seen = new Set<string>();
    for (let n = 0; n < 120 && b.get(id)!.status !== 'suspenso'; n++) {
      feed(b, id, [seventy(n)], onlyRolling);
      seen.add(b.get(id)!.status);
    }
    expect(seen.has('em_queda')).toBe(true);
    expect(b.get(id)!.status).toBe('suspenso');
    expect(b.get(id)!.fallingStreak).toBe(3);
  });

  it('volta acima do empate: EM QUEDA → APROVADO e zera a sequência', () => {
    const { b, id } = approved();
    for (let n = 0; n < 60 && b.get(id)!.status === 'aprovado'; n++) feed(b, id, [seventy(n)], onlyRolling);
    expect(b.get(id)!.status).toBe('em_queda');
    const patient: BookCfg = { ...onlyRolling, fallingToSuspend: 99 };
    feed(b, id, Array(120).fill(true), patient);
    expect(b.get(id)!.status).toBe('aprovado');
    expect(b.get(id)!.fallingStreak).toBe(0);
  });

  it('D9b: assertividade pós-aprovação 15 pts abaixo da da aprovação suspende (após 30 entradas)', () => {
    const { b, id } = approved();
    // acerto de aprovação = 1,0; 80% em 30 entradas pós-aprovação ⇒ queda de 20 pts
    const post = Array.from({ length: 30 }, (_, i) => i % 5 !== 0);
    feed(b, id, post.slice(0, 29));
    expect(b.get(id)!.status).not.toBe('suspenso');
    feed(b, id, post.slice(29));
    expect(b.get(id)!.status).toBe('suspenso');
    expect(b.get(id)!.log.some(l => /assertividade/i.test(l.text))).toBe(true);
  });

  it('SUSPENSO não recebe mais entradas', () => {
    const { b, id } = approved();
    feed(b, id, Array.from({ length: 30 }, (_, i) => i % 5 !== 0));
    const n = b.get(id)!.validation.entries;
    feed(b, id, [true, true]);
    expect(b.get(id)!.validation.entries).toBe(n);
  });

  it('Reativar leva a EM PROVA com LLR 0 e novo corte, nunca direto a APROVADO', () => {
    const { b, id } = approved();
    feed(b, id, Array.from({ length: 30 }, (_, i) => i % 5 !== 0));
    expect(b.get(id)!.status).toBe('suspenso');
    expect(b.reactivate(id, ENT, rc)).toBe(true);
    const p = b.get(id)!;
    expect(p.status).toBe('em_prova');
    expect(p.validation).toMatchObject({ entries: 0, llr: 0 });
    expect(p.cutEpoch).toBe(ENT.epoch);
    expect(p.approval).toBeNull();
    expect(b.reactivate(id, ENT, rc)).toBe(false);
  });
});

describe('importação e exportação', () => {
  it('snapshot → restore preserva tudo, rejeições incluídas', () => {
    const { b, id } = bookWith();
    for (let i = 0; i < 10; i++) b.recordEntry(id, win(), ENT, cfg);
    b.pin(id, true);
    const snap = JSON.parse(JSON.stringify(b.snapshot()));
    const c = new PatternBook();
    c.restore(snap);
    expect(c.get(id)).toEqual(b.get(id));
  });

  it('restore nunca lança e ignora lixo', () => {
    const c = new PatternBook();
    for (const bad of [null, undefined, 3, 'x', {}, { patterns: 'x' }, { patterns: [null, 1, {}] }]) {
      expect(() => c.restore(bad)).not.toThrow();
    }
    expect(c.list()).toEqual([]);
  });

  it('adicionar manual cria candidato de origem manual, sem descoberta', () => {
    const b = new PatternBook();
    expect(b.addManual('R_100', 'over:1', 'LLLL', ctx(), cfg)).toBe(true);
    expect(b.addManual('R_100', 'over:1', 'LLLL', ctx(), cfg)).toBe(false);
    const p = b.get(patternId('R_100', 'over:1', 'LLLL'))!;
    expect(p).toMatchObject({ origin: 'manual', status: 'candidato', discovery: null });
  });

  it('restore completa campos ausentes ou inválidos: entrada seguinte não lança nem vira NaN', () => {
    const b = new PatternBook();
    b.restore({ patterns: [
      { id: 'R_100|over:1|WWWW', sym: 'R_100', key: 'over:1', pattern: 'WWWW', status: 'aprovado', cutEpoch: 0, validation: {}, rolling: '', log: [] },
      { id: 'R_100|over:1|LLLL', sym: 'R_100', key: 'over:1', pattern: 'LLLL', status: 'em_prova', cutEpoch: 0, validation: { entries: 'x', llr: null }, rolling: '', log: [], origin: 'hacker' },
    ] });
    expect(() => b.recordEntry('R_100|over:1|WWWW', win(), ENT, cfg)).not.toThrow();
    expect(b.get('R_100|over:1|WWWW')!.postApproval.entries).toBe(1);
    b.recordEntry('R_100|over:1|LLLL', loss(), ENT, cfg);
    const p = b.get('R_100|over:1|LLLL')!;
    expect(Number.isFinite(p.validation.llr)).toBe(true);
    expect(p.validation.entries).toBe(1);
    expect(p.origin).toBe('gerado');
  });

  it('restore descarta id que não bate com sym|contrato|padrão', () => {
    const b = new PatternBook();
    b.restore({ patterns: [{ id: 'x', sym: 'R_100', key: 'over:1', pattern: 'WWWW', status: 'candidato', cutEpoch: 0, validation: {}, rolling: '', log: [] }] });
    expect(b.list()).toHaveLength(0);
  });
});


describe('z do Wilson na reavaliação (#25)', () => {
  const base: BookCfg = { ...cfg, rollingWindow: 60, reevalEvery: 10, fallingToSuspend: 3, suspendDropPts: 100, sprtMinEntries: 50 };
  function run(z: number) {
    const c: BookCfg = { ...base, z };
    const { b, id } = bookWith('LLLL', c);
    for (let i = 0; i < 80 && b.get(id)!.status !== 'aprovado'; i++) b.recordEntry(id, win(), ENT, c);
    // 91,7% de acerto: Wilson(z=1,96) ≈ 0,819 < empate 0,833; Wilson(z=1) ≈ 0,874 > empate
    for (let i = 0; i < 120; i++) b.recordEntry(id, i % 12 === 11 ? loss() : win(), ENT, c);
    return b.get(id)!.status;
  }
  it('z do config vale na janela móvel', () => {
    expect(run(1.96)).not.toBe('aprovado');
    expect(run(1)).toBe('aprovado');
  });
});

describe('clamp do SPRT (#27)', () => {
  it('sprtMaxEntries nunca fica abaixo de sprtMinEntries', async () => {
    const { clampLabConfig } = await import('../app/services/patternLab/contracts');
    const c = clampLabConfig({ sprtMinEntries: 500, sprtMaxEntries: 200 });
    expect(c.sprtMaxEntries).toBeGreaterThanOrEqual(c.sprtMinEntries);
  });
});

describe('remover REPROVADO não pula a quarentena (#23)', () => {
  it('remove recusa um REPROVADO: a quarentena continua até o histórico renovar', () => {
    const { b, id } = bookWith();
    for (let i = 0; i < 60 && b.get(id)!.status !== 'reprovado'; i++) b.recordEntry(id, loss(), ENT, cfg);
    expect(b.get(id)!.status).toBe('reprovado');
    expect(b.remove(id)).toBe(false);
    expect(b.get(id)).toBeTruthy();
    expect(b.ingest(res(cand('LLLL')), ctx(2000, ENT.seq + 5), cfg).added).toBe(0);
  });
});

describe('LIMPAR respeita o cadeado e manuais não ocupam vaga (#28)', () => {
  it('clear mantém os fixados', () => {
    const b = new PatternBook();
    b.ingest(res(cand('LLLL'), cand('WLLL')), ctx(), cfg);
    b.pin(patternId('R_100', 'over:1', 'LLLL'), true);
    expect(b.clear({})).toBe(1);
    expect(b.get(patternId('R_100', 'over:1', 'LLLL'))).toBeTruthy();
    expect(b.get(patternId('R_100', 'over:1', 'WLLL'))).toBeUndefined();
  });

  it('padrões manuais/importados não contam no limite de ativos', () => {
    const b = new PatternBook();
    for (const p of ['LLLL', 'WLLL', 'LWLL', 'LLWL']) b.addManual('R_100', 'over:1', p, ctx(), cfg);
    expect(b.ingest(res(cand('WWLL', 0.01), cand('LWWL', 0.02), cand('LLWW', 0.03)), ctx(), cfg).added).toBe(3);
  });

  it('gerados exportados e reimportados (origin gerado, sem discovery) também não contam', () => {
    const b = new PatternBook();
    for (const p of ['LLLL', 'WLLL', 'LWLL', 'LLWL']) b.addManual('R_100', 'over:1', p, ctx(), cfg, { origin: 'gerado' });
    expect(b.ingest(res(cand('WWLL', 0.01), cand('LWWL', 0.02), cand('LLWW', 0.03)), ctx(), cfg).added).toBe(3);
  });

  it('LIMPAR por contrato mantém o REPROVADO em quarentena (os ticks ficam, a descoberta o reencontraria)', () => {
    const { b, id } = bookWith();
    for (let i = 0; i < 60 && b.get(id)!.status !== 'reprovado'; i++) b.recordEntry(id, loss(), ENT, cfg);
    expect(b.get(id)!.status).toBe('reprovado');
    b.clear({ key: 'over:1' });
    expect(b.get(id)?.status).toBe('reprovado');
    expect(b.ingest(res(cand('LLLL')), ctx(2000, ENT.seq + 5), cfg).added).toBe(0);
  });

  it('LIMPAR geral (ticks apagados) leva o REPROVADO junto', () => {
    const { b, id } = bookWith();
    for (let i = 0; i < 60 && b.get(id)!.status !== 'reprovado'; i++) b.recordEntry(id, loss(), ENT, cfg);
    b.clear({});
    expect(b.get(id)).toBeUndefined();
  });
});

// Dívida 42: a sequência de losses do filtro e da linha validada vem da validação sombra, nunca da descoberta.
describe('sequência de losses fora da amostra', () => {
  it('conta máximo, mínimo e média das sequências de losses das entradas de validação', () => {
    const { b, id } = bookWith();
    for (const e of [loss(), loss(), win(), loss()]) b.recordEntry(id, e, ENT, cfg);
    expect(validationStreaks(b.get(id)!.validation)).toEqual({ max: 2, min: 1, avg: 1.5 });
  });

  it('sem losses tudo é zero', () => {
    const { b, id } = bookWith();
    b.recordEntry(id, win(), ENT, cfg);
    expect(validationStreaks(b.get(id)!.validation)).toEqual({ max: 0, min: 0, avg: 0 });
  });

  it('snapshot antigo, sem os campos novos, restaura com zero e segue contando', () => {
    const { b, id } = bookWith();
    const snap = b.snapshot() as { patterns: Array<{ validation: Record<string, unknown> }> };
    for (const p of snap.patterns) for (const k of Object.keys(p.validation)) if (/[Rr]un/.test(k)) delete p.validation[k];
    const r = new PatternBook();
    r.restore(snap);
    expect(validationStreaks(r.get(id)!.validation)).toEqual({ max: 0, min: 0, avg: 0 });
    r.recordEntry(id, loss(), ENT, cfg);
    expect(validationStreaks(r.get(id)!.validation).max).toBe(1);
  });

});

describe('PatternBook — padrões de dígito (spec dígitos 4.3 e 5.5)', () => {
  const ctx = { epochOf: () => 500, seqOf: () => 0, now: 1 };

  it('addDigit cria CANDIDATO com origem digitos, corte agora e sem duplicar', () => {
    const b = new PatternBook();
    expect(b.addDigit('R_100', 'over:1', '587', ctx)).toBe(true);
    expect(b.addDigit('R_100', 'over:1', '587', ctx)).toBe(false);
    const p = b.get(patternId('R_100', 'over:1', '587'))!;
    expect(p).toMatchObject({ origin: 'digitos', status: 'candidato', cutEpoch: 500, discovery: null });
    expect(p.log[0].text).toMatch(/ranking de dígitos/);
    expect(b.digitActiveCount()).toBe(1);
  });

  it('snapshot → restore mantém a origem digitos e a sequência', () => {
    const b = new PatternBook();
    b.addDigit('R_100', 'over:1', '090', ctx);
    const b2 = new PatternBook();
    b2.restore(JSON.parse(JSON.stringify(b.snapshot())));
    expect(b2.get(patternId('R_100', 'over:1', '090'))).toMatchObject({ origin: 'digitos', pattern: '090' });
  });

  it('padrão de dígito não ocupa o limite de ativos da descoberta W/L', () => {
    const b = new PatternBook();
    b.addDigit('R_100', 'over:1', '587', ctx);
    const st: PatternStats = { occurrences: 40, wins: 38, losses: 2, rawAccuracy: 0.95, maxLossStreak: 1, minLossStreak: 1, avgLossStreak: 1, galeBusts: 0 };
    const r = b.ingest({ N: 10, candidates: [{ sym: 'R_100', key: 'over:1', pattern: 'WWLL', pValue: 0.001, stats: st }] }, ctx, { ...DEFAULT_LAB_CONFIG, maxActivePatterns: 1 });
    expect(r.added).toBe(1);
  });
});
