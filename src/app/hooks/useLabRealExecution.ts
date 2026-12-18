"use client";

import { useEffect, useRef } from 'react';
import { labLease } from './realLeases';
import { activeAccountId } from './useLabMarketFeed';
import { DerivService } from '../services/DerivService';
import { operationOwner, persistBotOperation } from '../services/botOperationPersistence';
import { extractLastDigit } from '../services/bearbot2.types';
import { REAL_ACCOUNT_CHANGED } from '../services/patternLab/PatternLabEngine';
import { LabRealExecutor, errorText, type LabTradingPort, type SettledContract } from '../services/patternLab/realExecutor';
import { PROFIT_LIMIT, RealJournal, matchProfitRow, type Lookup } from '../services/patternLab/realJournal';
import { openRealTradeStore, type PendingReal, type RealTradeStore } from '../services/patternLab/realTradeStore';
import { DERIV_CONTRACT_TYPE } from '../services/patternLab/contracts';
import type { LabActions } from './useBearPatternLab';
import type { LabMode } from '../services/patternLab/types';
import type { RealLease } from '../services/realLease';
import { LOCK_HEARTBEAT_MS, TradingLock } from '../services/tradingLock';

type Actions = Pick<LabActions, 'setRealBridge' | 'recordRealResult' | 'realAborted' | 'recordLateRealResult' | 'revokeReal' | 'realEntryBlock' | 'realLimits' | 'legacyRealTrades' | 'loadRealTrades'>;

interface Args {
  /** Laboratório ligado (`labOn`). Desligado, nada é registrado. */
  enabled: boolean;
  /** O engine já existe (estado do papel restaurado). */
  ready: boolean;
  /** Conta Deriv (o mesmo objeto de `account.update`); null = sem conta. */
  accountInfo: any | null;
  actions: Actions;
  /** Modo atual do laboratório: em REAL a trava entre módulos fica com ele. */
  mode: LabMode;
}

const LAB_LOCK_REASON = 'Laboratório W/L operando REAL em outra aba: pare o REAL dele antes.';
const LEASE_LOST = 'Outro módulo ou outra aba está operando REAL: o laboratório voltou ao papel.';
const LEASE_UNSUPPORTED = 'REAL indisponível: este navegador não oferece a trava exclusiva entre abas (use HTTPS ou localhost).';
const REAL_CHANNEL = 'bb2_lab_real';
const RECHECK_MS = 15_000;
const ASK_TIMEOUT_MS = 10_000;

/** Objeto de conta para o `persistBotOperation`, com a conta da COMPRA como ativa. */
function accountInfoFor(account: string): any | null {
  const info = DerivService.getInstance().getStorageDerivAccount()?.[0];
  const t = info?.tokens?.find((x: any) => (x.acct ?? x.loginid) === account);
  return t ? { ...info, activeToken: t.token } : null;
}

/** Último dígito de um valor exibido pela Deriv (string com as casas decimais certas). */
function lastDigitOf(display: unknown, raw: unknown, sym: string): number | null {
  if (typeof display === 'string' && /\d$/.test(display)) return Number(display.slice(-1));
  const n = Number(raw);
  return Number.isFinite(n) ? extractLastDigit(n, sym) : null;
}

/** POC terminal no formato do executor; null = ainda aberto ou sem lucro válido (o lucro é opcional na API). A API Options manda `exit_spot` em texto e `underlying_symbol`. */
function toSettled(c: any): SettledContract | null {
  if (!isTerminal(c) || c.profit == null || c.profit === '' || !Number.isFinite(Number(c.profit))) return null;
  const sym = String(c.underlying_symbol ?? c.underlying ?? '');
  const buy = Number(c.buy_price);
  return {
    profit: Number(c.profit),
    buyPrice: Number.isFinite(buy) && buy > 0 ? buy : null,
    entryDigit: lastDigitOf(c.entry_tick_display_value ?? c.entry_spot_display_value ?? c.entry_spot, c.entry_tick, sym),
    exitDigit: lastDigitOf(c.exit_tick_display_value ?? c.exit_spot_display_value ?? c.exit_spot, c.exit_tick, sym),
    raw: c,
  };
}

/** `send` com prazo: se a conexão cai depois do envio ele nunca responde, e a conferência ficaria presa. */
function ask(payload: Record<string, unknown>): Promise<any> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('Sem resposta da Deriv.')), ASK_TIMEOUT_MS); });
  return Promise.race([DerivService.getInstance().send(payload), late]).finally(() => clearTimeout(timer));
}

