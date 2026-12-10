import type { LabStatus } from '../../../services/patternLab/types';

const MINUS = '−';
const comma = (n: number, d: number) => n.toFixed(d).replace('.', ',');
/** Arredonda 1 casa afastando do zero na metade, simétrico para positivos e negativos. */
const round1 = (x: number) => Math.sign(x) * Math.round(Math.abs(x) * 10) / 10;

export function fmtPct(x: number | null, digits = 1): string {
  if (x === null || !Number.isFinite(x)) return '—';
  return `${comma(x * 100, digits)}%`;
}

export function fmtPts(x: number | null): string {
  if (x === null || !Number.isFinite(x)) return '—';
  const v = round1(x);
  if (v === 0) return '0,0 pts';
  return `${v > 0 ? '+' : MINUS}${comma(Math.abs(v), 1)} pts`;
}

/** Expectativa por $1 em centavos, ex.: "−3,1¢ por $1". */
export function fmtCents(per1: number | null): string {
  if (per1 === null || !Number.isFinite(per1)) return '—';
  const c = round1(per1 * 100);
  return `${c >= 0 ? '+' : MINUS}${comma(Math.abs(c), 1)}¢ por $1`;
}

export function fmtEntries(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return 'não comprovável';
  return `~${Math.ceil(n)}`;
}

/** Classes Tailwind do selo do contrato: Over azul, Under laranja, Differ roxo. */
export function contractTone(key: string): string {
  if (key.startsWith('over')) return 'bg-blue-500/15 text-blue-300 border-blue-500/40';
  if (key.startsWith('under')) return 'bg-orange-500/15 text-orange-300 border-orange-500/40';
  return 'bg-purple-500/15 text-purple-300 border-purple-500/40';
}

/** Payout como razão de lucro por $1, ex.: 0,195. */
export function fmtRatio(x: number | null): string {
  if (x === null || !Number.isFinite(x)) return '—';
  return comma(x, 3);
}

/** Classes do texto do tipo de contrato (select/rótulo): Over azul, Under laranja, Differ roxo. */
export function kindTextTone(kind: string): string {
  if (kind === 'over') return 'text-blue-300 border-blue-500/50';
  if (kind === 'under') return 'text-orange-300 border-orange-500/50';
  return 'text-purple-300 border-purple-500/50';
}

/** Dinheiro com sinal: +$0,20 / −$1,00. */
export function fmtUsdSigned(n: number): string {
  return `${n >= 0 ? '+' : '−'}$${Math.abs(n).toFixed(2).replace('.', ',')}`;
}

/** LLR com sinal e vírgula: +1,32 / −0,40. */
export function fmtLlr(x: number): string {
  const v = Math.abs(x) < 0.005 ? 0 : x;
  return `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(2).replace('.', ',')}`;
}

/** Inteiro com ponto de milhar: 10.416. */
export function fmtInt(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Rótulo e cores de cada status de padrão. */
export const STATUS: Record<LabStatus, { label: string; tone: string }> = {
  candidato: { label: 'CANDIDATO', tone: 'bg-slate-500/15 text-slate-300 border-slate-500/40' },
  em_prova: { label: 'EM PROVA', tone: 'bg-blue-500/15 text-blue-300 border-blue-500/40' },
  aprovado: { label: 'APROVADO', tone: 'bg-green-500/15 text-green-300 border-green-500/40' },
  em_queda: { label: 'EM QUEDA', tone: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/40' },
  suspenso: { label: 'SUSPENSO', tone: 'bg-red-500/15 text-red-300 border-red-500/40' },
  reprovado: { label: 'REPROVADO', tone: 'bg-red-900/30 text-red-400 border-red-800/60' },
};

/** Quem executa o REAL do laboratório: o engine do bot clássico (aba do Ultra 2) ou o executor próprio (página /laboratorio-wl). */
export type RealVia = 'classico' | 'proprio';
