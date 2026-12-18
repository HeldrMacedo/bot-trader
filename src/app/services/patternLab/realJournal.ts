import { DERIV_CONTRACT_TYPE } from './contracts';
import type { RealEntryRequest } from './decision';
import { REAL_TIMEOUT_MS, type SettledContract } from './realExecutor';
import { LEGACY_ACCOUNT, type PendingReal, type RealBuyer, type RealTrade, type RealTradeStore } from './realTradeStore';

/**
 * Diário das ordens REAL (exec-plan 2026-12-15, persistência, R03, R06 e dívida 47). A ordem é gravada
 * antes da compra e só sai do diário quando a liquidação está gravada ou quando a Deriv confirma que a
 * compra não existiu. Vive fora da página: sair, recarregar ou perder a conexão não perde contrato.
 */

/** Linha do `profit_table` (com `description: 1`) que nos interessa. */
export interface ProfitRow {
  contract_id?: number | null; contract_type?: string; underlying_symbol?: string;
  buy_price?: number | string; sell_price?: number | string; purchase_time?: number; sell_time?: number | null;
  shortcode?: string;
}

export type Lookup =
  | { kind: 'settled'; contractId: number; c: SettledContract }
  | { kind: 'open' | 'none' | 'ambiguous' };

/** Folga entre o relógio local e o da Deriv ao procurar uma compra sem resposta, em segundos. */
const BEFORE_S = 60, AFTER_S = 180;
/** Linhas pedidas ao `profit_table` (o máximo da API), da mais antiga para a mais nova. */
export const PROFIT_LIMIT = 500;

const isPrice = (v: unknown): boolean => v != null && v !== '' && Number.isFinite(Number(v));

/** Barreira do contrato de dígito no `shortcode` (`DIGITDIFF_R_100_0.38_1763000000_1T_7_0`); null = formato desconhecido. */
const barrierOf = (r: ProfitRow): number | null => {
  const m = /^DIGIT.*_\d+T_(\d)_/.exec(r.shortcode ?? '');
  return m ? Number(m[1]) : null;
};

/** Acha no `profit_table` o contrato de uma ordem sem id. Mais de um candidato nunca é escolhido no palpite. */
export function matchProfitRow(p: PendingReal, rows: ProfitRow[], known: Set<number>): Lookup {
  const opened = p.openedAt / 1000;
  let hits = rows.filter(r => {
    const id = Number(r.contract_id);
    if (!id || !r.sell_time || !isPrice(r.sell_price) || !isPrice(r.buy_price)) return false;
    if (p.contractId !== null) return id === p.contractId;
    return !known.has(id) && r.contract_type === DERIV_CONTRACT_TYPE[p.req.kind] && r.underlying_symbol === p.req.sym
      && Math.abs(Number(r.buy_price) - p.req.stake) < 0.005
      && Number(r.purchase_time) >= opened - BEFORE_S && Number(r.purchase_time) <= opened + AFTER_S;
  });
  // página cheia que acaba antes do fim da janela: a nossa compra pode estar na próxima
  if (p.contractId === null && rows.length >= PROFIT_LIMIT && Number(rows[rows.length - 1].purchase_time) <= opened + AFTER_S) return { kind: 'ambiguous' };
  if (p.contractId === null) {
    // outra barreira não é a nossa ordem, mas também não prova que ela não existiu: segue em aberto
    const other = hits.filter(r => { const b = barrierOf(r); return b !== null && b !== p.req.barrier; });
    if (other.length === hits.length && hits.length) return { kind: 'ambiguous' };
    hits = hits.filter(r => !other.includes(r));
  }
  if (hits.length !== 1) return { kind: hits.length ? 'ambiguous' : 'none' };
  const h = hits[0], buy = Number(h.buy_price), profit = +(Number(h.sell_price) - buy).toFixed(2);
  return {
    kind: 'settled', contractId: Number(h.contract_id),
    // `raw` no formato do POC: a operação é gravada mesmo que o POC do contrato encerrado não venha
    c: {
      profit, buyPrice: buy, entryDigit: null, exitDigit: null,
      raw: { ...h, profit, status: profit > 0 ? 'won' : 'lost', barrier: String(p.req.barrier), currency: 'USD', date_expiry: h.sell_time },
    },
  };
}