/** O que houve com uma ordem que ficou no diário: primeiro o contrato, depois o extrato da conta. */
async function lookupOrder(p: PendingReal, known: Set<number>): Promise<Lookup> {
  const deriv = DerivService.getInstance();
  // "não achei" só vale se a pergunta foi respondida pela conta da ordem do começo ao fim
  const sameAccount = () => { if (deriv.getTradingAccountId() !== p.account) throw new Error('Canal de trading em outra conta.'); };
  sameAccount();
  if (p.contractId !== null) {
    const res = await ask({ proposal_open_contract: 1, contract_id: p.contractId }).catch(() => null);
    const c = res?.proposal_open_contract;
    if (c?.contract_id != null) {
      const s = toSettled(c);
      if (s) return { kind: 'settled', contractId: p.contractId, c: s };
      if (!isTerminal(c)) return { kind: 'open' };
    }
  }
  const from = Math.floor(p.openedAt / 1000) - 60;
  const res = await ask({
    profit_table: 1, description: 1, limit: PROFIT_LIMIT, sort: 'ASC', date_from: String(from), contract_type: [DERIV_CONTRACT_TYPE[p.req.kind]],
  });
  sameAccount();
  const found = matchProfitRow(p, res?.profit_table?.transactions ?? [], known);
  if (found.kind !== 'settled') return found;
  // o extrato basta para o resultado e a gravação; o POC completa os dígitos
  const poc = await ask({ proposal_open_contract: 1, contract_id: found.contractId }).catch(() => null);
  const c = poc?.proposal_open_contract;
  const s = c?.contract_id != null ? toSettled(c) : null;
  return s ? { ...found, c: s } : found;
}

/** Uma conexão por aba, que sobrevive à página: um contrato pode liquidar depois que ela fecha. */
let storePromise: Promise<RealTradeStore> | null = null;
const sharedStore = () => (storePromise ??= openRealTradeStore());
/** Só para os testes: a próxima montagem abre o banco de novo. */
export function resetSharedStore(): void { storePromise = null; }

function isTerminal(c: any): boolean {
  if (c.is_sold === 1 || c.is_sold === true) return true;
  const st = String(c.status || '').toLowerCase();
  return st === 'won' || st === 'lost';
}

function derivPort(): LabTradingPort {
  const deriv = DerivService.getInstance();
  return {
    buy: async ({ sym, contractType, barrier, stake }) => {
      // o `send` rejeita com o objeto `data.error` da Deriv: vira texto aqui
      const res = await deriv.send({
        buy: 1, price: stake,
        parameters: {
          amount: stake, basis: 'stake', contract_type: contractType, currency: 'USD',
          duration: 1, duration_unit: 't',
          // A API Options nomeia o ativo como `underlying_symbol` (o `symbol` do v3 derruba a ordem).
          underlying_symbol: sym, barrier: String(barrier),
        },
      }).catch((err: unknown) => ({ error: errorText(err) }));
      const id = res?.buy?.contract_id;
      if (id != null) return { contractId: Number(id) };
      return { error: typeof res?.error === 'string' ? res.error : errorText(res?.error) };
    },
    watch: (contractId, onSettled) => {
      const listener = deriv.observerInstance.on('deriv.proposal_open_contract', (data: any) => {
        const c = data?.proposal_open_contract;
        if (!c || Number(c.contract_id) !== contractId) return;
        const s = toSettled(c);
        if (s) onSettled(s);
      });
      deriv.subscribe({ proposal_open_contract: 1, contract_id: contractId }).catch(() => { /* o POC também chega pelo stream da compra */ });
      return () => deriv.observerInstance.removeById(listener);
    },
  };
}

/**
 * Execução REAL própria do laboratório na página `/laboratorio-wl` (exec-plan 2026-12-10, módulo
 * próprio, Fase 3): registra um `LabRealExecutor` como ponte do engine, compra direto na Deriv e
 * segura a trava entre módulos (`tradingLock`) enquanto o laboratório está em REAL.
 */
