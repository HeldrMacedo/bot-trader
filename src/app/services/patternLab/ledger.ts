import type { LabTradeMeta, LabTradeRecord } from './types';

const MAX_RECORDS = 2000;

type NewRecord = Omit<LabTradeRecord, 'id' | 'balance'>;

export interface DaySummary { entries: number; wins: number; losses: number; pnl: number }

export interface PatternSummary {
  sym: string; key: string; pattern: string;
  entries: number; wins: number; losses: number; pnl: number;
}

/** Totais cumulativos: não dependem do limite de registros guardados (#19). */
export interface LedgerTotals { entries: number; wins: number; losses: number; pnl: number; unitPnl: number }

export interface ContractSummary {
  sym: string; key: string;
  today: DaySummary;
  total: DaySummary;
}

export interface LedgerSnapshot {
  start: number; balance: number; nextId: number; records: LabTradeRecord[];
  totals?: LedgerTotals;
  patterns?: PatternSummary[];
  /** `sym|key` → total cumulativo do par. */
  contracts?: [string, DaySummary][];
  /** Dia local (`dayKey`) → `sym|key` → resumo. Não depende do limite de registros guardados (R09). */
  days?: [string, [string, DaySummary][]][];
}

/** Dias guardados nos acumuladores: hoje e ontem bastam (a virada usa o relógio de quem lê). */
const MAX_DAYS = 2;

/** Dia no fuso do navegador (D22), ordenável como texto. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const emptyDay = (): DaySummary => ({ entries: 0, wins: 0, losses: 0, pnl: 0 });

function addTo(s: DaySummary, r: LabTradeRecord): void {
  s.entries++;
  if (r.result === 'WIN') s.wins++; else s.losses++;
  s.pnl = +(s.pnl + r.profit).toFixed(2);
}

/**
 * Saldo e registros do papel operacional do laboratório (D4, D14). Independente do saldo/PnL
 * do clássico: ZERAR PAPEL mexe só aqui.
 */
export class PaperLedger {
  start: number;
  balance: number;
  /** Mais novo primeiro. */
  records: LabTradeRecord[] = [];
  private nextId = 1;
  private tot: LedgerTotals = emptyTotals();
  private pat = new Map<string, PatternSummary>();
  private con = new Map<string, DaySummary>();
  private days = new Map<string, Map<string, DaySummary>>();

  /** `shadow`: ledger virtual (controle). Registra sem saldo (`balance` null). */
  constructor(start: number, private shadow = false) {
    this.start = start;
    this.balance = start;
  }

  pnl(): number {
    return +(this.balance - this.start).toFixed(2);
  }

  add(rec: NewRecord): LabTradeRecord {
    if (!this.shadow) this.balance = +(this.balance + rec.profit).toFixed(2);
    const full: LabTradeRecord = { ...rec, id: this.nextId++, balance: this.shadow ? null : this.balance };
    // in-place: copiar 2000 registros a cada entrada pesava com muitas entradas por tick
    this.records.unshift(full);
    if (this.records.length > MAX_RECORDS) this.records.length = MAX_RECORDS;
    this.accumulate(full);
    return full;
  }

  /** ZERAR PAPEL. */
  reset(start: number = this.start): void {
    this.start = start;
    this.balance = start;
    this.records = [];
    this.nextId = 1;
    this.tot = emptyTotals();
    this.pat.clear();
    this.con.clear();
    this.days.clear();
  }

  /** Resumo desde a meia-noite local (D22). */
  summaryToday(now: number): DaySummary {
    const out = emptyDay();
    for (const s of this.days.get(dayKey(now))?.values() ?? []) {
      out.entries += s.entries; out.wins += s.wins; out.losses += s.losses; out.pnl += s.pnl;
    }
    out.pnl = +out.pnl.toFixed(2);
    return out;
  }

  /** Cumulativo desde o último ZERAR (não só os registros guardados). */
  totals(): LedgerTotals {
    return { ...this.tot, pnl: +this.tot.pnl.toFixed(2), unitPnl: +this.tot.unitPnl.toFixed(4) };
  }

  byPattern(): PatternSummary[] {
    return [...this.pat.values()].map(p => ({ ...p }));
  }

  /** Por volatilidade × contrato: hoje (meia-noite local, só dos registros) e total cumulativo. */
  summaryByContract(now: number): ContractSummary[] {
    const today = this.days.get(dayKey(now));
    return [...this.con.entries()].map(([k, total]) => {
      const [sym, key] = k.split('|');
      return { sym, key, today: { ...(today?.get(k) ?? emptyDay()) }, total: { ...total } };
    });
  }

