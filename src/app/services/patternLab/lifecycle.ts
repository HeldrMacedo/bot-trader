import type { DiscoveryResult } from './discovery';
import { sprtBounds, sprtStep, wilsonLowerBound } from './stats';
import type { LabConfig, LabStatus, PatternOrigin, PatternStats } from './types';

/**
 * Ciclo de vida dos padrões gerados e validados (spec 5.1–5.5). Máquina de status, SPRT,
 * quarentena (D8), limite de ativos (D16), reavaliação móvel e suspensão (D9). Puro:
 * sem React, WebSocket, relógio nem `window` (tudo chega por argumentos).
 */

export type BookCfg = Pick<LabConfig,
  'z' | 'historyMax' | 'maxActivePatterns' | 'sprtDelta' | 'sprtAlpha' | 'sprtBeta' | 'sprtMinEntries' | 'sprtMaxEntries'
  | 'approveMaxBusts' | 'maxGales' | 'rollingWindow' | 'fallingToSuspend' | 'reevalEvery' | 'suspendMinEntries' | 'suspendDropPts'>;

export const TRANSITIONS: Record<LabStatus, LabStatus[]> = {
  candidato: ['em_prova'],
  em_prova: ['aprovado', 'reprovado'],
  aprovado: ['em_queda', 'suspenso'],
  em_queda: ['aprovado', 'suspenso'],
  suspenso: ['em_prova'],
  /** Só o fixado sai de REPROVADO (volta a CANDIDATO); o resto é descartado após a quarentena. */
  reprovado: ['candidato'],
};