export interface JournalDeps {
  store(): Promise<RealTradeStore>;
  /** Pergunta à Deriv (conta da ordem conectada) o que houve com ela. */
  lookup(p: PendingReal, known: Set<number>): Promise<Lookup>;
  /** Grava em `Operation` com a conta da COMPRA; o servidor recusa contrato repetido. */
  persist(raw: unknown, account: string, buyer?: RealBuyer): void;
  /** Quem está comprando agora nesta conta; null = conta não encontrada. */
  buyer?(account: string): RealBuyer | null;
  now(): number;
  /** Avisa as outras instâncias (abas) de que há linha nova. */
  changed(): void;
}

/** O executor assume a ordem que ele ainda acompanha: true = liquidação gravada; false = segue em aberto. null = não é dele. */
export type Claim = (p: PendingReal, contractId: number, c: SettledContract) => Promise<boolean> | null;

/** Compra sem rastro na Deriv depois deste prazo não existiu. */
const NEVER_BOUGHT_MS = 2 * 60_000;
/** Pendência que a Deriv respondeu sem esclarecer sai do caminho depois de um dia (já não afeta o stop de hoje). */
const GIVE_UP_MS = 24 * 60 * 60_000;

let seq = 0;

export class RealJournal {
  /** Conta → ordens sem conferência; ausente = ainda não sincronizada. */
  private unresolved = new Map<string, number>();
  /** Sobe a cada `hold`: conferência começada antes dele não libera a porta. */
  private generation = 0;
  private store: Promise<RealTradeStore> | null = null;

  constructor(private deps: JournalDeps) {}

  private db(): Promise<RealTradeStore> { return (this.store ??= this.deps.store()); }

  /** Motivo para ainda não comprar nesta conta; null = resultado carregado e nenhum contrato sem conferência. */
  block(account: string): string | null {
    const n = this.unresolved.get(account);
    if (n === undefined) return 'Carregando o resultado REAL desta conta.';
    return n ? `Conferindo ${n} ordem(ns) anterior(es) na Deriv antes de operar.` : null;
  }

  /** Fecha a porta até a próxima conferência terminar (conta trocada, contrato sem resultado no prazo). */
  hold(): void { this.generation++; this.unresolved.clear(); }

  /** Rejeita se não deu para gravar: sem diário não há compra. */
  async open(account: string, req: RealEntryRequest): Promise<string> {
    const db = await this.db();
    if (db.fallback) throw new Error('Sem armazenamento durável neste navegador: REAL indisponível.');
    const id = `${this.deps.now()}-${++seq}-${Math.random().toString(36).slice(2)}`;
    const buyer = this.deps.buyer?.(account);
    if (buyer === null) throw new Error('Conta da compra não identificada: ordem não enviada. Recarregue a página.');
    await db.putPending({ id, account, contractId: null, openedAt: this.deps.now(), req, ...(buyer && { buyer }) });
    return id;
  }

  async bought(id: string, contractId: number): Promise<void> { await (await this.db()).setContract(id, contractId); }

  /** A Deriv recusou a compra. */
  async failed(id: string): Promise<void> { await (await this.db()).removePending(id, null); }

  /** Liquidação: true só na primeira vez que o contrato é contado. */
  async settle(id: string, account: string, req: RealEntryRequest, contractId: number, c: SettledContract, at = this.deps.now()): Promise<boolean> {
    const db = await this.db();
    // lido do registro, e não da memória: a ordem pode ser de outra aba ou de antes da recarga. Falha de leitura rejeita: a ordem fica para a próxima conferência
    const buyer = (await db.listPending(account)).find(p => p.id === id)?.buyer;
    const first = await db.settle(account, tradeOf(req, contractId, c, at), id);
    if (first) { if (c.raw) this.deps.persist(c.raw, account, buyer); this.deps.changed(); }
    return first;
  }

