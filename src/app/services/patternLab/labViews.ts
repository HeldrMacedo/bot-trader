import { MARKETS } from '../derivMarkets';
import type { ControlGroup, ControlTotals } from './control';
import type { CostTableRow } from './cost';
import type { OperatorPhase, OperatorSelection, PaperOperator } from './decision';
import type { ContractSummary, DaySummary, LedgerTotals, PaperLedger, PatternSummary } from './ledger';
import { activeContractKeys, theoreticalP } from './contracts';
import type { LabPattern, ValidationStats } from './lifecycle';
import { sprtBounds, wilsonLowerBound } from './stats';
import { compareRanked, mergeOrigins } from './ranking';
import { breakEven, isForming, naturalRate, normalizePattern, rawMaxLossRun, scanPatterns, scorePattern, toTape, validatePattern } from './patternMath';
import { neededTicksFor, type DigitLabView } from '../digitLab/DigitLabAnalyzer';
import { patternFamily } from './patternKind';
import type { LabConfig, LabMode, LabStatus, LabTick, LabTradeRecord, PatternOrigin, PatternStats, ScoredStats } from './types';

/**
 * Montadores das views do laboratório (dívida 45): funções puras que recebem o estado do engine
 * por parâmetro. O engine guarda o estado e os caches; aqui só se monta o que a tela lê.
 */

const TAPE_LEN = 60;
const MAX_ROWS_PER_CONTRACT = 30;
/** Entradas de papel e do REAL que a view leva (mais novas primeiro). */
export const PAPER_RECORDS_IN_VIEW = 100;

export interface ContractView {
  key: string;
  naturalRate: number;
  theoretical: number;
  payout: number | null;
  breakEven: number | null;
  /** Últimos 60 resultados, em W/L. */
  tape: string;
  maxRawLossRun: number;
}

export interface WindowPatternView {
  key: string;
  pattern: string;
  stats: ScoredStats;
  /** O fim da fita já tem o prefixo do padrão: falta 1 tick para completar. */
  forming: boolean;
  /** Etiquetas de origem, fundidas quando o mesmo padrão tem várias. */
  origins: PatternOrigin[];
}

export interface SymView {
  sym: string;
  collecting: { have: number; need: number } | null;
  historyCount: number;
  lastEpoch: number | null;
  contracts: ContractView[];
  /** Ranking exploratório da janela (não validado): até 30 por contrato, melhores primeiro. */
  windowPatterns: WindowPatternView[];
  /** Padrões do livro (`contrato|padrão`) com o prefixo no fim da fita: falta 1 tick para disparar. */
  formingBook: string[];
}

export interface ExecView {
  mode: LabMode;
  /** Troca pedida no meio de um ciclo: vale quando o ciclo termina. */
  pendingMode: LabMode | null;
  exec: 'auto' | 'manual';
  /** Nível de gale do ciclo em andamento (0 = fora de ciclo); a tela mostra "Encerrar ciclo". */
  galeLevel: number;
  /** Texto do automático: `Aguardando padrão validado`, `Operando …`, etc. */
  status: string;
  /** Motivo da última recusa da porta do REAL (stop, trava, conferência de ordem…). */
  gateReason: string | null;
  pauses: { sym: string; remainingMs: number }[];
  realReady: boolean;
  /** O REAL foi desligado pelo sistema (conta trocada, trava perdida): motivo para o aviso. */
  revoked: string | null;
  /** Loss virtual (plano 2026-12-10): padrão travado no manual; todos os contados no automático. */
  virtualLoss: VirtualLossItem[];
}

export interface VirtualLossItem {
  id: string; sym: string; key: string; pattern: string;
  count: number; need: number; seen: number; open: boolean;
}