  private accumulate(r: LabTradeRecord): void {
    const win = r.result === 'WIN';
    this.tot.entries++;
    if (win) this.tot.wins++; else this.tot.losses++;
    this.tot.pnl += r.profit;
    this.tot.unitPnl += r.profit / r.baseStake;
    const pk = `${r.sym}|${r.key}|${r.pattern}`;
    let p = this.pat.get(pk);
    if (!p) { p = { sym: r.sym, key: r.key, pattern: r.pattern, entries: 0, wins: 0, losses: 0, pnl: 0 }; this.pat.set(pk, p); }
    p.entries++;
    if (win) p.wins++; else p.losses++;
    p.pnl = +(p.pnl + r.profit).toFixed(2);
    const ck = `${r.sym}|${r.key}`;
    let c = this.con.get(ck);
    if (!c) { c = emptyDay(); this.con.set(ck, c); }
    addTo(c, r);
    this.accumulateDay(r);
  }

  private accumulateDay(r: LabTradeRecord): void {
    const day = dayKey(Date.parse(r.t));
    let pairs = this.days.get(day);
    if (!pairs) {
      pairs = new Map();
      this.days.set(day, pairs);
      for (const old of [...this.days.keys()].sort().slice(0, -MAX_DAYS)) this.days.delete(old);
    }
    const k = `${r.sym}|${r.key}`;
    let s = pairs.get(k);
    if (!s) { s = emptyDay(); pairs.set(k, s); }
    addTo(s, r);
  }

  /** Cópia: o ledger segue mudando in-place depois (#38). Os registros em si nunca mudam. */
  snapshot(): LedgerSnapshot {
    return {
      start: this.start, balance: this.balance, nextId: this.nextId, records: [...this.records],
      totals: { ...this.tot }, patterns: this.byPattern(), contracts: [...this.con.entries()].map(([k, v]) => [k, { ...v }]),
      days: [...this.days].map(([day, pairs]) => [day, [...pairs].map(([k, v]): [string, DaySummary] => [k, { ...v }])]),
    };
  }

  /** Restaura de um snapshot gravado; entrada inválida é ignorada. Nunca lança. */
  restore(snap: unknown): void {
    const s = snap as Partial<LedgerSnapshot> | null | undefined;
    if (!s || typeof s !== 'object') return;
    if (typeof s.start !== 'number' || !Number.isFinite(s.start)) return;
    if (typeof s.balance !== 'number' || !Number.isFinite(s.balance)) return;
    if (!Array.isArray(s.records)) return;
    const records = s.records.filter(isRecord).slice(0, MAX_RECORDS).map(r => ({ ...r, balance: r.balance ?? null }));
    this.start = s.start;
    this.balance = s.balance;
    this.records = records;
    this.nextId = records.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    this.restoreTotals(s as LedgerSnapshot, records);
  }

  /** Totais gravados valem se forem íntegros; senão recalcula só do que há nos registros. */
  private restoreTotals(s: LedgerSnapshot, records: LabTradeRecord[]): void {
    this.tot = emptyTotals();
    this.pat.clear();
    this.con.clear();
    this.days.clear();
    const t = s.totals;
    const okTot = !!t && [t.entries, t.wins, t.losses, t.pnl, t.unitPnl].every(isNum);
    const okPat = Array.isArray(s.patterns) && s.patterns.every(isPatternSummary);
    const okCon = Array.isArray(s.contracts) && (s.contracts as unknown[]).every(c => Array.isArray(c) && typeof c[0] === 'string' && isDay(c[1]));
    if (okTot && okPat && okCon) {
      this.tot = { ...t! };
      for (const p of s.patterns!) this.pat.set(`${p.sym}|${p.key}|${p.pattern}`, { ...p });
      for (const [k, v] of s.contracts!) this.con.set(k, { ...v });
      // lista completa (nada cortado nem inválido): os registros mandam no resumo do dia
      const whole = records.length === this.tot.entries;
      if (!whole && isDays(s.days)) for (const [day, pairs] of s.days) this.days.set(day, new Map(pairs.map(([k, v]) => [k, { ...v }])));
      else for (const r of [...records].reverse()) this.accumulateDay(r); // e snapshot anterior ao R09
      return;
    }
    for (const r of [...records].reverse()) this.accumulate(r);
  }
}

const emptyTotals = (): LedgerTotals => ({ entries: 0, wins: 0, losses: 0, pnl: 0, unitPnl: 0 });

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNumOrNull = (v: unknown): boolean => v === null || isNum(v);
const isDay = (v: unknown): v is DaySummary => !!v && typeof v === 'object' && [(v as DaySummary).entries, (v as DaySummary).wins, (v as DaySummary).losses, (v as DaySummary).pnl].every(isNum);
const isPairs = (v: unknown): v is [string, DaySummary][] => Array.isArray(v) && v.every(c => Array.isArray(c) && typeof c[0] === 'string' && isDay(c[1]));
const isDays = (v: unknown): v is [string, [string, DaySummary][]][] => Array.isArray(v) && v.every(d => Array.isArray(d) && typeof d[0] === 'string' && isPairs(d[1]));
const isPatternSummary = (v: unknown): v is PatternSummary => isDay(v) && typeof (v as PatternSummary).sym === 'string' && typeof (v as PatternSummary).key === 'string' && typeof (v as PatternSummary).pattern === 'string';

