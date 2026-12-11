import { isWinCheck } from '../derivMarkets';
import { DEFAULT_LAB_CONFIG, type ContractSpec, type LabConfig, type LabKind, type ManualPattern } from './types';

export const MAX_ACTIVE_CONTRACTS = 6;

type KD = { kind: LabKind; digit: number };

export function contractKey(c: KD): string {
  return `${c.kind}:${c.digit}`;
}

function parseKey(key: string): KD {
  const [kind, d] = key.split(':');
  return { kind: kind as LabKind, digit: Number(d) };
}

const KIND_LABEL: Record<LabKind, string> = { over: 'Over', under: 'Under', differ: 'Differ' };

export function contractLabel(key: string): string {
  const { kind, digit } = parseKey(key);
  return `${KIND_LABEL[kind]} ${digit}`;
}

export function validateContract(c: KD): string | null {
  if (!Number.isInteger(c.digit) || c.digit < 0 || c.digit > 9) return 'Dígito deve ser de 0 a 9.';
  if (c.kind === 'over' && c.digit === 9) return 'Over 9 não existe na Deriv.';
  if (c.kind === 'under' && c.digit === 0) return 'Under 0 não existe na Deriv.';
  return null;
}

export function validateContractList(list: ContractSpec[]): string | null {
  const enabled = list.filter(c => c.enabled);
  for (const c of enabled) {
    const err = validateContract(c);
    if (err) return err;
  }
  const seen = new Set<string>();
  for (const c of enabled) {
    const k = contractKey(c);
    if (seen.has(k)) return `Contrato duplicado: ${contractLabel(k)}.`;
    seen.add(k);
  }
  if (enabled.length > MAX_ACTIVE_CONTRACTS) return `Máximo de ${MAX_ACTIVE_CONTRACTS} contratos ativos.`;
  return null;
}

/** Contratos em análise: os habilitados e válidos, mais differ:0..9 com `differAll` (não conta no limite de 6). */
export function activeContractKeys(cfg: Pick<LabConfig, 'contracts' | 'differAll'>): string[] {
  const keys: string[] = [];
  const add = (k: string) => { if (!keys.includes(k)) keys.push(k); };
  for (const c of cfg.contracts) {
    if (c.enabled && validateContract(c) === null) add(contractKey(c));
  }
  if (cfg.differAll) for (let d = 0; d <= 9; d++) add(`differ:${d}`);
  return keys;
}

/** W/L de um dígito cru para o contrato (usa o isWinCheck do engine). */
export function outcomeOf(digit: number, key: string): boolean {
  const { kind, digit: barrier } = parseKey(key);
  return isWinCheck(digit, kind, barrier);
}

/** Probabilidade teórica de W com RNG justo. */
export function theoreticalP(key: string): number {
  const { kind, digit } = parseKey(key);
  if (kind === 'over') return (9 - digit) / 10;
  if (kind === 'under') return digit / 10;
  return 0.9;
}

/** Tipo de contrato da Deriv de cada kind do laboratório (único mapa do laboratório). */
export const DERIV_CONTRACT_TYPE = { over: 'DIGITOVER', under: 'DIGITUNDER', differ: 'DIGITDIFF' } as const satisfies Record<LabKind, string>;

export function toDerivContract(key: string): { ct: (typeof DERIV_CONTRACT_TYPE)[LabKind]; barrier: number; kind: LabKind } {
  const { kind, digit } = parseKey(key);
  return { ct: DERIV_CONTRACT_TYPE[kind], barrier: digit, kind };
}

// ── Config ──

const num = (v: unknown, def: number, lo: number, hi: number, integer = false): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return def;
  const x = Math.min(hi, Math.max(lo, v));
  return integer ? Math.round(x) : x;
};
const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def);

const KINDS: LabKind[] = ['over', 'under', 'differ'];

function sanitizeContracts(list: unknown[]): ContractSpec[] {
  const out: ContractSpec[] = [];
  list.forEach((raw, i) => {
    const c = raw as Record<string, unknown> | null;
    if (!c || typeof c !== 'object') return;
    if (!KINDS.includes(c.kind as LabKind) || typeof c.digit !== 'number' || !Number.isFinite(c.digit)) return;
    out.push({
      id: typeof c.id === 'string' && c.id ? c.id : `c${i + 1}`,
      kind: c.kind as LabKind, digit: c.digit, enabled: c.enabled === true,
    });
  });
  return out;
}

function sanitizeManual(list: unknown[]): ManualPattern[] {
  const out: ManualPattern[] = [];
  for (const raw of list) {
    const m = raw as Record<string, unknown> | null;
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || typeof m.pattern !== 'string') continue;
    if (typeof m.contractKey !== 'string') continue;
    out.push({ id: m.id, pattern: m.pattern, contractKey: m.contractKey, validate: m.validate === true });
  }
  return out;
}

