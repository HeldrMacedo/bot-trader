import type { LabTradeRecord } from './types';

const MAX_RECORDS = 2000;

type NewRecord = Omit<LabTradeRecord, 'id' | 'balance'>;

export interface DaySummary { entries: number; wins: number; losses: number; pnl: number }

export interface PatternSummary {
  sym: string; key: string; pattern: string;
  entries: number; wins: number; losses: number; pnl: number;
}

export interface LedgerSnapshot { start: number; balance: number; nextId: number; records: LabTradeRecord[] }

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
    this.records = [full, ...this.records].slice(0, MAX_RECORDS);
    return full;
  }

  /** ZERAR PAPEL. */
  reset(start: number = this.start): void {
    this.start = start;
    this.balance = start;
    this.records = [];
    this.nextId = 1;
  }

  /** Resumo desde a meia-noite local (D22). */
  summaryToday(now: number): DaySummary {
    const d = new Date(now);
    const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const out: DaySummary = { entries: 0, wins: 0, losses: 0, pnl: 0 };
    for (const r of this.records) {
      if (Date.parse(r.t) < midnight) continue;
      out.entries++;
      if (r.result === 'WIN') out.wins++; else out.losses++;
      out.pnl += r.profit;
    }
    out.pnl = +out.pnl.toFixed(2);
    return out;
  }

  byPattern(): PatternSummary[] {
    const map = new Map<string, PatternSummary>();
    for (const r of this.records) {
      const k = `${r.sym}|${r.key}|${r.pattern}`;
      let s = map.get(k);
      if (!s) { s = { sym: r.sym, key: r.key, pattern: r.pattern, entries: 0, wins: 0, losses: 0, pnl: 0 }; map.set(k, s); }
      s.entries++;
      if (r.result === 'WIN') s.wins++; else s.losses++;
      s.pnl = +(s.pnl + r.profit).toFixed(2);
    }
    return [...map.values()];
  }

  snapshot(): LedgerSnapshot {
    return { start: this.start, balance: this.balance, nextId: this.nextId, records: this.records };
  }

  /** Restaura de um snapshot gravado; entrada inválida é ignorada. Nunca lança. */
  restore(snap: unknown): void {
    const s = snap as Partial<LedgerSnapshot> | null | undefined;
    if (!s || typeof s !== 'object') return;
    if (typeof s.start !== 'number' || !Number.isFinite(s.start)) return;
    if (typeof s.balance !== 'number' || !Number.isFinite(s.balance)) return;
    if (!Array.isArray(s.records)) return;
    const records = s.records.filter(isRecord).slice(0, MAX_RECORDS);
    this.start = s.start;
    this.balance = s.balance;
    this.records = records;
    this.nextId = records.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  }
}

function isRecord(r: unknown): r is LabTradeRecord {
  const x = r as Partial<LabTradeRecord> | null;
  return !!x && typeof x === 'object' && typeof x.id === 'number' && typeof x.t === 'string'
    && typeof x.profit === 'number' && typeof x.sym === 'string' && typeof x.key === 'string'
    && typeof x.pattern === 'string' && !!x.meta && typeof x.meta === 'object';
}

// ── CSV (item 18) ──

export const LAB_CSV_HEADER = [
  'id', 'data', 'modo', 'tipo', 'volatilidade', 'contrato', 'padrao', 'tamanho', 'origem', 'status',
  'posicao_ranking', 'wilson', 'margem', 'margem_tipo', 'expectativa_por_1', 'payout', 'janela',
  'entradas_validacao', 'llr', 'custo_por_1', 'posicao_custo',
  'gale', 'stake_base', 'stake', 'digito_entrada', 'digito_saida', 'resultado', 'lucro', 'saldo',
];

const cell = (v: string | number | null | undefined): string => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const num = (v: number | null, digits: number): string => (v === null || !Number.isFinite(v) ? '' : v.toFixed(digits));

/** Uma linha por entrada, mais nova primeiro (a ordem do ledger). Ponto decimal; separador vírgula. */
export function exportLabTradesCSV(records: LabTradeRecord[]): string {
  const lines = [LAB_CSV_HEADER.join(',')];
  for (const r of records) {
    const m = r.meta;
    lines.push([
      r.id, r.t, r.mode, m.kind, r.sym, r.key, r.pattern, m.patternLen, m.origins.join('+'), m.status ?? '',
      m.rank, num(m.wilson, 4), num(m.margin, 4), m.marginKind, num(m.expectationPer1, 4), num(r.payout, 4), m.windowSize,
      m.validationEntries, num(m.llr, 4), num(m.costPer1, 4), m.costRank,
      r.galeLevel, r.baseStake.toFixed(2), r.stake.toFixed(2), r.entryDigit, r.exitDigit, r.result, r.profit.toFixed(2),
      r.balance === null ? '' : r.balance.toFixed(2),
    ].map(cell).join(','));
  }
  return lines.join('\n');
}