/** Valida todo campo que o view e o CSV usam: registro gravado pode vir corrompido. */
function isRecord(r: unknown): r is LabTradeRecord {
  const x = r as Partial<LabTradeRecord> | null;
  if (!x || typeof x !== 'object') return false;
  if (!isNum(x.id) || typeof x.t !== 'string' || !Number.isFinite(Date.parse(x.t))) return false;
  if (typeof x.sym !== 'string' || typeof x.key !== 'string' || typeof x.pattern !== 'string') return false;
  if (!isNum(x.profit) || !isNum(x.stake) || !isNum(x.baseStake) || x.baseStake <= 0) return false;
  if (!isNum(x.galeLevel) || !isNumOrNull(x.exitDigit) || !isNumOrNull(x.entryDigit) || !isNumOrNull(x.payout)) return false;
  if (x.result !== 'WIN' && x.result !== 'LOSS') return false;
  if (x.balance !== undefined && !isNumOrNull(x.balance)) return false;
  const m = x.meta as Partial<LabTradeMeta> | undefined;
  if (!m || typeof m !== 'object') return false;
  if (m.kind !== 'padrao' && m.kind !== 'controle') return false;
  return Array.isArray(m.origins) && m.origins.every(o => typeof o === 'string');
}

// ── CSV (item 18) ──

export const LAB_CSV_HEADER = [
  'id', 'data', 'modo', 'tipo', 'volatilidade', 'contrato', 'padrao', 'tamanho', 'origem', 'status',
  'posicao_ranking', 'wilson', 'margem', 'margem_tipo', 'expectativa_por_1', 'payout', 'janela',
  'entradas_validacao', 'llr', 'custo_por_1', 'posicao_custo',
  'gale', 'stake_base', 'stake', 'digito_entrada', 'digito_saida', 'resultado', 'lucro', 'saldo',
  'loss_virtual',
];

const cell = (v: string | number | null | undefined, sep: string): string => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export interface LabCsvOptions {
  /** Excel em português: `;` entre colunas e vírgula decimal (com `,` e ponto decimal ele abre tudo numa coluna só). */
  excelBr?: boolean;
}

/**
 * O id leva prefixo do tipo (P papel, R real, C controle): cada lista numera a partir de 1. Uma linha por entrada, mais nova
 * primeiro (a ordem do ledger). Padrão: vírgula e ponto decimal; `excelBr`: ponto e vírgula e vírgula decimal (#20).
 * `posicao_ranking` é a posição no ranking completo do par (sem o corte do topN nem o filtro da tela): pode diferir da vista no card.
 * Vem do último ranking calculado (até alguns ticks atrás); as métricas são da janela no tick da entrada.
 * Sequência de dígito: posição e métricas do último ranking de dígitos; `janela` = ticks analisados.
 */
export function exportLabTradesCSV(records: LabTradeRecord[], opts: LabCsvOptions = {}): string {
  const sep = opts.excelBr ? ';' : ',';
  const fix = (v: number, digits: number): string => (opts.excelBr ? v.toFixed(digits).replace('.', ',') : v.toFixed(digits));
  const num = (v: number | null, digits: number): string => (v === null || !Number.isFinite(v) ? '' : fix(v, digits));
  const lines = [LAB_CSV_HEADER.join(sep)];
  for (const r of records) {
    const m = r.meta;
    lines.push([
      `${m.kind === 'controle' ? 'C' : r.mode === 'REAL' ? 'R' : 'P'}${r.id}`, r.t, r.mode, m.kind, r.sym, r.key, r.pattern, m.patternLen, m.origins.join('+'), m.status ?? '',
      m.rank, num(m.wilson, 4), num(m.margin, 4), m.marginKind, num(m.expectationPer1, 4), num(r.payout, 4), m.windowSize,
      m.validationEntries, num(m.llr, 4), num(m.costPer1, 4), m.costRank,
      r.galeLevel, fix(r.baseStake, 2), fix(r.stake, 2), r.entryDigit, r.exitDigit, r.result, fix(r.profit, 2),
      r.balance === null ? '' : fix(r.balance, 2),
      m.vlCount ?? null,
    ].map(v => cell(v, sep)).join(sep));
  }
  return lines.join('\n');
}