export function canTransition(from: LabStatus, to: LabStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export const patternId = (sym: string, key: string, pattern: string): string => `${sym}|${key}|${pattern}`;

export interface ValidationStats {
  entries: number;
  wins: number;
  losses: number;
  llr: number;
  /** Estouros de gale da sombra. */
  busts: number;
  /** Estouros que um padrão no empate teria nos mesmos ciclos, somados com o payout e o gale de cada um. Ausente = prova de versão anterior. */
  expectedBusts?: number;
  /** Lucro da sombra em $ por $1 de stake base (com gale). */
  unitPnl: number;
  /** Disparos descartados por falta de payout (D17): não entram no LLR. */
  discarded: number;
  /** Sequência de losses em andamento e as já encerradas (máx., mín., quantas e soma), só fora da amostra. */
  lossRun: number;
  lossRuns: number;
  lossRunTotal: number;
  maxLossRun: number;
  minLossRun: number;
}

/** Sequências de losses da validação (a em andamento conta, como em `streakStats` da descoberta). */
export function validationStreaks(v: ValidationStats): { max: number; min: number; avg: number } {
  const runs = v.lossRuns + (v.lossRun > 0 ? 1 : 0);
  if (!runs) return { max: 0, min: 0, avg: 0 };
  const min = v.lossRuns === 0 ? v.lossRun : v.lossRun > 0 ? Math.min(v.minLossRun, v.lossRun) : v.minLossRun;
  return { max: Math.max(v.maxLossRun, v.lossRun), min, avg: (v.lossRunTotal + v.lossRun) / runs };
}

export interface LabPattern {
  id: string;
  sym: string;
  key: string;
  pattern: string;
  origin: Extract<PatternOrigin, 'gerado' | 'manual' | 'digitos'>;
  status: LabStatus;
  pinned: boolean;
  /** Epoch (s) do ponto de corte: só ticks com `epoch > cutEpoch` validam. */
  cutEpoch: number;
  createdAt: number;
  createdSeq: number;
  /** Estatísticas de descoberta, congeladas. Nunca se misturam com `validation`. */
  discovery: { pValue: number; N: number; stats: PatternStats } | null;
  /** Padrão manual criado pela caixa "validar": id do `ManualPattern` de origem. */
  manualId?: string;
  validation: ValidationStats;
  /** Gale da sombra em andamento, com os parâmetros congelados no início do ciclo (D29); null = fora de ciclo. */
  gale: { level: number; galeMult: number; maxGales: number } | null;
  /** Últimos `rollingWindow` resultados fora da amostra. */
  rolling: boolean[];
  approval: { at: number; entries: number; accuracy: number } | null;
  postApproval: { entries: number; wins: number };
  fallingStreak: number;
  sinceReeval: number;
  /** Epoch do tick da reprovação: a quarentena acaba quando o histórico inteiro é mais novo (D8). */
  rejectedAtEpoch: number | null;
  /** Último p0 (empate) e margem validada vistos, para o painel. */
  lastP0: number | null;
  log: { t: number; text: string }[];
}

export interface EntryInput { win: boolean; p0: number; profit: number; bust: boolean; /** Gales do ciclo desta entrada, congelados no início dele; ausente = os da config. */ maxGales?: number }
export interface EntryCtx { seq: number; now: number; epoch: number }
export interface IngestCtx { epochOf(sym: string): number; seqOf(sym: string): number; now: number }
export interface ReleaseCtx {
  /** Epoch do tick mais antigo guardado do sym; null = sem histórico. */
  oldestEpochOf(sym: string): number | null;
  newestEpochOf(sym: string): number;
  seqOf(sym: string): number;
  now: number;
}

const LOG_MAX = 20;
const activeStatus = (s: LabStatus) => s === 'candidato' || s === 'em_prova';

const emptyValidation = (): ValidationStats => ({
  entries: 0, wins: 0, losses: 0, llr: 0, busts: 0, unitPnl: 0, discarded: 0,
  lossRun: 0, lossRuns: 0, lossRunTotal: 0, maxLossRun: 0, minLossRun: 0,
});

export class PatternBook {
  private map = new Map<string, LabPattern>();
  private rejected = new Map<string, number>();

  get(id: string): LabPattern | undefined { return this.map.get(id); }

  /**
   * Padrão do sym que entrou antes de haver histórico (importado ou manual na carga) ficou com corte 0:
   * ganha como corte o último epoch da carga (#29). Só sem validação, para não mexer no que já foi medido.
   */
  cutUncut(sym: string, epoch: number): boolean {
    let changed = false;
    for (const p of this.map.values()) {
      if (p.sym !== sym || p.cutEpoch !== 0 || p.validation.entries > 0) continue;
      p.cutEpoch = epoch;
      changed = true;
    }
    return changed;
  }

  list(): LabPattern[] {
    return [...this.map.values()].sort((a, b) => a.sym.localeCompare(b.sym) || a.key.localeCompare(b.key) || a.pattern.localeCompare(b.pattern));
  }

  /**
   * Padrões que a validação sombra deve acompanhar neste sym (SUSPENSO e REPROVADO ficam de fora).
   * Cacheado por versão estrutural: é chamado a cada tick.
   */
  validating(sym: string): LabPattern[] {
    if (this.validatingVersion !== this.structVersion) {
      this.validatingCache.clear();
      this.validatingVersion = this.structVersion;
    }
    let list = this.validatingCache.get(sym);
    if (!list) {
      list = [];
      for (const p of this.map.values()) {
        if (p.sym === sym && p.status !== 'suspenso' && p.status !== 'reprovado') list.push(p);
      }
      this.validatingCache.set(sym, list);
    }
    return list;
  }
  /** Muda a cada entrada/saída de padrão ou mudança de status (não a cada entrada de validação). */
  structure(): number { return this.structVersion; }
  private structVersion = 0;
  private validatingVersion = -1;
  private validatingCache = new Map<string, LabPattern[]>();

  rejectionCount(id: string): number { return this.rejected.get(id) ?? 0; }

  totalRejections(): number {
    let n = 0;
    for (const v of this.rejected.values()) n += v;
    return n;
  }

  // ── entrada de padrões ──

  /** Aplica o resultado da descoberta: dedupe, quarentena (D8) e limite de ativos (D16). */
  ingest(result: DiscoveryResult, ctx: IngestCtx, cfg: BookCfg): { added: number; dropped: number } {
    let added = 0, dropped = 0;
    for (const c of result.candidates) {
      const id = patternId(c.sym, c.key, c.pattern);
      if (this.map.has(id)) continue;
      if (this.activeCount() >= cfg.maxActivePatterns) {
        if (!this.makeRoom(c.pValue)) continue;
        dropped++;
      }
      this.map.set(id, this.fresh(id, c.sym, c.key, c.pattern, 'gerado', ctx, { pValue: c.pValue, N: result.N, stats: c.stats }));
      this.structVersion++;
      added++;
    }
    return { added, dropped };
  }

  /**
   * Padrão manual (caixa "validar") ou importado: candidato sem estatística de descoberta,
   * nunca descartado pelo limite. `opts.manualId` liga ao `ManualPattern` de origem.
   */
  addManual(sym: string, key: string, pattern: string, ctx: IngestCtx, _cfg: BookCfg, opts: { manualId?: string; origin?: LabPattern['origin']; pinned?: boolean } = {}): boolean {
    const id = patternId(sym, key, pattern);
    if (this.map.has(id)) return false;
    const p = this.fresh(id, sym, key, pattern, opts.origin ?? 'manual', ctx, null);
    if (opts.manualId) p.manualId = opts.manualId;
    if (opts.pinned) p.pinned = true;
    this.map.set(id, p);
    this.structVersion++;
    return true;
  }

  /** Sequência de dígitos indicada pelo ranking (spec dígitos 4.3): CANDIDATO com corte agora. */
  addDigit(sym: string, key: string, seq: string, ctx: IngestCtx): boolean {
    const id = patternId(sym, key, seq);
    if (this.map.has(id)) return false;
    this.map.set(id, this.fresh(id, sym, key, seq, 'digitos', ctx, null));
    this.structVersion++;
    return true;
  }

  /** Padrões de dígito que ocupam a cota (`digitMaxActive`). */
  digitActiveCount(): number {
    let n = 0;
    for (const p of this.map.values()) {
      if (p.origin === 'digitos' && (p.status === 'candidato' || p.status === 'em_prova' || p.status === 'aprovado' || p.status === 'em_queda')) n++;
    }
    return n;
  }

  pin(id: string, on: boolean): void {
    const p = this.map.get(id);
    if (p) p.pinned = on;
  }

  /** Remove respeitando o cadeado. */
  remove(id: string): boolean {
    const p = this.map.get(id);
    // REPROVADO fica até o fim da quarentena: apagar o registro deixaria a descoberta reencontrá-lo já (D8)
    if (!p || p.pinned || p.status === 'reprovado') return false;
    this.map.delete(id);
    this.structVersion++;
    return true;
  }

  /**
   * LIMPAR por volatilidade e/ou contrato. Fixados ficam (o cadeado vale também aqui). Com `key`
   * os ticks são mantidos, então REPROVADO e as rejeições ficam até o fim da quarentena: senão a
   * próxima rodada redescobriria o padrão do mesmo histórico (D8).
   */
  clear(filter: { sym?: string; key?: string } = {}): number {
    const keepQuarantine = !!filter.key;
    let n = 0;
    for (const [id, p] of [...this.map]) {
      if ((filter.sym && p.sym !== filter.sym) || (filter.key && p.key !== filter.key)) continue;
      if (p.pinned) continue;
      if (keepQuarantine && p.status === 'reprovado') continue;
      this.map.delete(id);
      n++;
    }
    this.structVersion++;
    for (const id of keepQuarantine ? [] : [...this.rejected.keys()]) {
      const [sym, key] = id.split('|');
      if ((filter.sym && sym !== filter.sym) || (filter.key && key !== filter.key)) continue;
      this.rejected.delete(id);
    }
    return n;
  }

  /**
   * Solta REPROVADOS cuja quarentena acabou: o tick mais antigo do histórico é posterior à
   * reprovação, ou seja, a descoberta não vê mais nenhum dado de antes dela (D8). Conta por epoch,
   * então sobrevive a recarregar a página. Fixado não some: volta a CANDIDATO com novo corte.
   */
  release(ctx: ReleaseCtx): void {
    for (const [id, p] of [...this.map]) {
      if (p.status !== 'reprovado') continue;
      if (p.pinned) {
        this.resetValidation(p, { seq: ctx.seqOf(p.sym), now: ctx.now, epoch: ctx.newestEpochOf(p.sym) });
        this.move(p, 'candidato', ctx, 'fixado: nova prova com novo ponto de corte');
        continue;
      }
      // gravado por versão antiga (sem epoch): recomeça a quarentena a partir do último tick
      if (p.rejectedAtEpoch === null) { p.rejectedAtEpoch = ctx.newestEpochOf(p.sym); continue; }
      const oldest = ctx.oldestEpochOf(p.sym);
      if (oldest !== null && oldest > p.rejectedAtEpoch) { this.map.delete(id); this.structVersion++; }
    }
  }

  // ── validação ──

  discard(id: string): void {
    const p = this.map.get(id);
    if (p) p.validation.discarded++;
  }

  /** Uma entrada de validação fora da amostra (Bernoulli, D7). Devolve o novo status. */
  recordEntry(id: string, e: EntryInput, ctx: EntryCtx, cfg: BookCfg): LabStatus | null {
    const p = this.map.get(id);
    if (!p || p.status === 'suspenso' || p.status === 'reprovado') return p?.status ?? null;
    const v = p.validation;
    v.entries++;
    if (e.win) v.wins++; else v.losses++;
    if (!e.win) v.lossRun++;
    else if (v.lossRun > 0) {
      v.minLossRun = v.lossRuns === 0 ? v.lossRun : Math.min(v.minLossRun, v.lossRun);
      v.maxLossRun = Math.max(v.maxLossRun, v.lossRun);
      v.lossRuns++;
      v.lossRunTotal += v.lossRun;
      v.lossRun = 0;
    }
    v.llr = sprtStep(v.llr, e.win, e.p0, cfg.sprtDelta);
    if (e.bust) v.busts++;
    if (e.win || e.bust) v.expectedBusts = (v.expectedBusts ?? 0) + Math.pow(1 - e.p0, (e.maxGales ?? cfg.maxGales) + 1); // o ciclo terminou
    v.unitPnl = +(v.unitPnl + e.profit).toFixed(4);
    p.lastP0 = e.p0;
    p.rolling.push(e.win);
    if (p.rolling.length > cfg.rollingWindow) p.rolling.splice(0, p.rolling.length - cfg.rollingWindow);

    if (p.status === 'candidato') this.move(p, 'em_prova', ctx, 'primeira entrada de validação');
    if (p.status === 'em_prova') this.decide(p, ctx, cfg);
    else this.reevaluate(p, e, ctx, cfg);
    return p.status;
  }

  /** Reativar um SUSPENSO: volta a EM PROVA com LLR 0 e novo corte (nunca direto a APROVADO). */
  reactivate(id: string, ctx: EntryCtx, _cfg: BookCfg): boolean {
    const p = this.map.get(id);
    if (!p || p.status !== 'suspenso') return false;
    this.resetValidation(p, ctx);
    this.move(p, 'em_prova', ctx, 'reativado pelo usuário: nova prova, LLR 0');
    return true;
  }

  // ── persistência ──

  /** `rolling` vai como texto de 1/0: serializar 300 booleanos por padrão pesava a cada gravação. */
  snapshot(): { patterns: unknown[]; rejected: [string, number][] } {
    return {
      patterns: [...this.map.values()].map(p => ({ ...p, rolling: p.rolling.map(w => (w ? '1' : '0')).join('') })),
      rejected: [...this.rejected],
    };
  }

  /** Nunca lança: entradas inválidas são ignoradas. */
  restore(snap: unknown): void {
    const s = snap as { patterns?: unknown; rejected?: unknown } | null | undefined;
    if (!s || typeof s !== 'object') return;
    if (Array.isArray(s.patterns)) {
      this.structVersion++;
      this.map.clear();
      for (const raw of s.patterns) {
        const r = raw as { rolling?: unknown } | null;
        if (r && typeof r.rolling === 'string') r.rolling = [...r.rolling].map(c => c === '1');
        const p = normalizePattern(raw);
        if (p) this.map.set(p.id, p);
      }
    }
    if (Array.isArray(s.rejected)) {
      this.rejected.clear();
      for (const r of s.rejected) {
        if (Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'number' && Number.isFinite(r[1])) this.rejected.set(r[0], r[1]);
      }
    }
  }

  // ── interno ──

  private activeCount(): number {
    let n = 0;
    // só os gerados pela descoberta contam: manual e importado (inclusive gerado exportado e
    // reimportado, que chega sem `discovery`) nunca são barrados nem descartados (D32)
    for (const p of this.map.values()) if (p.origin === 'gerado' && p.discovery && activeStatus(p.status)) n++;
    return n;
  }

  /** Abre vaga removendo o CANDIDATO gerado, não fixado, de maior p-valor — só se ele for pior que o novo. */
  private makeRoom(incomingP: number): boolean {
    let worst: LabPattern | null = null;
    for (const p of this.map.values()) {
      if (p.status !== 'candidato' || p.pinned || p.origin !== 'gerado' || !p.discovery) continue;
      if (!worst || p.discovery.pValue > worst.discovery!.pValue) worst = p;
    }
    if (!worst || worst.discovery!.pValue <= incomingP) return false;
    this.map.delete(worst.id);
    this.structVersion++;
    return true;
  }

  private fresh(id: string, sym: string, key: string, pattern: string, origin: LabPattern['origin'], ctx: IngestCtx, discovery: LabPattern['discovery']): LabPattern {
    return {
      id, sym, key, pattern, origin, status: 'candidato', pinned: false,
      cutEpoch: ctx.epochOf(sym), createdAt: ctx.now, createdSeq: ctx.seqOf(sym),
      discovery, validation: emptyValidation(), gale: null, rolling: [], approval: null,
      postApproval: { entries: 0, wins: 0 }, fallingStreak: 0, sinceReeval: 0,
      rejectedAtEpoch: null, lastP0: null,
      log: [{ t: ctx.now, text: origin === 'gerado' ? 'descoberto: candidato' : origin === 'digitos' ? 'indicado pelo ranking de dígitos: candidato' : 'adicionado à validação (manual)' }],
    };
  }

  private move(p: LabPattern, to: LabStatus, ctx: { now: number }, text: string): void {
    if (!canTransition(p.status, to)) return;
    p.status = to;
    this.structVersion++;
    p.log.push({ t: ctx.now, text: `${to.replace('_', ' ')}: ${text}` });
    if (p.log.length > LOG_MAX) p.log.splice(0, p.log.length - LOG_MAX);
  }

  private resetValidation(p: LabPattern, ctx: EntryCtx): void {
    p.validation = emptyValidation();
    p.gale = null;
    p.rolling = [];
    p.approval = null;
    p.postApproval = { entries: 0, wins: 0 };
    p.fallingStreak = 0;
    p.sinceReeval = 0;
    p.cutEpoch = ctx.epoch;
    p.createdSeq = ctx.seq;
    p.rejectedAtEpoch = null;
  }

  /** Decisão do SPRT para EM PROVA (spec 5.3). */
  private decide(p: LabPattern, ctx: EntryCtx, cfg: BookCfg): void {
    const v = p.validation;
    const maxBusts = bustLimit(v, cfg);
    const { A, B } = sprtBounds(cfg.sprtAlpha, cfg.sprtBeta);
    if (v.llr >= A && v.entries >= cfg.sprtMinEntries && v.busts <= maxBusts) {
      p.approval = { at: ctx.now, entries: v.entries, accuracy: v.wins / v.entries };
      p.postApproval = { entries: 0, wins: 0 };
      p.fallingStreak = 0;
      p.sinceReeval = 0;
      this.move(p, 'aprovado', ctx, `LLR ${v.llr.toFixed(2)} ≥ ${A.toFixed(2)} em ${v.entries} entradas`);
    } else if (v.busts > maxBusts) {
      this.reject(p, ctx, `estouros acima do limite (${v.busts} > ${maxBusts})`);
    } else if (v.llr <= B) {
      this.reject(p, ctx, `LLR ${v.llr.toFixed(2)} ≤ ${B.toFixed(2)}`);
    } else if (v.entries >= cfg.sprtMaxEntries) {
      this.reject(p, ctx, `teto de ${cfg.sprtMaxEntries} entradas sem decidir`);
    }
  }

  private reject(p: LabPattern, ctx: EntryCtx, why: string): void {
    this.move(p, 'reprovado', ctx, why);
    p.rejectedAtEpoch = ctx.epoch;
    this.rejected.set(p.id, (this.rejected.get(p.id) ?? 0) + 1);
    if (p.pinned) {
      // fixado nunca some: novo ponto de corte e LLR 0 (pendência 4 com o cliente)
      this.resetValidation(p, ctx);
      this.move(p, 'candidato', ctx, 'fixado: nova prova com novo ponto de corte');
    }
  }

  /** APROVADO / EM QUEDA: regra D9(b) a cada entrada e janela móvel D9(a) a cada `reevalEvery`. */
  private reevaluate(p: LabPattern, e: EntryInput, ctx: EntryCtx, cfg: BookCfg): void {
    p.postApproval.entries++;
    if (e.win) p.postApproval.wins++;
    const base = p.approval?.accuracy ?? null;
    if (base !== null && p.postApproval.entries >= cfg.suspendMinEntries) {
      const acc = p.postApproval.wins / p.postApproval.entries;
      if ((base - acc) * 100 >= cfg.suspendDropPts - 1e-9) { // 95% − 80% dá 14,999… em ponto flutuante
        this.move(p, 'suspenso', ctx, `assertividade ${(acc * 100).toFixed(1)}% caiu ${((base - acc) * 100).toFixed(1)} pts da aprovação (${(base * 100).toFixed(1)}%)`);
        return;
      }
    }
    p.sinceReeval++;
    if (p.sinceReeval < cfg.reevalEvery || p.rolling.length < Math.min(cfg.rollingWindow, cfg.sprtMinEntries)) return;
    p.sinceReeval = 0;
    const wins = p.rolling.reduce((a, w) => a + (w ? 1 : 0), 0);
    const wilson = wilsonLowerBound(wins, p.rolling.length, cfg.z);
    if (wilson < e.p0) {
      p.fallingStreak++;
      if (p.fallingStreak >= cfg.fallingToSuspend) {
        this.move(p, 'suspenso', ctx, `${p.fallingStreak} reavaliações seguidas com Wilson ${(wilson * 100).toFixed(1)}% abaixo do empate ${(e.p0 * 100).toFixed(1)}%`);
      } else if (p.status === 'aprovado') {
        this.move(p, 'em_queda', ctx, `Wilson ${(wilson * 100).toFixed(1)}% abaixo do empate ${(e.p0 * 100).toFixed(1)}%`);
      }
    } else {
      p.fallingStreak = 0;
      if (p.status === 'em_queda') this.move(p, 'aprovado', ctx, `Wilson ${(wilson * 100).toFixed(1)}% voltou acima do empate`);
    }
  }
}

/**
 * Estouros aceitos na prova: `approveMaxBusts` ou, numa prova longa, os que um padrão no empate teria no mesmo
 * número de ciclos (dívida 41): senão contrato de taxa intermediária reprova só por durar. 0 = nenhum, sempre.
 */
function bustLimit(v: ValidationStats, cfg: BookCfg): number {
  return cfg.approveMaxBusts === 0 ? 0 : Math.max(cfg.approveMaxBusts, Math.floor(v.expectedBusts ?? 0));
}

/** Piso absoluto de entradas para aprovar (spec 5.3); o `clampLabConfig` não deixa configurar menos. */
const MIN_APPROVAL_ENTRIES = 50;

const isCount = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0;
/** Contadores que uma prova de verdade pode ter; ausente vale 0 (snapshot antigo ou parcial). */
function coherent(v: Partial<ValidationStats>): boolean {
  const { entries = 0, wins = 0, losses = entries - wins, busts = 0 } = v;
  return [entries, wins, losses, busts].every(isCount) && wins + losses === entries && busts <= losses;
}

/** Cada nível do gale é um loss seguido: nível acima de `lossRun` ou do máximo do ciclo não aconteceu. */
function normalizeGale(g: LabPattern['gale'], lossRun: number): LabPattern['gale'] {
  if (!g || typeof g !== 'object' || !isCount(g.level) || !isCount(g.maxGales) || !Number.isFinite(g.galeMult)) return null;
  if (g.galeMult < 1 || g.level > g.maxGales || g.level > lossRun) return null;
  return { level: g.level, galeMult: g.galeMult, maxGales: g.maxGales };
}

const finite = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const finiteOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Valida a identidade e completa o resto com padrões seguros: um `lab_state_v1` parcial ou
 * corrompido nunca pode lançar no `onTick` nem deixar o LLR em NaN.
 */
function normalizePattern(raw: unknown): LabPattern | null {
  const x = raw as Partial<LabPattern> | null;
  if (!x || typeof x !== 'object') return null;
  if (typeof x.sym !== 'string' || typeof x.key !== 'string' || typeof x.pattern !== 'string') return null;
  if (!/^([WL]+|\d{3})$/.test(x.pattern) || x.id !== patternId(x.sym, x.key, x.pattern)) return null;
  if (typeof x.status !== 'string' || !(x.status in TRANSITIONS)) return null;
  const saved = (x.validation && typeof x.validation === 'object' ? x.validation : {}) as Partial<ValidationStats>;
  // contadores impossíveis não sustentam nem o LLR nem a aprovação: a prova recomeça do zero
  const sane = coherent(saved);
  const v = sane ? saved : {};
  const pa = (sane && x.postApproval && typeof x.postApproval === 'object' ? x.postApproval : {}) as Partial<LabPattern['postApproval']>;
  const ap = x.approval as Partial<NonNullable<LabPattern['approval']>> | null | undefined;
  const approval = ap && typeof ap === 'object' && Number.isFinite(ap.at) && Number.isInteger(ap.entries) && ap.entries! >= MIN_APPROVAL_ENTRIES && ap.entries! <= finite(v.entries)
    && Number.isFinite(ap.accuracy) && ap.accuracy! >= 0 && ap.accuracy! <= 1 && finite(v.wins) >= 0 && finite(v.wins) <= finite(v.entries)
    ? { at: ap.at!, entries: ap.entries!, accuracy: ap.accuracy! } : null;
  const d = x.discovery as Partial<NonNullable<LabPattern['discovery']>> | null | undefined;
  return {
    id: x.id, sym: x.sym, key: x.key, pattern: x.pattern,
    origin: x.origin === 'manual' ? 'manual' : x.origin === 'digitos' ? 'digitos' : 'gerado',
    // sem o registro da aprovação não há prova que sustente o status (só ele libera o REAL): volta à prova.
    // EM QUEDA não: em prova, o manual aceitaria a confirmação do item 12
    status: approval ? x.status : x.status === 'aprovado' ? 'em_prova' : x.status === 'em_queda' ? 'suspenso' : x.status,
    pinned: x.pinned === true,
    cutEpoch: finite(x.cutEpoch),
    createdAt: finite(x.createdAt),
    createdSeq: finite(x.createdSeq),
    discovery: d && typeof d === 'object' && Number.isFinite(d.pValue) && Number.isFinite(d.N) && d.stats && typeof d.stats === 'object'
      ? { pValue: d.pValue!, N: d.N!, stats: d.stats } : null,
    ...(typeof x.manualId === 'string' ? { manualId: x.manualId } : {}),
    validation: {
      entries: finite(v.entries), wins: finite(v.wins), losses: finite(v.losses, finite(v.entries) - finite(v.wins)), llr: finite(v.llr),
      busts: finite(v.busts), expectedBusts: Math.min(Math.max(0, finite(v.expectedBusts)), finite(v.entries)), unitPnl: finite(v.unitPnl), discarded: finite(v.discarded),
      lossRun: finite(v.lossRun), lossRuns: finite(v.lossRuns), lossRunTotal: finite(v.lossRunTotal),
      maxLossRun: finite(v.maxLossRun), minLossRun: finite(v.minLossRun),
    },
    gale: sane ? normalizeGale(x.gale, Math.min(finite(v.lossRun), finite(v.losses))) : null,
    rolling: sane && Array.isArray(x.rolling) ? x.rolling.map(w => w === true) : [],
    approval,
    postApproval: { entries: finite(pa.entries), wins: finite(pa.wins) },
    fallingStreak: finite(x.fallingStreak),
    sinceReeval: finite(x.sinceReeval),
    rejectedAtEpoch: finiteOrNull(x.rejectedAtEpoch),
    lastP0: finiteOrNull(x.lastP0),
    log: Array.isArray(x.log)
      ? x.log.filter((l): l is { t: number; text: string } => !!l && typeof l.text === 'string' && Number.isFinite(l.t)).slice(-LOG_MAX)
      : [],
  };
}