/** Linha de um padrão de dígito do livro no card da volatilidade (spec dígitos 6). */
export interface DigitPatternRow {
  id: string;
  key: string;
  seq: string;
  status: LabStatus;
  /** Ciclos no histórico inteiro, do último ranking; null se a sequência saiu do ranking. */
  cycles: number | null;
  /** Lucro na Descoberta, na Seleção e na Validação, do último ranking. */
  profit: [number | null, number | null, number | null];
  validationEntries: number;
  validatedAccuracy: number | null;
  /** Os 2 últimos dígitos batem com o começo da sequência: falta 1 tick para formar. */
  forming: boolean;
}

export interface DigitSymView {
  sym: string;
  /** Ticks que a última análise usou; 0 antes dela. */
  ticks: number;
  /** Ticks no histórico agora: base do aviso de histórico curto. */
  historySize: number;
  neededTicks: number;
  payoutSource: 'real' | 'fixo';
  patterns: DigitPatternRow[];
  /** Por que não há padrão de dígito desta volatilidade no livro; null quando há. */
  reason: string | null;
}

export interface PaperView {
  balance: number;
  start: number;
  pnl: number;
  today: DaySummary;
  selection: OperatorSelection | null;
  phase: OperatorPhase;
  locked: boolean;
  galeLevel: number;
  curStake: number;
  busts: number;
  skippedNoPayout: number;
  stopReason: string | null;
  /** Últimas entradas de papel (mais novas primeiro). */
  records: LabTradeRecord[];
  /** Entradas REAL (sem saldo de papel), mais novas primeiro. */
  realRecords: LabTradeRecord[];
  /** Resumos do REAL, separados do papel (item 16). */
  real: { today: DaySummary; byPattern: PatternSummary[]; pnl: number; totals: LedgerTotals; byContract: ContractSummary[] };
  byPattern: PatternSummary[];
  /** Padrões operados em papel × controle aleatório, em $ por $1 de stake base. */
  operated: { entries: number; wins: number; hitRate: number | null; unitPnl: number };
  /** Controle só nos pares sym × contrato que o papel operou (comparação justa, item 9). */
  control: ControlTotals;
  /** Controle em todos os pares ativos. */
  controlAll: ControlTotals;
}

export interface GeneratedPatternView {
  id: string;
  sym: string;
  key: string;
  pattern: string;
  origin: LabPattern['origin'];
  status: LabStatus;
  pinned: boolean;
  cutEpoch: number;
  createdAt: number;
  pValue: number | null;
  /** Estatísticas de descoberta, congeladas (nunca se misturam com `validation`). */
  discovery: { pValue: number; N: number; stats: PatternStats } | null;
  validation: ValidationStats;
  sprt: { llr: number; A: number; B: number; entries: number };
  /** Métricas VALIDADAS (fora da amostra); null sem entradas ou sem payout. */
  validatedAccuracy: number | null;
  validatedWilson: number | null;
  validatedMargin: number | null;
  validatedExpectation: number | null;
  rejections: number;
  fallingStreak: number;
  rollingN: number;
  approval: LabPattern['approval'];
  log: LabPattern['log'];
}

export interface GeneratedView {
  discoveryOn: boolean;
  running: boolean;
  /** Última rodada da descoberta: N testes, FDR e quantos o BH aprovou. */
  round: { N: number; q: number; approved: number; at: number } | null;
  patterns: GeneratedPatternView[];
  counts: Record<LabStatus, number>;
  rejectionsTotal: number;
  discardedNoPayout: number;
  /** Dígitos acumulados por volatilidade. */
  digits: Record<string, number>;
  /** Worker da descoberta falhou: rodadas automáticas puladas (GERAR AGORA segue, na thread principal). */
  workerBroken: boolean;
}

export interface LabView {
  syms: Record<string, SymView>;
  /** Modo Dígitos: padrões de dígito do livro e o estado da análise, por volatilidade. */
  digits: Record<string, DigitSymView>;
  keys: string[];
  windowSize: number;
  paper: PaperView;
  /** Ranking de menor custo (9B): todas as volatilidades × contratos ativos. */
  cost: CostTableRow[];
  generated: GeneratedView;
  exec: ExecView;
}