export function useLabRealExecution({ enabled, ready, accountInfo, actions, mode }: Args): void {
  const accountRef = useRef(accountInfo);
  const actionsRef = useRef(actions);
  accountRef.current = accountInfo;
  actionsRef.current = actions;
  const lockRef = useRef<TradingLock | null>(null);
  const leaseRef = useRef<RealLease | null>(null);
  const syncRef = useRef<() => void>(() => {});
  const recheckRef = useRef<() => void>(() => {});
  const readyRef = useRef(ready);
  readyRef.current = ready;

  useEffect(() => {
    if (!enabled) return;
    const tabId = `lab-${Math.random().toString(36).slice(2)}`;
    const lock = new TradingLock(window.localStorage, () => Date.now(), tabId);
    lockRef.current = lock;
    const lease = labLease();
    leaseRef.current = lease;
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(REAL_CHANNEL);
    const journal = new RealJournal({
      store: sharedStore,
      lookup: lookupOrder,
      persist: (raw, account, buyer) => (buyer
        ? persistBotOperation(raw, { name: buyer.name, activeToken: account, tokens: [{ token: account, is_virtual: buyer.virtual }] }, buyer.owner)
        : persistBotOperation(raw, accountInfoFor(account))),
      buyer: (account) => {
        const info = accountRef.current; // a conta desta página: a guardada no navegador pode ser a de outra aba
        const token = info?.tokens?.find((t: any) => (t.acct ?? t.loginid) === account);
        return token ? { owner: operationOwner(), name: info.name, virtual: token.is_virtual === true } : null;
      },
      now: () => Date.now(),
      // canal próprio por aviso: a página pode já ter fechado o dela quando o contrato liquida
      changed: () => { if (typeof BroadcastChannel === 'undefined') return; const c = new BroadcastChannel(REAL_CHANNEL); c.postMessage('changed'); c.close(); },
    });
    const executor = new LabRealExecutor({
      port: derivPort(),
      sink: {
        recordRealResult: (r) => actionsRef.current.recordRealResult(r),
        realAborted: (o) => actionsRef.current.realAborted(o),
        recordLateRealResult: (r) => actionsRef.current.recordLateRealResult(r),
      },
      journal,
      recheck: () => recheckRef.current(),
      accountId: () => {
        const shown = activeAccountId(accountRef.current);
        return shown !== null && DerivService.getInstance().getTradingAccountId() === shown ? shown : null;
      },
      lockedBy: () => (lease.supported ? lock.heldByOther('laboratorio')?.reason ?? null : LEASE_UNSUPPORTED),
      leaseHeld: () => lease.held(),
      limits: () => actionsRef.current.realLimits(),
      entryBlock: () => actionsRef.current.realEntryBlock(),
    });
    actionsRef.current.setRealBridge(executor);

    let retry: ReturnType<typeof setTimeout> | null = null;
    let running: Promise<void> = Promise.resolve();
    let dead = false;
    let legacyDone = false;
    const sync = async () => {
      const account = activeAccountId(accountRef.current);
      if (dead || !account || !readyRef.current) return;
      if (retry) { clearTimeout(retry); retry = null; }
      const left = await (legacyDone ? Promise.resolve() : journal.importLegacy(actionsRef.current.legacyRealTrades()))
        .then(() => { legacyDone = true; return journal.sync(account, (p, id, c) => executor.claim(p, id, c), (rows) => {
          if (!dead && activeAccountId(accountRef.current) === account) actionsRef.current.loadRealTrades(account, rows);
        }); })
        .catch(() => 1); // banco ou rede falhou: a porta segue fechada e tentamos de novo
      if (left && !dead) retry = setTimeout(() => syncRef.current(), RECHECK_MS);
    };
    syncRef.current = () => { running = running.then(sync); }; // uma conferência por vez
    recheckRef.current = () => { journal.hold(); syncRef.current(); };
    channel?.addEventListener('message', () => syncRef.current());
    // reconexão do canal de trading: o POC de um contrato vivo pode ter se perdido (dívida 47)
    const onOpen = DerivService.getInstance().observerInstance.on('open', () => syncRef.current());

    return () => {
      dead = true;
      if (retry) clearTimeout(retry);
      syncRef.current = () => {};
      recheckRef.current = () => {};
      DerivService.getInstance().observerInstance.removeById(onOpen);
      channel?.close();
      lease.release();
      leaseRef.current = null;
      executor.dispose();
      actionsRef.current.setRealBridge(null);
      lock.release('laboratorio');
      lockRef.current = null;
    };
  }, [enabled]);

  // Em REAL a trava fica com o laboratório (renovada); no papel, solta.
  useEffect(() => {
    const lock = lockRef.current;
    if (!enabled || !lock) return;
    const lease = leaseRef.current;
    if (mode !== 'REAL' || !lease) { lock.release('laboratorio'); return; }
    // até a posse ser confirmada a porta recusa toda ordem (`leaseHeld`)
    let stale = false;
    void lease.acquire().then((ok) => {
      if (stale) return;
      // quem tinha a posse antes pode ter deixado contrato sem resultado: conferir antes de comprar
      if (ok) recheckRef.current(); else actionsRef.current.revokeReal(LEASE_LOST);
    });
    lock.acquire('laboratorio', LAB_LOCK_REASON);
    const id = setInterval(() => lock.acquire('laboratorio', LAB_LOCK_REASON), LOCK_HEARTBEAT_MS);
    return () => { stale = true; clearInterval(id); lease.release(); lock.release('laboratorio'); };
  }, [enabled, mode]);

  // Conta trocou ou caiu: a autorização era da conta anterior. Vale também com o REAL só pedido, e não
  // depende do `mode` da tela, que chega até 250 ms atrasado.
  const account = activeAccountId(accountInfo);
  const prevAccount = useRef(account);
  useEffect(() => {
    if (prevAccount.current !== account) actionsRef.current.revokeReal(REAL_ACCOUNT_CHANGED);
    prevAccount.current = account;
    if (enabled && ready && account) recheckRef.current();
  }, [account, enabled, ready]);
}