/** Aplica todas as faixas da spec. Nunca lança: valor inválido cai no padrão. */
export function clampLabConfig(partial: Partial<LabConfig>): LabConfig {
  const D = DEFAULT_LAB_CONFIG;
  const p = (partial ?? {}) as Record<string, any>;
  const minLen: 4 | 5 = p.minLen === 5 ? 5 : 4;
  const sprtMin = num(p.sprtMinEntries, D.sprtMinEntries, 50, 10000, true);
  const vlQty = num(p.vlQty, D.vlQty, 1, 20, true);
  return {
    labOn: bool(p.labOn, D.labOn),
    contracts: Array.isArray(p.contracts) ? sanitizeContracts(p.contracts) : D.contracts,
    differAll: bool(p.differAll, D.differAll),
    minLen,
    maxLen: num(p.maxLen, D.maxLen, minLen, 8, true),
    windowSize: num(p.windowSize, D.windowSize, 120, 500, true),
    rankMinOcc: num(p.rankMinOcc, D.rankMinOcc, 1, 100, true),
    z: num(p.z, D.z, 1, 3),
    maxGales: num(p.maxGales, D.maxGales, 0, 10, true),
    stake: num(p.stake, D.stake, 0.35, 2000),
    galeMult: num(p.galeMult, D.galeMult, 1, 10),
    stopWin: num(p.stopWin, D.stopWin, 0.01, 1_000_000),
    stopLoss: num(p.stopLoss, D.stopLoss, 0.01, 1_000_000),
    historyMax: num(p.historyMax, D.historyMax, 500, 20000, true),
    discoveryOn: bool(p.discoveryOn, D.discoveryOn),
    discoverEvery: num(p.discoverEvery, D.discoverEvery, 10, 1000, true),
    bhQ: num(p.bhQ, D.bhQ, 0.01, 0.1),
    bhMinOcc: num(p.bhMinOcc, D.bhMinOcc, 5, 1000, true),
    maxActivePatterns: num(p.maxActivePatterns, D.maxActivePatterns, 1, 2000, true),
    sprtDelta: num(p.sprtDelta, D.sprtDelta, 0.005, 0.2),
    sprtAlpha: num(p.sprtAlpha, D.sprtAlpha, 0.001, 0.2),
    sprtBeta: num(p.sprtBeta, D.sprtBeta, 0.01, 0.5),
    sprtMinEntries: sprtMin,
    // o teto nunca fica abaixo do piso (senão nada aprova)
    sprtMaxEntries: Math.max(sprtMin, num(p.sprtMaxEntries, D.sprtMaxEntries, 100, 100000, true)),
    approveMaxBusts: num(p.approveMaxBusts, D.approveMaxBusts, 0, 100, true),
    rollingWindow: num(p.rollingWindow, D.rollingWindow, 30, 5000, true),
    fallingToSuspend: num(p.fallingToSuspend, D.fallingToSuspend, 1, 20, true),
    reevalEvery: num(p.reevalEvery, D.reevalEvery, 5, 500, true),
    suspendMinEntries: num(p.suspendMinEntries, D.suspendMinEntries, 5, 1000, true),
    suspendDropPts: num(p.suspendDropPts, D.suspendDropPts, 1, 50),
    paperBalanceStart: num(p.paperBalanceStart, D.paperBalanceStart, 1, 1_000_000),
    pauseOn: bool(p.pauseOn, D.pauseOn),
    pauseTrigger: p.pauseTrigger === 'losses' ? 'losses' : 'bust',
    pauseLosses: num(p.pauseLosses, D.pauseLosses, 1, 50, true),
    pauseMinutes: num(p.pauseMinutes, D.pauseMinutes, 1, 60, true),
    exec: p.exec === 'auto' ? 'auto' : 'manual',
    autoTop: p.autoTop === 3 ? 3 : 1,
    autoMinAdvantagePts: num(p.autoMinAdvantagePts, D.autoMinAdvantagePts, 0, 50),
    autoMaxBusts: num(p.autoMaxBusts, D.autoMaxBusts, 0, 100, true),
    autoMaxLossStreak: num(p.autoMaxLossStreak, D.autoMaxLossStreak, 1, 100, true),
    autoOnlyContract: typeof p.autoOnlyContract === 'string' ? p.autoOnlyContract : null,
    preferLowestCost: bool(p.preferLowestCost, D.preferLowestCost),
    onlyLowestCostN: typeof p.onlyLowestCostN === 'number' && p.onlyLowestCostN > 0 ? Math.round(p.onlyLowestCostN) : null,
    manualSelection: p.manualSelection && typeof p.manualSelection === 'object' ? p.manualSelection : null,
    manualSym: typeof p.manualSym === 'string' ? p.manualSym : D.manualSym,
    manualSymLocked: bool(p.manualSymLocked, D.manualSymLocked),
    manualPatterns: Array.isArray(p.manualPatterns) ? sanitizeManual(p.manualPatterns) : [],
    topN: p.topN === 10 ? 10 : 5,
    vlOn: bool(p.vlOn, D.vlOn),
    vlMode: p.vlMode === 'accum' ? 'accum' : 'consec',
    vlQty,
    // a janela nunca fica abaixo da quantidade (senão a porta do acumulado nunca abre)
    vlWindow: Math.max(vlQty, num(p.vlWindow, D.vlWindow, 1, 200, true)),
    vlAfter: p.vlAfter === 'recover' ? 'recover' : 'analyze',
    analysisMode: p.analysisMode === 'digits' ? 'digits' : 'wl',
    digitMinCycles: num(p.digitMinCycles, D.digitMinCycles, 1, 1000, true),
    digitRecalcEvery: num(p.digitRecalcEvery, D.digitRecalcEvery, 50, 5000, true),
    digitPayout: typeof p.digitPayout === 'number' && Number.isFinite(p.digitPayout) && p.digitPayout > 0 ? Math.min(p.digitPayout, 5) : null,
    digitRecoveryMult: num(p.digitRecoveryMult, D.digitRecoveryMult, 1, 10),
  };
}