export interface SymViewInput {
  sym: string;
  cfg: LabConfig;
  history: LabTick[];
  /** Payouts do sym por contrato. */
  payouts: Record<string, number | null> | undefined;
  book: LabPattern[];
}

export interface DigitSymViewInput {
  sym: string;
  cfg: LabConfig;
  /** Último ranking de dígitos do sym; undefined antes da primeira análise. */
  view: DigitLabView | undefined;
  historySize: number;
  book: LabPattern[];
  /** Últimos dígitos do sym (bastam os 2 últimos). */
  lastDigits: number[];
  digitActiveCount: number;
}

export interface GeneratedViewInput {
  cfg: LabConfig;
  patterns: LabPattern[];
  payouts: Record<string, Record<string, number | null>>;
  rejectionCount(id: string): number;
  totalRejections: number;
  historyLength(sym: string): number;
  running: boolean;
  workerBroken: boolean;
  round: GeneratedView['round'];
}

export interface PaperViewInput {
  operator: PaperOperator;
  ledger: PaperLedger;
  control: ControlGroup;
  /** Relógio em ms. */
  now: number;
}

export function buildSymView(i: SymViewInput): SymView {
  const { sym, cfg, history: h } = i;
  const need = cfg.windowSize + 1;
  const have = Math.min(h.length, need);
  const collecting = h.length < need ? { have, need } : null;
  // até maxLen ticks antes da janela: padrão que começa antes dela conta se a entrada cair dentro (#16)
  const lookDigits = h.slice(-(cfg.windowSize + cfg.maxLen)).map(t => t.digit);
  const off = Math.max(0, lookDigits.length - cfg.windowSize);
  const keys = activeContractKeys(cfg);
  const contracts: ContractView[] = [];
  const rows: WindowPatternView[] = [];
  const formingBook: string[] = [];
  const book = i.book.filter(p => p.sym === sym && p.status !== 'reprovado' && patternFamily(p.pattern) === 'wl');

  for (const key of keys) {
    const payout = i.payouts?.[key] ?? null;
    const lookTape = toTape(lookDigits, key);
    const tape = lookTape.slice(off);
    const natural = naturalRate(tape);
    contracts.push({
      key, naturalRate: natural, theoretical: theoreticalP(key), payout,
      breakEven: breakEven(payout),
      tape: tape.slice(-TAPE_LEN).map(w => (w ? 'W' : 'L')).join(''),
      maxRawLossRun: rawMaxLossRun(tape),
    });
    if (collecting) continue;

    const scanned = scanPatterns(lookTape, cfg.minLen, cfg.maxLen, cfg.maxGales, off);
    const perContract: WindowPatternView[] = [];
    for (const [pattern, st] of scanned) {
      if (st.occurrences < cfg.rankMinOcc) continue;
      const stats = scorePattern(st, natural, payout, cfg.z);
      perContract.push({ key, pattern, stats, forming: false, origins: ['janela'] });
    }
    perContract.sort(compareWindowRows);
    const top = perContract.slice(0, MAX_ROWS_PER_CONTRACT);
    for (const m of manualPatternsFor(cfg, key)) {
      const found = top.find(r => r.pattern === m);
      if (found) { found.origins = mergeOrigins(found.origins, ['manual']); continue; }
      const st = scanned.get(m);
      const stats = st ? scorePattern(st, natural, payout, cfg.z) : emptyScored(natural, payout);
      top.push({ key, pattern: m, stats, forming: false, origins: ['manual'] });
    }
    // Exploratório = janela + candidatos + manuais (item 10B): gerados ainda sem aprovação entram
    // com as métricas da janela; o APROVADO tem a própria seção (Validados) e só ganha a etiqueta.
    for (const p of book) {
      if (p.key !== key) continue;
      if (isForming(tape, p.pattern)) formingBook.push(`${key}|${p.pattern}`);
      if (p.origin !== 'gerado') continue;
      const found = top.find(r => r.pattern === p.pattern);
      if (found) { found.origins = mergeOrigins(found.origins, ['gerado']); continue; }
      if (p.status === 'aprovado') continue;
      const st = scanned.get(p.pattern);
      const stats = st ? scorePattern(st, natural, payout, cfg.z) : emptyScored(natural, payout);
      top.push({ key, pattern: p.pattern, stats, forming: false, origins: ['gerado'] });
    }
    for (const r of top) r.forming = isForming(tape, r.pattern);
    rows.push(...top);
  }

  return {
    sym, collecting, historyCount: h.length,
    lastEpoch: h.length ? h[h.length - 1].epoch : null,
    contracts, windowPatterns: rows, formingBook,
  };
}