  /** Linhas do snapshot antigo (sem conta nem contrato): ids negativos, então reimportar não duplica. */
  async importLegacy(trades: RealTrade[]): Promise<void> {
    const db = await this.db();
    for (const t of trades) await db.settle(LEGACY_ACCOUNT, t);
  }

  /**
   * Conta conectada (ou reconectada): mostra o que já está gravado, confere as ordens em aberto e só então
   * libera a porta (`block`), com o resultado completo já entregue a `apply`.
   */
  async sync(account: string, claim: Claim, apply: (trades: RealTrade[]) => void): Promise<number> {
    const gen = this.generation;
    apply(await this.load(account));
    const left = await this.reconcile(account, claim);
    apply(await this.load(account));
    if (gen === this.generation) this.unresolved.set(account, left);
    return left;
  }

  /** Liquidações da conta mais as antigas, que não tinham conta. */
  async load(account: string): Promise<RealTrade[]> {
    const db = await this.db();
    return [...await db.list(LEGACY_ACCOUNT), ...await db.list(account)];
  }

  /**
   * Confere as ordens sem liquidação da conta conectada e devolve quantas seguem em aberto. Sem resposta da
   * Deriv (rede, canal em outra conta) a ordem continua no diário, por mais velha que seja: o REAL espera.
   */
  private async reconcile(account: string, claim: Claim): Promise<number> {
    const db = await this.db();
    const known = new Set((await db.list(account)).map(t => t.contractId));
    const pending = await db.listPending(account);
    for (const p of pending) if (p.contractId !== null) known.add(p.contractId); // contrato de outra ordem não serve a uma sem id
    let left = 0;
    for (const p of pending) {
      const age = this.deps.now() - p.openedAt;
      // a compra ainda pode responder com o contrato certo: não procurar um parecido no extrato
      if (p.contractId === null && age < REAL_TIMEOUT_MS) { left++; continue; }
      const r = await this.deps.lookup(p, known).catch(() => null);
      if (!r) left++;
      else if (r.kind === 'settled') {
        // a consulta demorou: a compra pode ter respondido (vale o contrato dela) ou outra aba ter liquidado
        const now = (await db.listPending(account)).find(x => x.id === p.id);
        if (!now) continue;
        if (now.contractId !== p.contractId) { left++; continue; }
        known.add(r.contractId);
        const mine = claim(p, r.contractId, r.c);
        if (!mine) await this.settle(p.id, account, p.req, r.contractId, r.c, p.openedAt);
        else if (!await mine) left++;
      } else if ((r.kind === 'none' && p.contractId === null && age > NEVER_BOUGHT_MS) || (r.kind !== 'open' && age > GIVE_UP_MS)) {
        if (!await db.removePending(p.id, p.contractId)) left++;
      } else left++;
    }
    return left;
  }
}

/** Registro do log a partir do pedido (payout cotado, base e métricas congelados) e do que a Deriv devolveu. */
export function tradeOf(req: RealEntryRequest, contractId: number, c: SettledContract, at: number): RealTrade {
  return {
    contractId, t: new Date(at).toISOString(), mode: 'REAL', sym: req.sym, key: req.key, pattern: req.pattern,
    galeLevel: req.galeLevel, baseStake: req.baseStake, stake: c.buyPrice !== null && c.buyPrice > 0 ? c.buyPrice : req.stake,
    payout: req.payout, entryDigit: c.entryDigit, exitDigit: c.exitDigit, result: c.profit > 0 ? 'WIN' : 'LOSS', profit: c.profit, meta: req.meta,
  };
}