/** Padrões manuais válidos (normalizados) que valem para o contrato. */
export function manualPatternsFor(cfg: LabConfig, key: string): string[] {
  const out: string[] = [];
  for (const m of cfg.manualPatterns) {
    if (m.contractKey !== 'all' && m.contractKey !== key) continue;
    if (validatePattern(m.pattern, cfg.minLen, cfg.maxLen) !== null) continue;
    const p = normalizePattern(m.pattern);
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

export function buildDigitSymView(i: DigitSymViewInput): DigitSymView {
  const { sym, cfg, view: v } = i;
  const byPair = new Map((v?.rows ?? []).map(r => [`${r.key}|${r.seq}`, r]));
  const last = i.lastDigits.slice(-2);
  const patterns: DigitPatternRow[] = i.book
    .filter(p => p.sym === sym && p.origin === 'digitos' && (p.status === 'candidato' || p.status === 'em_prova' || p.status === 'aprovado' || p.status === 'em_queda'))
    .map((p): DigitPatternRow => {
      const r = byPair.get(`${p.key}|${p.pattern}`);
      const e = p.validation.entries;
      return {
        id: p.id, key: p.key, seq: p.pattern, status: p.status,
        cycles: r?.total.cycles ?? null,
        profit: [r?.discovery?.profit ?? null, r?.selection?.profit ?? null, r?.validation?.profit ?? null],
        validationEntries: e, validatedAccuracy: e ? p.validation.wins / e : null,
        forming: last.length === 2 && last[0] === p.pattern.charCodeAt(0) - 48 && last[1] === p.pattern.charCodeAt(1) - 48,
      };
    });
  const ORDER: Record<string, number> = { aprovado: 0, em_queda: 1, em_prova: 2, candidato: 3 };
  patterns.sort((a, b) => (ORDER[a.status] - ORDER[b.status]) || ((b.profit[1] ?? -Infinity) - (a.profit[1] ?? -Infinity)));
  const ticks = v?.ticks ?? 0;
  const neededTicks = neededTicksFor(cfg.digitMinCycles);
  let reason: string | null = null;
  if (!patterns.length) {
    if (!v) reason = 'Aguardando a primeira análise.';
    else if (v.reason) reason = v.reason;
    else if (v.payoutSource === 'fixo') reason = 'Payout fixo: indicação desligada.';
    else if (i.digitActiveCount >= cfg.digitMaxActive) reason = 'Cota de padrões de dígito cheia.'; // antes do histórico curto, que já tem aviso próprio na barra
    else if (i.historySize < neededTicks) reason = `Histórico curto: ${i.historySize} ticks; para ${cfg.digitMinCycles} ciclos por sequência são precisos cerca de ${neededTicks}.`;
    else reason = 'Nenhuma sequência consistente nos três períodos.';
  }
  return { sym, ticks, historySize: i.historySize, neededTicks, payoutSource: v?.payoutSource ?? (cfg.digitPayout === null ? 'real' : 'fixo'), patterns, reason };
}

export function buildGeneratedView(i: GeneratedViewInput): GeneratedView {
  const cfg = i.cfg;
  const { A, B } = sprtBounds(cfg.sprtAlpha, cfg.sprtBeta);
  const counts: Record<LabStatus, number> = { candidato: 0, em_prova: 0, aprovado: 0, em_queda: 0, suspenso: 0, reprovado: 0 };
  let discarded = 0;
  const patterns = i.patterns.map((p): GeneratedPatternView => {
    counts[p.status]++;
    const v = p.validation;
    discarded += v.discarded;
    const be = breakEven(i.payouts[p.sym]?.[p.key] ?? null) ?? p.lastP0;
    const acc = v.entries ? v.wins / v.entries : null;
    const wilson = v.entries ? wilsonLowerBound(v.wins, v.entries, cfg.z) : null;
    return {
      id: p.id, sym: p.sym, key: p.key, pattern: p.pattern, origin: p.origin, status: p.status, pinned: p.pinned,
      cutEpoch: p.cutEpoch, createdAt: p.createdAt, pValue: p.discovery?.pValue ?? null, discovery: p.discovery,
      validation: v, sprt: { llr: v.llr, A, B, entries: v.entries },
      validatedAccuracy: acc, validatedWilson: wilson,
      validatedMargin: wilson !== null && be !== null ? wilson - be : null,
      validatedExpectation: wilson !== null && be !== null ? wilson * (1 / be - 1) - (1 - wilson) : null,
      rejections: i.rejectionCount(p.id), fallingStreak: p.fallingStreak, rollingN: p.rolling.length,
      approval: p.approval, log: p.log,
    };
  });
  const digits: Record<string, number> = {};
  for (const m of MARKETS) digits[m.sym] = i.historyLength(m.sym);
  return {
    discoveryOn: cfg.discoveryOn, running: i.running, workerBroken: i.workerBroken, round: i.round, patterns, counts,
    rejectionsTotal: i.totalRejections, discardedNoPayout: discarded, digits,
  };
}

export function buildPaperView(i: PaperViewInput): PaperView {
  const { operator: op, ledger, control, now } = i;
  const recs = ledger.records;
  const tot = ledger.totals();
  return {
    balance: ledger.balance, start: ledger.start, pnl: ledger.pnl(),
    today: ledger.summaryToday(now),
    selection: op.selection, phase: op.phase(), locked: op.isLocked(),
    galeLevel: op.galeLevel, curStake: op.curStake, busts: op.busts,
    skippedNoPayout: op.skippedNoPayout, stopReason: op.stopReason,
    records: recs.slice(0, PAPER_RECORDS_IN_VIEW),
    realRecords: op.realRecords.slice(0, PAPER_RECORDS_IN_VIEW),
    real: { today: op.realSummaryToday(now), byPattern: op.realByPattern(), pnl: op.realPnl(), totals: op.realTotals(), byContract: op.realByContract(now) },
    byPattern: ledger.byPattern(),
    operated: { entries: tot.entries, wins: tot.wins, hitRate: tot.entries ? tot.wins / tot.entries : null, unitPnl: tot.unitPnl },
    // Mesmo contrato, mesmo gale (item 9): só os pares sym × contrato que o papel operou.
    control: control.totalsFor([...new Set(ledger.byPattern().map(r => `${r.sym}|${r.key}`))]),
    controlAll: control.totals(),
  };
}

/** Mesma ordem do ranking (sem custo nem validação, que não existem por linha da janela). */
export function compareWindowRows(a: WindowPatternView, b: WindowPatternView): number {
  return compareRanked(a, b);
}

export function emptyScored(natural: number, payout: number | null): ScoredStats {
  const be = breakEven(payout);
  return {
    occurrences: 0, wins: 0, losses: 0, rawAccuracy: 0,
    maxLossStreak: 0, minLossStreak: 0, avgLossStreak: 0, galeBusts: 0,
    wilson: 0, naturalRate: natural, advantagePts: 0,
    breakEven: be, margin: null, expectationPer1: null, requiredEntries: null,
  };
}
