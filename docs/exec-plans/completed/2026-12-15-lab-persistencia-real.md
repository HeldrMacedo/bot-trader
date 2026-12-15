# Laboratório W/L: cada liquidação REAL contada uma vez — exec-plan

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: superpowers:subagent-driven-development (recomendada) ou superpowers:executing-plans, tarefa por tarefa. Os passos usam checkbox (`- [ ]`). **TDD sempre:** teste falhando, ver falhar, implementar.

**Objetivo:** todo contrato REAL do laboratório é registrado por conta e `contract_id`, uma única vez, mesmo com duas abas, recarga, saída da página ou queda da conexão; e o stop nunca ignora uma perda.

**Arquitetura:** o REAL sai do snapshot do papel e vai para um banco próprio (`bb2_lab_real`), com uma linha por conta × contrato. A ordem entra num diário **antes** da compra e só sai dele liquidada ou desmentida pela Deriv (`RealJournal`). Ao abrir a página, trocar de conta ou reconectar, o diário confere o que ficou em aberto e só então a porta do REAL abre. O resultado em memória do engine é a projeção dessas linhas.

**Tecnologia:** Next.js 16, React 19, TypeScript, IndexedDB, BroadcastChannel, vitest com `fake-indexeddb`.

**Spec:** [REVISAO_LABORATORIO_WL.md](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md), itens **R03, R06, R09 e R10**; [LABORATORIO_PADROES.md](../../doc_laboratorio_wl/LABORATORIO_PADROES.md), itens 13, 16 e 18; dívidas 47 e 49 em [tech-debt-tracker.md](../tech-debt-tracker.md).

**Estado:** concluído em 2026-12-15, com a revisão do Codex aplicada. Falta o gate em conta virtual (plano de [conformidade](../active/2026-12-15-lab-conformidade-homologacao.md)): até lá, **não usar o REAL com dinheiro**. Os diffs abaixo são os do plano; o código final difere deles nos pontos do log de progresso e de decisões. **Partiu de** [execução REAL](2026-12-15-lab-execucao-real.md) concluído (usa `accountId`, `leaseHeld` e `getTradingAccountId`).

## Restrições globais

- `services/patternLab/` continua puro. `realTradeStore.ts` entra na lista `STORAGE_ADAPTERS` do `architectureGuard.test.ts`, como o `tickStore.ts`.
- Nenhum dado do usuário é apagado na migração: o bloco `real` do snapshot antigo é copiado adiante e as chaves atuais (`bb2_lab`, `bb2_lab_config`) não mudam.
- LIMPAR HISTÓRICO e ZERAR PAPEL não alcançam as linhas do REAL.
- O token da conta nunca é gravado: a chave é o `acct`.
- `persistBotOperation` continua sendo chamado uma vez por contrato, com a conta da **compra**; o servidor recusa `contractId` repetido (`@unique` em `Operation`).
- Textos exatos: `'Carregando o resultado REAL desta conta.'`, `'Conferindo N ordem(ns) anterior(es) na Deriv antes de operar.'`, `'Sem armazenamento durável neste navegador: REAL indisponível.'`, `'Ordem cancelada antes do envio.'`.
- Prazos: compra sem rastro na Deriv é descartada depois de **2 min**; pendência que a Deriv não esclarece, depois de **24 h**; nova conferência a cada **15 s** enquanto houver pendência.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push, sem merge. `git add` só dos arquivos da tarefa.

## Foco da revisão

1. Uma liquidação chega **enquanto** a leitura do banco corre: a carga une, não substitui (Tarefa 4).
2. "Não achei" respondido por **outra conta**, porque o canal trocou no meio da conferência, não pode descartar a ordem (Tarefa 5).
3. A conta ou a posse muda durante a gravação do diário: a compra não sai (Tarefa 5).
4. Dois contratos parecidos no extrato: nunca escolher no palpite (Tarefa 3).
5. Snapshot gravado por versão antiga, sem os acumuladores do dia, ou corrompido (Tarefa 1).

## Como este plano foi preparado

R03, R09 e R10 foram reproduzidos em teste em 2026-12-15. Os diffs saíram de um protótipo aplicado sobre o resultado do plano de execução REAL, que passou na suíte e no `tsc`; nada está no código. Aplique pelo conteúdo, não pelo número da linha.

**Achado extra, incluído na Tarefa 5:** a API Options devolve `exit_spot` em texto e `underlying_symbol`, sem os campos `*_display_value` ([referência](../../documentacao_deriv/Legacy_vs_New_API/comparison/proposal-open-contract.md)). O hook atual lê `underlying` e os campos removidos, então o dígito de entrada e o de saída ficam vazios no log do REAL. O clássico e o `finishedTrade` já leem do jeito novo.

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `patternLab/ledger.ts` | Acumuladores por dia, mercado e contrato |
| `patternLab/decision.ts`, `types.ts` | Pedido leva base e métricas congeladas; registro leva `contractId` |
| `patternLab/realTradeStore.ts` (novo) | Banco `bb2_lab_real`: liquidações e ordens em aberto |
| `patternLab/realJournal.ts` (novo) | Diário: abrir, comprar, liquidar, conferir, migrar |
| `patternLab/PatternLabEngine.ts` | `loadRealTrades`, `legacyRealTrades`; REAL fora do snapshot do papel |
| `patternLab/realExecutor.ts`, `hooks/useLabRealExecution.ts` | Compra pelo diário; conferência na abertura, na troca de conta e na reconexão |

---

### Tarefa 1: resumo do dia sem o limite de 2.000 registros (R09)

**Arquivos:** modificar `src/app/services/patternLab/ledger.ts`; teste `src/__tests__/labLedger.test.ts`.

**Interfaces:**
- Produz: `dayKey(ms: number): string` (dia no fuso do navegador, D22) e `LedgerSnapshot.days`. `summaryToday(now)` e `summaryByContract(now)` mantêm a assinatura.

- [x] **Passo 1: teste falhando** (usa o `rec` que o arquivo já define)

```diff
@@ -16,2 +16,44 @@ const rec = (over: Partial<NewRec> = {}): NewRec => ({
 
+describe('resumo do dia além do limite de registros (R09)', () => {
+  const NOON = new Date(2026, 11, 15, 12).getTime();
+  const at = (ms: number, over: Record<string, unknown> = {}) => rec({ t: new Date(ms).toISOString(), ...over });
+
+  it('2.001 entradas no dia: a primeira, já fora da lista, segue no resumo, por contrato e depois de recarregar', () => {
+    const l = new PaperLedger(0, true);
+    l.add(at(NOON, { profit: -1, result: 'LOSS' }));
+    for (let i = 0; i < 2000; i++) l.add(at(NOON + 1000));
+    const check = (x: PaperLedger) => {
+      expect(x.records).toHaveLength(2000);
+      expect(x.summaryToday(NOON)).toMatchObject({ entries: 2001, losses: 1 });
+      expect(x.summaryByContract(NOON)[0].today).toMatchObject({ entries: 2001, losses: 1 });
+    };
+    check(l);
+    const back = new PaperLedger(0, true);
+    back.restore(JSON.parse(JSON.stringify(l.snapshot())));
+    check(back);
+  });
+
+  it('vira na meia-noite local e guarda só dois dias', () => {
+    const l = new PaperLedger(0, true);
+    const midnight = new Date(2026, 11, 16).getTime();
+    l.add(at(midnight - 86_400_000 - 1));
+    l.add(at(midnight - 1));
+    l.add(at(midnight));
+    expect(l.summaryToday(midnight - 1).entries).toBe(1);
+    expect(l.summaryToday(midnight).entries).toBe(1);
+    expect(l.snapshot().days).toHaveLength(2);
+  });
+
+  it('snapshot antigo, sem `days`, recalcula dos registros guardados; corrompido também', () => {
+    const l = new PaperLedger(0, true);
+    l.add(at(NOON));
+    const snap = l.snapshot();
+    for (const days of [undefined, 'lixo', [['2026-12-15', [['R_100|over:1', { entries: 'x' }]]]]]) {
+      const back = new PaperLedger(0, true);
+      back.restore({ ...snap, days });
+      expect(back.summaryToday(NOON).entries).toBe(1);
+    }
+  });
+});
+
 describe('PaperLedger', () => {
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labLedger.test.ts`. Esperado: FAIL, `entries: 2000` em vez de `2001`.

- [x] **Passo 3: implementar**

```diff
@@ -28,2 +28,21 @@ export interface LedgerSnapshot {
   contracts?: [string, DaySummary][];
+  /** Dia local (`dayKey`) → `sym|key` → resumo. Não depende do limite de registros guardados (R09). */
+  days?: [string, [string, DaySummary][]][];
+}
+
+/** Dias guardados nos acumuladores: hoje e ontem bastam (a virada usa o relógio de quem lê). */
+const MAX_DAYS = 2;
+
+/** Dia no fuso do navegador (D22), ordenável como texto. */
+export function dayKey(ms: number): string {
+  const d = new Date(ms);
+  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
+}
+
+const emptyDay = (): DaySummary => ({ entries: 0, wins: 0, losses: 0, pnl: 0 });
+
+function addTo(s: DaySummary, r: LabTradeRecord): void {
+  s.entries++;
+  if (r.result === 'WIN') s.wins++; else s.losses++;
+  s.pnl = +(s.pnl + r.profit).toFixed(2);
 }
@@ -43,2 +62,3 @@ export class PaperLedger {
   private con = new Map<string, DaySummary>();
+  private days = new Map<string, Map<string, DaySummary>>();
 
@@ -73,2 +93,3 @@ export class PaperLedger {
     this.con.clear();
+    this.days.clear();
   }
@@ -77,10 +98,5 @@ export class PaperLedger {
   summaryToday(now: number): DaySummary {
-    const d = new Date(now);
-    const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
-    const out: DaySummary = { entries: 0, wins: 0, losses: 0, pnl: 0 };
-    for (const r of this.records) {
-      if (Date.parse(r.t) < midnight) continue;
-      out.entries++;
-      if (r.result === 'WIN') out.wins++; else out.losses++;
-      out.pnl += r.profit;
+    const out = emptyDay();
+    for (const s of this.days.get(dayKey(now))?.values() ?? []) {
+      out.entries += s.entries; out.wins += s.wins; out.losses += s.losses; out.pnl += s.pnl;
     }
@@ -101,17 +117,6 @@ export class PaperLedger {
   summaryByContract(now: number): ContractSummary[] {
-    const d = new Date(now);
-    const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
-    const today = new Map<string, DaySummary>();
-    for (const r of this.records) {
-      if (Date.parse(r.t) < midnight) continue;
-      const k = `${r.sym}|${r.key}`;
-      const s = today.get(k) ?? { entries: 0, wins: 0, losses: 0, pnl: 0 };
-      s.entries++;
-      if (r.result === 'WIN') s.wins++; else s.losses++;
-      s.pnl = +(s.pnl + r.profit).toFixed(2);
-      today.set(k, s);
-    }
+    const today = this.days.get(dayKey(now));
     return [...this.con.entries()].map(([k, total]) => {
       const [sym, key] = k.split('|');
-      return { sym, key, today: today.get(k) ?? { entries: 0, wins: 0, losses: 0, pnl: 0 }, total: { ...total } };
+      return { sym, key, today: { ...(today?.get(k) ?? emptyDay()) }, total: { ...total } };
     });
@@ -133,6 +138,19 @@ export class PaperLedger {
     let c = this.con.get(ck);
-    if (!c) { c = { entries: 0, wins: 0, losses: 0, pnl: 0 }; this.con.set(ck, c); }
-    c.entries++;
-    if (win) c.wins++; else c.losses++;
-    c.pnl = +(c.pnl + r.profit).toFixed(2);
+    if (!c) { c = emptyDay(); this.con.set(ck, c); }
+    addTo(c, r);
+    this.accumulateDay(r);
+  }
+
+  private accumulateDay(r: LabTradeRecord): void {
+    const day = dayKey(Date.parse(r.t));
+    let pairs = this.days.get(day);
+    if (!pairs) {
+      pairs = new Map();
+      this.days.set(day, pairs);
+      for (const old of [...this.days.keys()].sort().slice(0, -MAX_DAYS)) this.days.delete(old);
+    }
+    const k = `${r.sym}|${r.key}`;
+    let s = pairs.get(k);
+    if (!s) { s = emptyDay(); pairs.set(k, s); }
+    addTo(s, r);
   }
@@ -144,2 +162,3 @@ export class PaperLedger {
       totals: { ...this.tot }, patterns: this.byPattern(), contracts: [...this.con.entries()].map(([k, v]) => [k, { ...v }]),
+      days: [...this.days].map(([day, pairs]) => [day, [...pairs].map(([k, v]): [string, DaySummary] => [k, { ...v }])]),
     };
@@ -167,2 +186,3 @@ export class PaperLedger {
     this.con.clear();
+    this.days.clear();
     const t = s.totals;
@@ -175,2 +195,4 @@ export class PaperLedger {
       for (const [k, v] of s.contracts!) this.con.set(k, { ...v });
+      if (isDays(s.days)) for (const [day, pairs] of s.days) this.days.set(day, new Map(pairs.map(([k, v]) => [k, { ...v }])));
+      else for (const r of [...records].reverse()) this.accumulateDay(r); // snapshot anterior ao R09
       return;
@@ -186,2 +208,4 @@ const isNumOrNull = (v: unknown): boolean => v === null || isNum(v);
 const isDay = (v: unknown): v is DaySummary => !!v && typeof v === 'object' && [(v as DaySummary).entries, (v as DaySummary).wins, (v as DaySummary).losses, (v as DaySummary).pnl].every(isNum);
+const isPairs = (v: unknown): v is [string, DaySummary][] => Array.isArray(v) && v.every(c => Array.isArray(c) && typeof c[0] === 'string' && isDay(c[1]));
+const isDays = (v: unknown): v is [string, [string, DaySummary][]][] => Array.isArray(v) && v.every(d => Array.isArray(d) && typeof d[0] === 'string' && isPairs(d[1]));
 const isPatternSummary = (v: unknown): v is PatternSummary => isDay(v) && typeof (v as PatternSummary).sym === 'string' && typeof (v as PatternSummary).key === 'string' && typeof (v as PatternSummary).pattern === 'string';
```

- [x] **Passo 4: ver passar.** Run: `npx vitest run src/__tests__/labLedger src/__tests__/labEngine src/__tests__/labControl`. Esperado: PASS.

- [x] **Passo 5: commit** `fix(laboratorio-wl): resumo do dia não depende da lista de registros`.

---

### Tarefa 2: base e payout cotado congelados na ordem (R10)

**Arquivos:** modificar `src/app/services/patternLab/decision.ts`, `types.ts`, `realExecutor.ts`; testes `labEngineExec.test.ts`, `labRealExecutor.test.ts`, `labRealExecution.test.ts`, `labOperatorReal.test.ts`.

**Interfaces:**
- Produz: `RealEntryRequest` com `baseStake: number` e `meta: LabTradeMeta`; `ExternalResult` sem `payout` nem `baseStake` e com `account?: string`, `contractId?: number`; `LabTradeRecord.contractId?: number`.

O registro passa a usar o payout **cotado na abertura**. O retorno efetivo não ganha coluna: é `lucro ÷ stake`, e as duas já estão no log e no CSV.

- [x] **Passo 1: testes falhando.** Em `labEngineExec.test.ts`, os dois primeiros casos deste bloco (os outros três são da Tarefa 4):

```ts
describe('registro do REAL (R03, R10)', () => {
  const trade = (contractId: number, profit: number) => ({
    contractId, t: new Date(clock).toISOString(), mode: 'REAL' as const, sym: SYM, key: KEY, pattern: PAT, galeLevel: 0, baseStake: 1, stake: 1,
    payout: 0.2, entryDigit: 0, exitDigit: 7, result: profit > 0 ? 'WIN' as const : 'LOSS' as const, profit, meta: { kind: 'padrao', origins: [] } as never,
  });

  it('LOSS de gale grava a base do ciclo e o payout cotado, no log e no CSV', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    feed(e, [W, ...LLLL]);
    const r = e.recordRealResult({ win: false, profit: -2.1, stake: 2.1, entryDigit: L, exitDigit: 0 });
    expect(r).toMatchObject({ galeLevel: 1, baseStake: 1, stake: 2.1, payout: 0.2 });
    const [head, row] = e.exportTradesCSV().split('\n').map(x => x.split(','));
    const col = (n: string) => row[head.indexOf(n)];
    expect([col('stake_base'), col('stake'), col('payout'), col('lucro')]).toEqual(['1.00', '2.10', '0.2000', '-2.10']);
  });

  it('resultado tardio fora do ciclo também leva a base e a cotação', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    feed(e, [W, ...LLLL]);
    e.realAborted({ late: true });
    e.endCycle();
    expect(e.recordLateRealResult({ win: false, profit: -2.1, stake: 2.1, entryDigit: L, exitDigit: 0 })).toMatchObject({ baseStake: 1, stake: 2.1, payout: 0.2 });
  });
```

Fechar o `describe` com `});`.

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labEngineExec.test.ts`. Esperado: FAIL, `baseStake: 2.1` e `payout: null`.

- [x] **Passo 3: implementar.** `decision.ts`:

```diff
@@ -34,2 +35,5 @@ export interface RealEntryRequest {
   stake: number;
+  /** Stake base do ciclo e métricas do instante da entrada: congelados aqui para o log de qualquer desfecho. */
+  baseStake: number;
+  meta: LabTradeMeta;
 }
@@ -41,4 +45,2 @@ export interface ExternalResult {
   stake: number;
-  baseStake?: number;
-  payout: number | null;
   entryDigit: number | null;
@@ -46,2 +48,5 @@ export interface ExternalResult {
   exitDigit: number | null;
+  /** Conta e contrato da compra: chave que impede contar duas vezes. */
+  account?: string;
+  contractId?: number;
   now: string;
@@ -376,4 +383,4 @@ export class PaperOperator {
       t: res.now, mode: 'REAL', sym: sel.sym, key: sel.key, pattern: sel.pattern,
-      galeLevel: p.galeLevel, baseStake: res.baseStake ?? res.stake, stake: res.stake, payout: res.payout,
-      entryDigit: res.entryDigit, exitDigit: res.exitDigit, result: res.win ? 'WIN' : 'LOSS', profit: res.profit, meta: p.meta,
+      galeLevel: p.galeLevel, baseStake: p.baseStake, stake: res.stake, payout: p.payout,
+      entryDigit: res.entryDigit, exitDigit: res.exitDigit, result: res.win ? 'WIN' : 'LOSS', profit: res.profit, meta: p.meta, contractId: res.contractId,
     });
@@ -415,4 +422,4 @@ export class PaperOperator {
       t: res.now, mode: 'REAL', sym: a.sel.sym, key: a.sel.key, pattern: a.sel.pattern,
-      galeLevel: a.p.galeLevel, baseStake: res.baseStake ?? res.stake, stake: res.stake, payout: res.payout,
-      entryDigit: res.entryDigit, exitDigit: res.exitDigit, result: res.win ? 'WIN' : 'LOSS', profit: res.profit, meta: a.p.meta,
+      galeLevel: a.p.galeLevel, baseStake: a.p.baseStake, stake: res.stake, payout: a.p.payout,
+      entryDigit: res.entryDigit, exitDigit: res.exitDigit, result: res.win ? 'WIN' : 'LOSS', profit: res.profit, meta: a.p.meta, contractId: res.contractId,
     });
@@ -498,3 +505,3 @@ export class PaperOperator {
       const { kind, barrier } = toDerivContract(sel.key);
-      const ok = ctx.fireReal?.({ sym: sel.sym, key: sel.key, pattern: sel.pattern, galeLevel: this.galeLevel, kind, barrier, payout: ctx.payout, stake }) ?? false;
+      const ok = ctx.fireReal?.({ sym: sel.sym, key: sel.key, pattern: sel.pattern, galeLevel: this.galeLevel, kind, barrier, payout: ctx.payout, stake, baseStake: cp.stake, meta }) ?? false;
       if (!ok) {
```

`types.ts`:

```diff
@@ -206,2 +206,4 @@ export interface LabTradeRecord {
   meta: LabTradeMeta;
+  /** REAL: contrato da Deriv. */
+  contractId?: number;
 }
```

`realExecutor.ts`: no `res` de `onSettled`, apagar a linha `payout: win && stake > 0 ? …`.

- [x] **Passo 4: ajustar os testes que passavam `payout` no resultado.** Nas chamadas de `recordRealResult`, `recordLateRealResult` e no helper `done` de `labOperatorReal.test.ts`, apagar `payout: 0.2, `. Em `labRealExecutor.test.ts` e `labRealExecution.test.ts`, tirar `payout` dos resultados esperados e dar ao `REQ` os campos novos (`baseStake: 1` e um `meta` mínimo).

- [x] **Passo 5: ver passar.** Run: `npx vitest run src/__tests__/lab src/__tests__/bearBotUltra2Lab` e `npx tsc --noEmit`. Esperado: PASS.

- [x] **Passo 6: commit** `fix(laboratorio-wl): log do REAL com a base do ciclo e o payout cotado`.

---

### Tarefa 3: registro durável e diário das ordens (R03, R06, dívida 47)

**Arquivos:** criar `src/app/services/patternLab/realTradeStore.ts`, `src/app/services/patternLab/realJournal.ts`, `src/__tests__/labRealJournal.test.ts`; modificar `src/__tests__/architectureGuard.test.ts`.

**Interfaces:**
- Consome: `RealEntryRequest.baseStake`/`meta` (T2), `SettledContract` de `realExecutor.ts`.
- Produz: `RealTrade`, `PendingReal`, `RealTradeStore`, `openRealTradeStore(dbName?)`, `memoryRealTradeStore(fallback?)`, `LEGACY_ACCOUNT`.
- Produz: `class RealJournal { block(account): string | null; open(account, req): Promise<string>; bought(id, account, contractId); failed(id); settle(id, account, req, contractId, c, at?): Promise<boolean>; importLegacy(trades); sync(account, claim, apply): Promise<number> }`, `matchProfitRow(p, rows, known): Lookup`, `tradeOf(req, contractId, c, at): RealTrade`.

Por que um banco separado: subir a versão do `bb2_lab` faria a versão anterior do app cair em memória se fosse preciso voltar atrás, e o LIMPAR apaga aquele armazenamento inteiro.

- [x] **Passo 1: testes falhando.** `src/__tests__/labRealJournal.test.ts`:

```ts
// Registro durável e conferência das ordens REAL (exec-plan 2026-12-15, persistência): R03, R06, dívida 47.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { memoryRealTradeStore, openRealTradeStore, LEGACY_ACCOUNT, type PendingReal, type RealTradeStore } from '../app/services/patternLab/realTradeStore';
import { RealJournal, matchProfitRow, tradeOf, type Lookup } from '../app/services/patternLab/realJournal';
import type { RealEntryRequest } from '../app/services/patternLab/decision';
import type { SettledContract } from '../app/services/patternLab/realExecutor';
import type { LabTradeMeta } from '../app/services/patternLab/types';

const META: LabTradeMeta = { kind: 'padrao', origins: ['digitos'], status: 'aprovado', rank: 1, patternLen: 3, wilson: 0.9, margin: 0.02, marginKind: 'validada', expectationPer1: 0.01, windowSize: 300, validationEntries: 150, llr: 3, costPer1: -0.04, costRank: 1 };
const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: '587', galeLevel: 1, kind: 'over', barrier: 1, payout: 0.2, stake: 2.1, baseStake: 1, meta: META };
const T0 = Date.UTC(2026, 11, 15, 12);
const settled = (profit: number): SettledContract => ({ profit, buyPrice: 2.1, entryDigit: 7, exitDigit: 0, raw: { profit } });
const trade = (id: number, profit = -1) => tradeOf(REQ, id, settled(profit), T0);
let n = 0;

describe.each([
  ['IndexedDB', () => openRealTradeStore(`real_test_${++n}`)],
  ['memória', async () => memoryRealTradeStore()],
] as [string, () => Promise<RealTradeStore>][])('RealTradeStore — %s', (_name, make) => {
  it('o mesmo contrato conta uma vez por conta; contas não se misturam', async () => {
    const s = await make();
    expect(await s.settle('CR1', trade(10))).toBe(true);
    expect(await s.settle('CR1', trade(10, 5))).toBe(false);
    expect(await s.settle('CR2', trade(10))).toBe(true);
    expect((await s.list('CR1')).map(t => t.profit)).toEqual([-1]);
    expect(await s.list('CR3')).toEqual([]);
  });

  it('liquidar apaga a pendência, mesmo quando o contrato já estava gravado', async () => {
    const s = await make();
    const p: PendingReal = { id: 'a', account: 'CR1', contractId: 10, openedAt: T0, req: REQ };
    await s.putPending(p);
    expect(await s.listPending('CR1')).toEqual([p]);
    expect(await s.listPending('CR2')).toEqual([]);
    await s.settle('CR1', trade(10));
    await s.settle('CR1', trade(10), 'a');
    expect(await s.listPending('CR1')).toEqual([]);
  });
});

it('duas abas no mesmo banco gravando em ordem inversa: as duas liquidações ficam', async () => {
  const a = await openRealTradeStore('real_two_tabs'), b = await openRealTradeStore('real_two_tabs');
  await Promise.all([b.settle('CR1', trade(2)), a.settle('CR1', trade(1)), b.settle('CR1', trade(1))]);
  expect((await a.list('CR1')).map(t => t.contractId)).toEqual([1, 2]);
});

describe('RealJournal', () => {
  function setup(lookup: (p: PendingReal, known: Set<number>) => Promise<Lookup> = async () => ({ kind: 'none' })) {
    let now = T0;
    const store = memoryRealTradeStore();
    const persist = vi.fn(), changed = vi.fn();
    const mk = () => new RealJournal({ store: async () => store, lookup, persist, now: () => now, changed });
    return { store, persist, changed, j: mk(), reload: mk, tick: (ms: number) => { now += ms; } };
  }
  const noClaim = () => false;

  it('sem carga o REAL espera; carregado e sem pendência, libera', async () => {
    const t = setup();
    expect(t.j.block('CR1')).toMatch(/Carregando/);
    await t.store.settle(LEGACY_ACCOUNT, trade(-3));
    await t.store.settle('CR1', trade(5));
    expect((await t.j.load('CR1')).map(x => x.contractId)).toEqual([-3, 5]);
    const seen: number[] = [];
    await t.j.sync('CR1', noClaim, (r) => { seen.push(r.length); expect(t.j.block('CR1')).not.toBeNull(); });
    expect(seen).toEqual([2, 2]);
    expect(t.j.block('CR1')).toBeNull();
  });

  it('página fechada com contrato vivo: na volta o resultado é achado, contado e gravado uma vez', async () => {
    const t = setup(async (p) => ({ kind: 'settled', contractId: p.contractId!, c: settled(-2.1) }));
    const id = await t.j.open('CR1', REQ);
    await t.j.bought(id, 'CR1', 77);
    const back = t.reload();
    expect(await back.sync('CR1', noClaim, () => {})).toBe(0);
    expect(await back.sync('CR1', noClaim, () => {})).toBe(0);
    const rows = await back.load('CR1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ contractId: 77, profit: -2.1, baseStake: 1, stake: 2.1, payout: 0.2, galeLevel: 1 });
    expect(t.persist).toHaveBeenCalledTimes(1);
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it('evento terminal repetido não conta nem grava de novo', async () => {
    const t = setup();
    const id = await t.j.open('CR1', REQ);
    expect(await t.j.settle(id, 'CR1', REQ, 8, settled(-2.1))).toBe(true);
    expect(await t.j.settle(id, 'CR1', REQ, 8, settled(-2.1))).toBe(false);
    expect(t.persist).toHaveBeenCalledTimes(1);
  });

  it('compra sem resposta: segura o REAL por 2 min e some se a Deriv não a conhece', async () => {
    const t = setup();
    await t.j.open('CR1', REQ);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(1);
    expect(t.j.block('CR1')).toMatch(/Conferindo 1 ordem/);
    t.tick(2 * 60_000 + 1);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(0);
    expect(t.j.block('CR1')).toBeNull();
  });

  it('rede fora ou resposta ambígua: continua pendente, até 24 h', async () => {
    const t = setup(async () => { throw new Error('rede'); });
    await t.j.open('CR1', REQ);
    t.tick(60 * 60_000);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(1);
    t.tick(24 * 60 * 60_000);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(0);
  });

  it('a pendência de outra conta não é conferida nem bloqueia esta', async () => {
    const lookup = vi.fn(async (): Promise<Lookup> => ({ kind: 'open' }));
    const t = setup(lookup);
    await t.j.open('CR1', REQ);
    expect(await t.j.sync('CR2', noClaim, () => {})).toBe(0);
    expect(lookup).not.toHaveBeenCalled();
    expect(t.j.block('CR2')).toBeNull();
  });

  it('contrato que o executor ainda acompanha é entregue a ele', async () => {
    const t = setup(async () => ({ kind: 'settled', contractId: 9, c: settled(0.42) }));
    const id = await t.j.open('CR1', REQ);
    const claim = vi.fn(() => true);
    await t.j.sync('CR1', claim, () => {});
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({ id }), 9, settled(0.42));
    expect(await t.j.load('CR1')).toEqual([]); // quem grava é o executor
  });

  it('sem armazenamento durável não há ordem', async () => {
    const j = new RealJournal({ store: async () => memoryRealTradeStore(true), lookup: async () => ({ kind: 'none' }), persist: () => {}, now: () => T0, changed: () => {} });
    await expect(j.open('CR1', REQ)).rejects.toThrow(/armazenamento durável/);
  });
});

describe('matchProfitRow', () => {
  const p: PendingReal = { id: 'a', account: 'CR1', contractId: null, openedAt: T0, req: REQ };
  const row = (over = {}) => ({ contract_id: 50, contract_type: 'DIGITOVER', underlying_symbol: 'R_100', buy_price: 2.1, sell_price: 2.52, purchase_time: T0 / 1000 + 1, sell_time: T0 / 1000 + 3, ...over });

  it('acha a compra sem id por mercado, tipo, stake e horário, com o lucro líquido', () => {
    expect(matchProfitRow(p, [row(), row({ contract_id: 51, underlying_symbol: 'R_75' })], new Set())).toMatchObject({ kind: 'settled', contractId: 50, c: { profit: 0.42, buyPrice: 2.1 } });
  });
  it.each([
    ['outro stake', { buy_price: 1 }], ['outro tipo', { contract_type: 'DIGITUNDER' }], ['fora do horário', { purchase_time: T0 / 1000 + 600 }], ['ainda aberto', { sell_time: null }],
  ])('%s não é a nossa', (_n, over) => {
    expect(matchProfitRow(p, [row(over)], new Set())).toEqual({ kind: 'none' });
  });
  it('contrato já contado é ignorado; dois candidatos são ambíguos', () => {
    expect(matchProfitRow(p, [row()], new Set([50]))).toEqual({ kind: 'none' });
    expect(matchProfitRow(p, [row(), row({ contract_id: 51 })], new Set())).toEqual({ kind: 'ambiguous' });
  });
  it('com o id conhecido, vale só o id', () => {
    expect(matchProfitRow({ ...p, contractId: 60 }, [row(), row({ contract_id: 60, buy_price: 9, sell_price: 0 })], new Set())).toMatchObject({ kind: 'settled', contractId: 60, c: { profit: -9 } });
  });
});
```

No `architectureGuard.test.ts`:

```diff
@@ -29,3 +29,3 @@ const PURE = /^src\/app\/services\/([^/]+(Engine|Math|\.score|\.types)\.ts|(patt
 /** Adaptadores do laboratório: únicos da camada pura que falam com armazenamento do navegador. */
-const STORAGE_ADAPTERS = ['src/app/services/patternLab/persistence.ts', 'src/app/services/patternLab/tickStore.ts'];
+const STORAGE_ADAPTERS = ['src/app/services/patternLab/persistence.ts', 'src/app/services/patternLab/tickStore.ts', 'src/app/services/patternLab/realTradeStore.ts'];
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labRealJournal.test.ts`. Esperado: FAIL, módulos inexistentes.

- [x] **Passo 3: implementar.** `realTradeStore.ts`:

```ts
import type { RealEntryRequest } from './decision';
import type { LabTradeRecord } from './types';

/**
 * Registro durável do REAL do laboratório (exec-plan 2026-12-15, persistência, R03 e R06): uma linha por
 * conta × contrato, gravada uma vez só. Banco próprio (`bb2_lab_real`), separado do `bb2_lab`: o snapshot do
 * papel, o LIMPAR e o ZERAR PAPEL não alcançam estas linhas, e voltar a versão do app não esbarra em
 * versão de schema.
 */

/** Liquidação REAL sem os campos que o ledger em memória calcula. */
export type RealTrade = Omit<LabTradeRecord, 'id' | 'balance'> & { contractId: number };

/** Ordem enviada (ou prestes a ser) e ainda sem liquidação gravada. */
export interface PendingReal {
  id: string;
  account: string;
  /** null = a compra ainda não respondeu. */
  contractId: number | null;
  /** Relógio local, em ms. */
  openedAt: number;
  req: RealEntryRequest;
}

/** Conta das linhas anteriores a este banco, que não guardavam a conta. */
export const LEGACY_ACCOUNT = 'legado';

export interface RealTradeStore {
  /** true = IndexedDB indisponível: nada sobrevive à recarga, então o REAL não pode ligar. */
  fallback: boolean;
  /** Grava a liquidação e apaga a pendência na mesma transação. false = o contrato já estava gravado. */
  settle(account: string, trade: RealTrade, pendingId?: string): Promise<boolean>;
  list(account: string): Promise<RealTrade[]>;
  putPending(p: PendingReal): Promise<void>;
  removePending(id: string): Promise<void>;
  listPending(account: string): Promise<PendingReal[]>;
  close(): void;
}

export function memoryRealTradeStore(fallback = false): RealTradeStore {
  const trades = new Map<string, { account: string; trade: RealTrade }>();
  const pending = new Map<string, PendingReal>();
  return {
    fallback,
    async settle(account, trade, pendingId) {
      const k = `${account}|${trade.contractId}`;
      const first = !trades.has(k);
      if (first) trades.set(k, structuredClone({ account, trade }));
      if (pendingId) pending.delete(pendingId);
      return first;
    },
    async list(account) { return [...trades.values()].filter(r => r.account === account).map(r => structuredClone(r.trade)); },
    async putPending(p) { pending.set(p.id, structuredClone(p)); },
    async removePending(id) { pending.delete(id); },
    async listPending(account) { return [...pending.values()].filter(p => p.account === account).map(p => structuredClone(p)); },
    close() { /* nada a liberar */ },
  };
}

const TRADES = 'trades';
const PENDING = 'pending';

const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

function idbStore(db: IDBDatabase): RealTradeStore {
  return {
    fallback: false,
    async settle(account, trade, pendingId) {
      const tx = db.transaction([TRADES, PENDING], 'readwrite');
      let first = true;
      const r = tx.objectStore(TRADES).add({ account, contractId: trade.contractId, trade });
      // chave repetida: o contrato já foi contado; o resto da transação segue
      r.onerror = (e) => { if (r.error?.name === 'ConstraintError') { first = false; e.preventDefault(); e.stopPropagation(); } };
      if (pendingId) tx.objectStore(PENDING).delete(pendingId);
      await done(tx);
      return first;
    },
    // shortcut: lê todas as linhas da conta a cada carga; criar resumo mensal se passar de ~50 mil contratos
    async list(account) {
      const rows = await req(db.transaction(TRADES).objectStore(TRADES).getAll(IDBKeyRange.bound([account, -Infinity], [account, Infinity]))) as { trade: RealTrade }[];
      return rows.map(r => r.trade);
    },
    async putPending(p) { const tx = db.transaction(PENDING, 'readwrite'); tx.objectStore(PENDING).put(p); await done(tx); },
    async removePending(id) { const tx = db.transaction(PENDING, 'readwrite'); tx.objectStore(PENDING).delete(id); await done(tx); },
    async listPending(account) {
      const all = await req(db.transaction(PENDING).objectStore(PENDING).getAll()) as PendingReal[];
      return all.filter(p => p.account === account);
    },
    close() { db.close(); },
  };
}

export async function openRealTradeStore(dbName = 'bb2_lab_real'): Promise<RealTradeStore> {
  try {
    const idb: IDBFactory | undefined = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!idb) return memoryRealTradeStore(true);
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = idb.open(dbName, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore(TRADES, { keyPath: ['account', 'contractId'] });
        r.result.createObjectStore(PENDING, { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('IndexedDB bloqueado'));
    });
    db.onversionchange = () => db.close();
    return idbStore(db);
  } catch {
    return memoryRealTradeStore(true);
  }
}
```

`realJournal.ts`:

```ts
import { DERIV_CONTRACT_TYPE } from './contracts';
import type { RealEntryRequest } from './decision';
import type { SettledContract } from './realExecutor';
import { LEGACY_ACCOUNT, type PendingReal, type RealTrade, type RealTradeStore } from './realTradeStore';

/**
 * Diário das ordens REAL (exec-plan 2026-12-15, persistência, R03, R06 e dívida 47). A ordem é gravada
 * antes da compra e só sai do diário quando a liquidação está gravada ou quando a Deriv confirma que a
 * compra não existiu. Vive fora da página: sair, recarregar ou perder a conexão não perde contrato.
 */

/** Linha do `profit_table` (com `description: 1`) que nos interessa. */
export interface ProfitRow {
  contract_id?: number | null; contract_type?: string; underlying_symbol?: string;
  buy_price?: number | string; sell_price?: number | string; purchase_time?: number; sell_time?: number | null;
}

export type Lookup =
  | { kind: 'settled'; contractId: number; c: SettledContract }
  | { kind: 'open' | 'none' | 'ambiguous' };

/** Folga entre o relógio local e o da Deriv ao procurar uma compra sem resposta, em segundos. */
const BEFORE_S = 60, AFTER_S = 180;

/** Acha no `profit_table` o contrato de uma ordem sem id. Mais de um candidato nunca é escolhido no palpite. */
export function matchProfitRow(p: PendingReal, rows: ProfitRow[], known: Set<number>): Lookup {
  const opened = p.openedAt / 1000;
  const hits = rows.filter(r => {
    const id = Number(r.contract_id);
    if (!id || !r.sell_time) return false;
    if (p.contractId !== null) return id === p.contractId;
    return !known.has(id) && r.contract_type === DERIV_CONTRACT_TYPE[p.req.kind] && r.underlying_symbol === p.req.sym
      && Math.abs(Number(r.buy_price) - p.req.stake) < 0.005
      && Number(r.purchase_time) >= opened - BEFORE_S && Number(r.purchase_time) <= opened + AFTER_S;
  });
  if (hits.length !== 1) return { kind: hits.length ? 'ambiguous' : 'none' };
  const buy = Number(hits[0].buy_price);
  return {
    kind: 'settled', contractId: Number(hits[0].contract_id),
    c: { profit: +(Number(hits[0].sell_price) - buy).toFixed(2), buyPrice: buy, entryDigit: null, exitDigit: null, raw: null },
  };
}

export interface JournalDeps {
  store(): Promise<RealTradeStore>;
  /** Pergunta à Deriv (conta da ordem conectada) o que houve com ela. */
  lookup(p: PendingReal, known: Set<number>): Promise<Lookup>;
  /** Grava em `Operation` com a conta da COMPRA; o servidor recusa contrato repetido. */
  persist(raw: unknown, account: string): void;
  now(): number;
  /** Avisa as outras instâncias (abas) de que há linha nova. */
  changed(): void;
}

/** O executor assume a ordem que ele ainda acompanha (true = assumiu e ele mesmo liquida). */
export type Claim = (p: PendingReal, contractId: number, c: SettledContract) => boolean;

/** Compra sem rastro na Deriv depois deste prazo não existiu. */
const NEVER_BOUGHT_MS = 2 * 60_000;
/** Pendência que a Deriv não esclarece sai do caminho depois de um dia (já não afeta o stop de hoje). */
const GIVE_UP_MS = 24 * 60 * 60_000;

let seq = 0;

export class RealJournal {
  /** Conta → ordens sem conferência; ausente = ainda não sincronizada. */
  private unresolved = new Map<string, number>();
  private store: Promise<RealTradeStore> | null = null;

  constructor(private deps: JournalDeps) {}

  private db(): Promise<RealTradeStore> { return (this.store ??= this.deps.store()); }

  /** Motivo para ainda não comprar nesta conta; null = resultado carregado e nenhum contrato sem conferência. */
  block(account: string): string | null {
    const n = this.unresolved.get(account);
    if (n === undefined) return 'Carregando o resultado REAL desta conta.';
    return n ? `Conferindo ${n} ordem(ns) anterior(es) na Deriv antes de operar.` : null;
  }

  /** Rejeita se não deu para gravar: sem diário não há compra. */
  async open(account: string, req: RealEntryRequest): Promise<string> {
    const db = await this.db();
    if (db.fallback) throw new Error('Sem armazenamento durável neste navegador: REAL indisponível.');
    const id = `${this.deps.now()}-${++seq}-${Math.random().toString(36).slice(2)}`;
    await db.putPending({ id, account, contractId: null, openedAt: this.deps.now(), req });
    return id;
  }

  async bought(id: string, account: string, contractId: number): Promise<void> {
    const db = await this.db();
    const p = (await db.listPending(account)).find(x => x.id === id);
    if (p) await db.putPending({ ...p, contractId });
  }

  /** A Deriv recusou a compra. */
  async failed(id: string): Promise<void> { await (await this.db()).removePending(id); }

  /** Liquidação: true só na primeira vez que o contrato é contado. */
  async settle(id: string, account: string, req: RealEntryRequest, contractId: number, c: SettledContract, at = this.deps.now()): Promise<boolean> {
    const first = await (await this.db()).settle(account, tradeOf(req, contractId, c, at), id);
    if (first) { if (c.raw) this.deps.persist(c.raw, account); this.deps.changed(); }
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
    apply(await this.load(account));
    const left = await this.reconcile(account, claim);
    apply(await this.load(account));
    this.unresolved.set(account, left);
    return left;
  }

  /** Liquidações da conta mais as antigas, que não tinham conta. */
  async load(account: string): Promise<RealTrade[]> {
    const db = await this.db();
    return [...await db.list(LEGACY_ACCOUNT), ...await db.list(account)];
  }

  /**
   * Confere as ordens sem liquidação da conta conectada e devolve quantas seguem em aberto. Falha de rede conta como não resolvida: o REAL espera.
   */
  private async reconcile(account: string, claim: Claim): Promise<number> {
    const db = await this.db();
    const known = new Set((await db.list(account)).map(t => t.contractId));
    let left = 0;
    for (const p of await db.listPending(account)) {
      const age = this.deps.now() - p.openedAt;
      const r = await this.deps.lookup(p, known).catch((): Lookup => ({ kind: 'open' }));
      if (r.kind === 'settled') {
        known.add(r.contractId);
        if (!claim(p, r.contractId, r.c)) await this.settle(p.id, account, p.req, r.contractId, r.c, p.openedAt);
      } else if ((r.kind === 'none' && p.contractId === null && age > NEVER_BOUGHT_MS) || age > GIVE_UP_MS) {
        await db.removePending(p.id);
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
```

- [x] **Passo 4: ver passar.** Run: `npx vitest run src/__tests__/labRealJournal src/__tests__/architectureGuard`. Esperado: PASS.

- [x] **Passo 5: commit** `feat(laboratorio-wl): registro durável das ordens REAL por conta e contrato`.

---

### Tarefa 4: o engine projeta o REAL a partir do registro (R03)

**Arquivos:** modificar `src/app/services/patternLab/PatternLabEngine.ts`, `decision.ts`; teste `src/__tests__/labEngineExec.test.ts`.

**Interfaces:**
- Consome: `RealTrade` (T3).
- Produz: `PatternLabEngine.loadRealTrades(account: string, trades: RealTrade[]): void`, `legacyRealTrades(): RealTrade[]`; `PaperOperator.loadReal(trades)`. Saem `snapshotReal` e `restoreReal`.

- [x] **Passo 1: testes falhando.** Completar o bloco da Tarefa 2 com:

```ts
  it('carregar une com o que já está em memória e não conta o mesmo contrato duas vezes', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0, account: 'CR1', contractId: 2 });
    e.loadRealTrades('CR1', [trade(1, -3)]);
    expect(e.realLimits().pnlToday).toBe(-4);
    e.loadRealTrades('CR1', [trade(1, -3), trade(2, -1)]);
    expect(e.realLimits().pnlToday).toBe(-4);
    e.loadRealTrades('CR2', [trade(9, 0.2)]);
    expect(e.realLimits().pnlToday).toBe(0.2);
  });

  it('liquidação da conta anterior não entra no resultado da conta nova', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.loadRealTrades('CR2', []);
    expect(e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0, account: 'CR1', contractId: 3 })).not.toBeNull();
    expect(e.realLimits().pnlToday).toBe(0);
  });

  it('o snapshot do papel não leva mais o REAL; o bloco antigo é copiado adiante e lido para a migração', () => {
    const e = make();
    const old = { start: 0, balance: 0, nextId: 2, records: [{ ...trade(0, -1), contractId: undefined, id: 1, balance: null }] };
    e.restorePaper({ ...e.snapshotPaper(), real: old });
    expect(e.legacyRealTrades()).toEqual([expect.objectContaining({ contractId: -1, profit: -1 })]);
    expect(e.getView().paper.real.today.entries).toBe(0);
    expect(e.snapshotPaper().real).toEqual(old);
    e.resetPaper();
    expect(e.snapshotPaper().real).toEqual(old);
  });
});
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labEngineExec.test.ts`. Esperado: FAIL, `loadRealTrades is not a function`.

- [x] **Passo 3: implementar.** `PatternLabEngine.ts`:

```diff
@@ -17,2 +17,3 @@ import { buildSymRanking } from './ranking';
 import { breakEven, naturalRate, normalizePattern, scanPatterns, scorePattern, toTape } from './patternMath';
+import type { RealTrade } from './realTradeStore';
 import type { TickStore } from './tickStore';
@@ -143,2 +144,7 @@ export class PatternLabEngine {
   private revoked: string | null = null;
+  /** Liquidações REAL da conta carregada, por contrato: a base do resultado do dia e dos stops. */
+  private realTrades = new Map<number, RealTrade>();
+  private realLoadedFor: string | null = null;
+  /** Bloco `real` de snapshots antigos: só é copiado adiante; as linhas migram para o registro durável. */
+  private legacyReal: unknown = undefined;
   private pause = new VolatilityPause();
@@ -405,3 +411,3 @@ export class PatternLabEngine {
   /** Papel operacional e controle no mesmo snapshot, para o comparativo valer entre sessões. */
-  snapshotPaper() { return { ...this.ledger.snapshot(), control: this.control.snapshot(), real: this.operator.snapshotReal(), operator: this.operator.snapshotState() }; }
+  snapshotPaper() { return { ...this.ledger.snapshot(), control: this.control.snapshot(), real: this.legacyReal, operator: this.operator.snapshotState() }; }
 
@@ -411,3 +417,3 @@ export class PatternLabEngine {
       this.control.restore((snap as { control?: unknown }).control);
-      this.operator.restoreReal((snap as { real?: unknown }).real);
+      this.legacyReal = (snap as { real?: unknown }).real;
       this.operator.restoreState((snap as { operator?: unknown }).operator);
@@ -423,2 +429,29 @@ export class PatternLabEngine {
 
+  /** Entradas REAL do snapshot antigo, com contrato negativo (não havia `contract_id`). */
+  legacyRealTrades(): RealTrade[] {
+    const old = new PaperLedger(0, true);
+    old.restore(this.legacyReal);
+    return old.records.map(({ id, balance: _b, ...r }) => ({ ...r, contractId: -id }));
+  }
+
+  /**
+   * Resultado REAL gravado da conta. Une com o que já está em memória: uma liquidação que chegou enquanto a
+   * leitura corria não se perde. Trocar de conta descarta o da anterior.
+   */
+  loadRealTrades(account: string, trades: RealTrade[]): void {
+    if (account !== this.realLoadedFor) this.realTrades.clear();
+    this.realLoadedFor = account;
+    for (const t of trades) this.realTrades.set(t.contractId, t);
+    this.operator.loadReal([...this.realTrades.values()]);
+    this.touchPaper();
+  }
+
+  /** Guarda a liquidação da conta carregada; a de outra conta sai do resumo em memória (fica no registro dela). */
+  private keepReal(rec: LabTradeRecord, res: Omit<ExternalResult, 'now'>): void {
+    if (res.contractId === undefined || res.account === undefined) return;
+    this.realLoadedFor ??= res.account; // liquidação antes da primeira carga: a carga une, não apaga
+    if (res.account === this.realLoadedFor) this.realTrades.set(res.contractId, { ...rec, contractId: res.contractId });
+    else this.operator.loadReal([...this.realTrades.values()]);
+  }
+
   /** Recarrega o saldo e o log de papel gravados. Nunca lança. */
@@ -1081,2 +1114,3 @@ export class PatternLabEngine {
     if (!rec) return null;
+    this.keepReal(rec, res);
     this.pause.onResult(rec.sym, { loss: rec.result === 'LOSS', bust: this.operator.lastBust }, nowMs, this.pauseCfg());
@@ -1098,3 +1132,3 @@ export class PatternLabEngine {
     const rec = this.operator.logLate({ ...res, now }, this.operatorCtx(sel?.sym ?? '', sel?.key ?? null, 0, now));
-    if (rec) this.touchPaper();
+    if (rec) { this.keepReal(rec, res); this.touchPaper(); }
     return rec;
```

`decision.ts`:

```diff
@@ -4,2 +4,3 @@ import { normalizePattern, validatePattern } from './patternMath';
 import { formsNow, isDigitPattern } from './patternKind';
+import type { RealTrade } from './realTradeStore';
 import type { LabMode, LabTradeMeta, LabTradeRecord } from './types';
@@ -152,3 +157,7 @@ export class PaperOperator {
 
-  resetReal(): void { this.realLedger.reset(0); }
+  /** Troca o resultado REAL em memória pelo da conta (linhas do registro durável, em qualquer ordem). */
+  loadReal(trades: RealTrade[]): void {
+    this.realLedger.reset(0);
+    for (const t of [...trades].sort((a, b) => Date.parse(a.t) - Date.parse(b.t))) this.realLedger.add(t);
+  }
   /** Resumos do REAL (separados do papel). */
@@ -159,4 +168,2 @@ export class PaperOperator {
   realByContract(nowMs: number) { return this.realLedger.summaryByContract(nowMs); }
-  snapshotReal() { return this.realLedger.snapshot(); }
-  restoreReal(snap: unknown): void { this.realLedger.restore(snap); }
```

- [x] **Passo 4: ver passar.** Run: `npx vitest run src/__tests__/lab`. Esperado: PASS.

- [x] **Passo 5: commit** `fix(laboratorio-wl): resultado REAL fora do snapshot do papel`.

---

### Tarefa 5: comprar, liquidar e conferir pelo diário (R03, R06, dívida 47)

**Arquivos:** modificar `src/app/services/patternLab/realExecutor.ts`, `src/app/hooks/useLabRealExecution.ts`, `src/app/hooks/useBearPatternLab.ts`, `LaboratorioWL.tsx`, `PatternLabPanel.tsx`; testes `labRealExecutor`, `labRealExecution`, `labRealAuthorization`, `labStandalone`.

**Interfaces:**
- Consome: `RealJournal` (T3), `loadRealTrades`/`legacyRealTrades` (T4).
- Produz, em `ExecutorDeps`: `journal` (saem `persist` e `account`); `LabRealExecutor.claim(p, contractId, c): boolean`. `useLabRealExecution` ganha `ready: boolean`; exporta `resetSharedStore()` para os testes.

- [x] **Passo 1: testes falhando.** `labRealExecutor.test.ts`:

```diff
@@ -6,5 +6,5 @@ import type { RealEntryRequest } from '../app/services/patternLab/decision';
 
-const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0, kind: 'over', barrier: 1, payout: 0.2, stake: 1 };
-const ACC_A = { name: 'A', activeToken: 'a', tokens: [{ token: 'a', is_virtual: false }] };
-const ACC_B = { name: 'B', activeToken: 'b', tokens: [{ token: 'b', is_virtual: false }] };
+const META = { kind: 'padrao', origins: ['manual'] } as unknown as RealEntryRequest['meta'];
+const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0, kind: 'over', barrier: 1, payout: 0.2, stake: 1, baseStake: 1, meta: META };
+const ACC_A = 'CR1', ACC_B = 'CR2';
 
@@ -14,2 +14,4 @@ function settled(profit: number, over: Partial<SettledContract> = {}): SettledCo
 
+const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
+
 function setup(over: Partial<ExecutorDeps> = {}) {
@@ -24,4 +26,7 @@ function setup(over: Partial<ExecutorDeps> = {}) {
   const sink = { recordRealResult: vi.fn(), realAborted: vi.fn(), recordLateRealResult: vi.fn() };
-  const persist = vi.fn();
-  let account: typeof ACC_A | null = ACC_A;
+  const journal = {
+    open: vi.fn(async () => 'p1'), bought: vi.fn(async () => {}), failed: vi.fn(async () => {}),
+    settle: vi.fn(async () => true), block: vi.fn((): string | null => null),
+  };
+  let account: string | null = ACC_A;
   let lease = true;
@@ -30,5 +35,4 @@ function setup(over: Partial<ExecutorDeps> = {}) {
   const ex = new LabRealExecutor({
-    port, sink, persist,
-    account: () => account,
-    accountId: () => account?.name ?? null,
+    port, sink, journal,
+    accountId: () => account,
     leaseHeld: () => lease,
@@ -39,7 +43,7 @@ function setup(over: Partial<ExecutorDeps> = {}) {
   return {
-    ex, port, sink, persist, watchers, unwatched, setLease: (v: boolean) => { lease = v; },
-    buyOk: async (id: number) => { buyResolve({ contractId: id }); await Promise.resolve(); await Promise.resolve(); },
-    buyErr: async (msg: string) => { buyResolve({ error: msg }); await Promise.resolve(); await Promise.resolve(); },
-    buyThrow: async () => { buyReject(new Error('rede')); await Promise.resolve(); await Promise.resolve(); },
-    setAccount: (a: typeof ACC_A | null) => { account = a; },
+    ex, port, sink, journal, watchers, unwatched, placed: flush, setLease: (v: boolean) => { lease = v; },
+    buyOk: async (id: number) => { await flush(); buyResolve({ contractId: id }); await flush(); },
+    buyErr: async (msg: string) => { await flush(); buyResolve({ error: msg }); await flush(); },
+    buyThrow: async () => { await flush(); buyReject(new Error('rede')); await flush(); },
+    setAccount: (a: string | null) => { account = a; },
     setLock: (r: string | null) => { lockReason = r; },
@@ -75,13 +79,2 @@ describe('LabRealExecutor — disponibilidade e porta', () => {
 
-describe('LabRealExecutor — posse exclusiva (R08)', () => {
-  it('sem a posse nada é enviado, mesmo que ela caia depois da porta', () => {
-    const t = setup();
-    expect(t.ex.gate()).toBeNull();
-    t.setLease(false);
-    expect(t.ex.gate()).toBe('Aguardando a trava exclusiva do REAL.');
-    expect(t.ex.fire(REQ)).toBe(false);
-    expect(t.port.buy).not.toHaveBeenCalled();
-  });
-});
-
 describe('LabRealExecutor — compra e liquidação', () => {
@@ -90,2 +83,3 @@ describe('LabRealExecutor — compra e liquidação', () => {
     expect(t.ex.fire({ ...REQ, galeLevel: 1, stake: 2.1, kind: 'under', barrier: 7 })).toBe(true);
+    await t.placed();
     expect(t.port.buy).toHaveBeenCalledWith({ sym: 'R_100', contractType: 'DIGITUNDER', barrier: 7, stake: 2.1 });
@@ -96,3 +90,3 @@ describe('LabRealExecutor — compra e liquidação', () => {
     t.watchers.get(42)!(settled(0.42, { buyPrice: 2.1, entryDigit: 3, exitDigit: 2 }));
-    expect(t.sink.recordRealResult).toHaveBeenCalledWith({ win: true, profit: 0.42, stake: 2.1, payout: 0.2, entryDigit: 3, exitDigit: 2 });
+    expect(t.sink.recordRealResult).toHaveBeenCalledWith({ win: true, profit: 0.42, stake: 2.1, account: 'CR1', contractId: 42, entryDigit: 3, exitDigit: 2 });
     expect(t.unwatched).toEqual([42]);
@@ -101,3 +95,3 @@ describe('LabRealExecutor — compra e liquidação', () => {
 
-  it('loss: payout null e stake do contrato', async () => {
+  it('loss: stake do contrato', async () => {
     const t = setup();
@@ -106,3 +100,3 @@ describe('LabRealExecutor — compra e liquidação', () => {
     t.watchers.get(7)!(settled(-1));
-    expect(t.sink.recordRealResult).toHaveBeenCalledWith(expect.objectContaining({ win: false, profit: -1, stake: 1, payout: null }));
+    expect(t.sink.recordRealResult).toHaveBeenCalledWith(expect.objectContaining({ win: false, profit: -1, stake: 1, contractId: 7 }));
   });
@@ -137,3 +131,3 @@ describe('LabRealExecutor — compra e liquidação', () => {
     t.watchers.get(5)!(settled(0.2));
-    expect(t.persist).toHaveBeenCalledWith({ profit: 0.2 }, ACC_A);
+    expect(t.journal.settle).toHaveBeenCalledWith('p1', ACC_A, REQ, 5, expect.objectContaining({ profit: 0.2 }));
   });
@@ -172,3 +166,3 @@ describe('LabRealExecutor — timeout e resultado tardio', () => {
     expect(t.sink.recordRealResult).not.toHaveBeenCalled();
-    expect(t.persist).toHaveBeenCalledTimes(1);
+    expect(t.journal.settle).toHaveBeenCalledTimes(1);
     expect(t.ex.gate()).toBeNull();
@@ -189,2 +183,3 @@ describe('LabRealExecutor — timeout e resultado tardio', () => {
     t.ex.fire(REQ);
+    await t.placed();
     vi.advanceTimersByTime(REAL_TIMEOUT_MS);
@@ -200,2 +195,3 @@ describe('LabRealExecutor — timeout e resultado tardio', () => {
     t.ex.fire(REQ);
+    await t.placed();
     vi.advanceTimersByTime(REAL_TIMEOUT_MS);
@@ -207,2 +203,59 @@ describe('LabRealExecutor — timeout e resultado tardio', () => {
 
+describe('LabRealExecutor — diário e posse exclusiva', () => {
+  it('a ordem é registrada antes da compra; sem registro não há compra', async () => {
+    const t = setup();
+    t.journal.open.mockRejectedValueOnce(new Error('Sem armazenamento durável neste navegador: REAL indisponível.'));
+    t.ex.fire(REQ);
+    await t.placed();
+    expect(t.port.buy).not.toHaveBeenCalled();
+    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: false, reason: expect.stringMatching(/armazenamento durável/) });
+    t.ex.fire(REQ);
+    expect(t.port.buy).not.toHaveBeenCalled();
+    await t.placed();
+    expect(t.port.buy).toHaveBeenCalledTimes(1);
+  });
+
+  it('página fechada durante o registro: a compra não sai e a ordem é retirada do diário', async () => {
+    const t = setup();
+    t.ex.fire(REQ);
+    t.ex.dispose();
+    await t.placed();
+    expect(t.port.buy).not.toHaveBeenCalled();
+    expect(t.journal.failed).toHaveBeenCalledWith('p1');
+  });
+
+  it.each([['conta', (t: ReturnType<typeof setup>) => t.setAccount(ACC_B)], ['posse', (t: ReturnType<typeof setup>) => t.setLease(false)]])('%s que muda durante o registro: a compra não sai', async (_n, change) => {
+    const t = setup();
+    t.ex.fire(REQ);
+    change(t);
+    await t.placed();
+    expect(t.port.buy).not.toHaveBeenCalled();
+    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: false, reason: 'Ordem cancelada antes do envio.' });
+  });
+
+  it('sem a posse exclusiva nada é enviado, mesmo que ela caia depois da porta', () => {
+    const t = setup();
+    t.setLease(false);
+    expect(t.ex.gate()).toBe('Aguardando a trava exclusiva do REAL.');
+    expect(t.ex.fire(REQ)).toBe(false);
+  });
+
+  it('contrato anterior sem conferência segura a porta', () => {
+    const t = setup();
+    t.journal.block.mockReturnValue('Conferindo 1 ordem(ns) anterior(es) na Deriv antes de operar.');
+    expect(t.ex.gate()).toMatch(/Conferindo 1/);
+  });
+
+  it('resultado achado pela conferência liquida a entrada uma vez só', async () => {
+    const t = setup();
+    t.ex.fire(REQ);
+    await t.buyOk(70);
+    const p = { id: 'p1', account: ACC_A, contractId: 70, openedAt: 0, req: REQ };
+    expect(t.ex.claim(p, 70, settled(-1))).toBe(true);
+    expect(t.ex.claim(p, 70, settled(-1))).toBe(false);
+    expect(t.sink.recordRealResult).toHaveBeenCalledTimes(1);
+    expect(t.ex.claim({ ...p, id: 'outra' }, 71, settled(-1))).toBe(false);
+  });
+});
+
 describe('LabRealExecutor — encerramento', () => {
@@ -216,3 +269,3 @@ describe('LabRealExecutor — encerramento', () => {
     t.watchers.get(21)!(settled(0.2));
-    expect(t.persist).toHaveBeenCalledWith({ profit: 0.2 }, ACC_A);
+    expect(t.journal.settle).toHaveBeenCalledWith('p1', ACC_A, REQ, 21, expect.objectContaining({ profit: 0.2 }));
     expect(t.unwatched).toEqual([21]);
@@ -226,2 +279,3 @@ describe('LabRealExecutor — encerramento', () => {
     t.ex.fire(REQ);
+    await t.placed();
     t.ex.dispose();
@@ -229,3 +283,3 @@ describe('LabRealExecutor — encerramento', () => {
     t.watchers.get(22)!(settled(-1));
-    expect(t.persist).toHaveBeenCalledWith({ profit: -1 }, ACC_A);
+    expect(t.journal.settle).toHaveBeenCalledWith('p1', ACC_A, REQ, 22, expect.objectContaining({ profit: -1 }));
     expect(t.sink.realAborted).not.toHaveBeenCalled();
@@ -242,3 +296,3 @@ describe('LabRealExecutor — encerramento', () => {
     t.watchers.get(24)!(settled(0.2));
-    expect(t.persist).toHaveBeenCalledTimes(1);
+    expect(t.journal.settle).toHaveBeenCalledTimes(1);
     expect(t.sink.recordLateRealResult).not.toHaveBeenCalled();
@@ -255,3 +309,3 @@ describe('LabRealExecutor — encerramento', () => {
     expect(t.sink.realAborted).not.toHaveBeenCalled();
-    expect(t.persist).not.toHaveBeenCalled();
+    expect(t.journal.settle).not.toHaveBeenCalled();
   });
```

Trocar o conteúdo de `labRealExecution.test.ts` por:

```ts
// @vitest-environment jsdom
// Ponte do executor REAL próprio com a Deriv (exec-plans 2026-12-10, módulo próprio, e 2026-12-15).
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup, waitFor } from '@testing-library/react';

type Handler = (data?: any) => void;
const ACC = { name: 'Conta', activeToken: 'a', tokens: [{ token: 'a', acct: 'CR1', is_virtual: false }, { token: 'b', acct: 'CR2', is_virtual: false }] };
const fake = {
  tradingAccount: 'CR1' as string | null,
  getTradingAccountId: () => fake.tradingAccount,
  handlers: new Map<string, { ev: string; fn: Handler }>(),
  seq: 0,
  send: vi.fn(async (_p: any): Promise<any> => ({})),
  subscribe: vi.fn(async (_p: any) => ({ subscription: { id: 's' } })),
  getStorageDerivAccount: () => [ACC],
  observerInstance: {
    on(ev: string, fn: Handler) { const id = `h${++fake.seq}`; fake.handlers.set(id, { ev, fn }); return id; },
    removeById(id: string) { fake.handlers.delete(id); },
  },
  emit(ev: string, data?: any) { for (const h of [...fake.handlers.values()]) if (h.ev === ev) h.fn(data); },
};
vi.mock('../app/services/DerivService', () => ({ DerivService: { getInstance: () => fake } }));
const persist = vi.fn();
vi.mock('../app/services/botOperationPersistence', () => ({ persistBotOperation: (...a: unknown[]) => persist(...a) }));

import { useLabRealExecution, resetSharedStore } from '../app/hooks/useLabRealExecution';
import { TRADING_LOCK_KEY } from '../app/services/tradingLock';
import { openRealTradeStore } from '../app/services/patternLab/realTradeStore';
import { REAL_ACCOUNT_CHANGED, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import type { RealEntryRequest } from '../app/services/patternLab/decision';
import { fakeLocks } from './helpers/fakeLocks';

const META = { kind: 'padrao', origins: ['digitos'] } as unknown as RealEntryRequest['meta'];
const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0, kind: 'over', barrier: 1, payout: 0.2, stake: 1.5, baseStake: 1.5, meta: META };
/** POC no formato da API Options: números em texto, sem `*_display_value`. */
const poc = (id: number, over: Record<string, unknown> = {}) => ({
  proposal_open_contract: { contract_id: id, is_sold: 1, status: 'won', profit: '0.30', buy_price: '1.50', underlying_symbol: 'R_100', entry_spot: '1234.56', exit_spot: '1234.70', ...over },
});

let locks: ReturnType<typeof fakeLocks>;
beforeEach(() => {
  (globalThis as any).indexedDB = new IDBFactory();
  resetSharedStore();
  locks = fakeLocks();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks.mgr });
  fake.tradingAccount = 'CR1';
  fake.handlers.clear();
  fake.send.mockReset();
  fake.send.mockImplementation(async (p: any) => (p.buy ? { buy: { contract_id: 555 } } : p.profit_table ? { profit_table: { transactions: [] } } : {}));
  fake.subscribe.mockClear();
  persist.mockClear();
  localStorage.clear();
});
afterEach(cleanup);

type Props = Parameters<typeof useLabRealExecution>[0];
function mount(over: Partial<Props> = {}) {
  const a = {
    setRealBridge: vi.fn(), recordRealResult: vi.fn(), realAborted: vi.fn(), recordLateRealResult: vi.fn(), revokeReal: vi.fn(),
    realLimits: vi.fn(() => ({ stopWin: 20, stopLoss: 20, pnlToday: 0 })), legacyRealTrades: vi.fn(() => []), loadRealTrades: vi.fn(),
  };
  const props: Props = { enabled: true, ready: true, accountInfo: ACC, actions: a as unknown as Props['actions'], mode: 'REAL', ...over };
  const r = renderHook((p: Props) => useLabRealExecution(p), { initialProps: props });
  const bridge = (): RealBridge => a.setRealBridge.mock.calls.filter(c => c[0])[0][0];
  return { ...r, a, props, bridge, open: () => waitFor(() => expect(bridge().gate()).toBeNull()) };
}
const buys = () => fake.send.mock.calls.filter(c => c[0].buy);

describe('useLabRealExecution', () => {
  it('registra o executor como ponte e solta ao desmontar', () => {
    const { a, unmount } = mount();
    expect(a.setRealBridge).toHaveBeenCalledWith(expect.objectContaining({ fire: expect.any(Function) }));
    unmount();
    expect(a.setRealBridge).toHaveBeenLastCalledWith(null);
    expect(fake.handlers.size).toBe(0);
  });

  it('desligado não registra nada', () => {
    const { a } = mount({ enabled: false });
    expect(a.setRealBridge).not.toHaveBeenCalled();
  });

  it('compra no formato da API Options, liquida pelo POC do contrato e lê os dígitos de saída', async () => {
    const { a, bridge, open } = mount();
    await open();
    expect(bridge().fire(REQ)).toBe(true);
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalledWith({ proposal_open_contract: 1, contract_id: 555 }));
    expect(buys()).toEqual([[{
      buy: 1, price: 1.5,
      parameters: { amount: 1.5, basis: 'stake', contract_type: 'DIGITOVER', currency: 'USD', duration: 1, duration_unit: 't', underlying_symbol: 'R_100', barrier: '1' },
    }]]);
    act(() => fake.emit('deriv.proposal_open_contract', poc(999)));       // contrato de outro módulo
    act(() => fake.emit('deriv.proposal_open_contract', poc(555, { is_sold: 0, status: 'open' }))); // ainda aberto
    expect(a.recordRealResult).not.toHaveBeenCalled();
    act(() => fake.emit('deriv.proposal_open_contract', poc(555)));
    expect(a.recordRealResult).toHaveBeenCalledWith({ win: true, profit: 0.3, stake: 1.5, account: 'CR1', contractId: 555, entryDigit: 6, exitDigit: 0 });
    await waitFor(() => expect(persist).toHaveBeenCalledWith(poc(555).proposal_open_contract, expect.objectContaining({ activeToken: 'a' })));
  });

  it('erro da Deriv na compra devolve a entrada com o texto da Deriv', async () => {
    const { a, bridge, open } = mount();
    await open();
    // o `send` do DerivService rejeita com o objeto `data.error` (não um Error)
    fake.send.mockRejectedValueOnce({ code: 'InsufficientBalance', message: 'Saldo insuficiente' });
    bridge().fire(REQ);
    await waitFor(() => expect(a.realAborted).toHaveBeenCalledWith({ late: false, reason: 'Saldo insuficiente' }));
  });

  it('sem conta o REAL não está disponível', () => {
    const { bridge } = mount({ accountInfo: null });
    expect(bridge().available()).toBe('Conecte uma conta para operar no real.');
  });

  it('o stop é lido no engine na hora da porta, sem depender de a tela redesenhar', async () => {
    const { a, bridge, open } = mount();
    await open();
    a.realLimits.mockReturnValue({ stopWin: 20, stopLoss: 1, pnlToday: -1 });
    expect(bridge().gate()).toBe('Stop Loss do REAL do laboratório atingido.');
  });
});

describe('conta (R01)', () => {
  it('trocar ou desconectar a conta revoga o REAL, mesmo com a tela ainda em PAPEL', () => {
    const { rerender, props, a } = mount({ mode: 'PAPEL' });
    expect(a.revokeReal).not.toHaveBeenCalled();
    rerender({ ...props, accountInfo: { ...ACC, activeToken: 'b' } });
    expect(a.revokeReal).toHaveBeenCalledWith(REAL_ACCOUNT_CHANGED);
    rerender({ ...props, accountInfo: null });
    expect(a.revokeReal).toHaveBeenCalledTimes(2);
  });

  it('canal de trading já em outra conta, ou fechado: nada é enviado, mesmo com a tela na conta confirmada', async () => {
    const { bridge, open } = mount();
    await open();
    for (const other of ['CR2', null]) {
      fake.tradingAccount = other;
      expect(bridge().account()).toBeNull();
      expect(bridge().gate()).not.toBeNull();
      expect(bridge().fire(REQ)).toBe(false);
    }
    expect(buys()).toEqual([]);
  });

  it('token renovado da mesma conta não derruba o REAL', () => {
    const { rerender, props, a } = mount();
    rerender({ ...props, accountInfo: { ...ACC, activeToken: 'a2', tokens: [{ token: 'a2', acct: 'CR1', is_virtual: false }] } });
    expect(a.revokeReal).not.toHaveBeenCalled();
  });
});

describe('posse exclusiva (R08)', () => {
  it('em REAL segura a posse e o aviso entre módulos; de volta ao papel solta os dois', async () => {
    const { rerender, props, open } = mount();
    await open();
    expect(locks.count()).toBe(1);
    expect(JSON.parse(localStorage.getItem(TRADING_LOCK_KEY)!)).toMatchObject({ owner: 'laboratorio' });
    rerender({ ...props, mode: 'PAPEL' });
    await waitFor(() => expect(locks.count()).toBe(0));
    expect(localStorage.getItem(TRADING_LOCK_KEY)).toBeNull();
  });

  it('duas abas em REAL ao mesmo tempo: uma volta ao papel e não envia nada', async () => {
    const one = mount(), two = mount();
    await one.open();
    await waitFor(() => expect(two.a.revokeReal).toHaveBeenCalledWith(expect.stringMatching(/operando REAL/)));
    expect(one.a.revokeReal).not.toHaveBeenCalled();
    expect(two.bridge().fire(REQ)).toBe(false);
    expect(buys()).toEqual([]);
  });

  it('navegador sem Web Locks: REAL indisponível com motivo', () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    expect(mount().bridge().available()).toMatch(/trava exclusiva/);
  });

  it('clássico operando REAL em outra aba aparece como motivo', () => {
    localStorage.setItem(TRADING_LOCK_KEY, JSON.stringify({ owner: 'classico', tabId: 'outra', reason: 'Bot clássico operando REAL em outra aba.', expires: Date.now() + 60_000 }));
    expect(mount().bridge().available()).toBe('Bot clássico operando REAL em outra aba.');
  });
});

describe('contrato que liquida longe da tela (R06, dívida 47)', () => {
  it('sair da página durante a compra: na volta a perda aparece uma vez', async () => {
    const first = mount();
    await first.open();
    first.bridge().fire(REQ);
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled());
    first.unmount();
    act(() => fake.emit('deriv.proposal_open_contract', poc(555, { status: 'lost', profit: '-1.50' })));
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    const back = mount();
    await back.open();
    expect(back.a.loadRealTrades).toHaveBeenLastCalledWith('CR1', [expect.objectContaining({ contractId: 555, profit: -1.5, result: 'LOSS' })]);
  });

  it('recarga com contrato aberto: a Deriv é consultada e a porta só abre depois', async () => {
    const db = await openRealTradeStore();
    await db.putPending({ id: 'x', account: 'CR1', contractId: 700, openedAt: Date.now() - 5_000, req: REQ });
    fake.send.mockImplementation(async (p: any) => (p.proposal_open_contract ? poc(700, { status: 'lost', profit: '-1.50' }) : {}));
    const t = mount();
    expect(t.bridge().gate()).not.toBeNull();
    await t.open();
    expect(t.a.loadRealTrades).toHaveBeenLastCalledWith('CR1', [expect.objectContaining({ contractId: 700, profit: -1.5 })]);
    expect(await db.listPending('CR1')).toEqual([]);
  });

  it('canal em outra conta durante a conferência: a ordem não é descartada por "não achei"', async () => {
    const db = await openRealTradeStore();
    await db.putPending({ id: 'y', account: 'CR1', contractId: null, openedAt: Date.now() - 3_600_000, req: REQ });
    fake.send.mockImplementation(async (p: any) => { if (p.profit_table) { fake.tradingAccount = 'CR2'; return { profit_table: { transactions: [] } }; } return {}; });
    const t = mount();
    await waitFor(() => expect(t.a.loadRealTrades).toHaveBeenCalledTimes(2));
    expect(await db.listPending('CR1')).toHaveLength(1);
    fake.tradingAccount = 'CR1';
    expect(t.bridge().gate()).toMatch(/Conferindo 1 ordem/);
  });

  it('queda da conexão perde o POC: na reconexão o resultado é buscado e segue o ciclo', async () => {
    const t = mount();
    await t.open();
    t.bridge().fire(REQ);
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled());
    fake.send.mockImplementation(async (p: any) => (p.proposal_open_contract ? poc(555, { status: 'lost', profit: '-1.50' }) : {}));
    act(() => fake.emit('open'));
    await waitFor(() => expect(t.a.recordRealResult).toHaveBeenCalledWith(expect.objectContaining({ win: false, contractId: 555 })));
    act(() => fake.emit('deriv.proposal_open_contract', poc(555, { status: 'lost', profit: '-1.50' }))); // evento tardio repetido
    expect(t.a.recordRealResult).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
  });
});
```

Em `labRealAuthorization.test.ts`, o executor do bloco R04 passa a receber o diário:

```diff
@@ -207,3 +207,4 @@ describe('R04 — o stop lê o resultado na hora', () => {
       },
-      persist: () => {}, account: () => ({}), leaseHeld: () => true, accountId: () => 'CR1', lockedBy: () => null, limits: () => t.e.realLimits(),
+      journal: { open: async () => 'p', bought: async () => {}, failed: async () => {}, settle: async () => true, block: () => null },
+      leaseHeld: () => true, accountId: () => 'CR1', lockedBy: () => null, limits: () => t.e.realLimits(),
     });
```

Em `labStandalone.test.tsx`, a chamada esperada do hook ganha `ready: true`.

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labReal`. Esperado: FAIL.

- [x] **Passo 3: implementar o executor**

```diff
@@ -3,2 +3,4 @@ import type { RealBridge } from './PatternLabEngine';
 import { DERIV_CONTRACT_TYPE } from './contracts';
+import type { RealJournal } from './realJournal';
+import type { PendingReal } from './realTradeStore';
 
@@ -59,6 +61,4 @@ export interface ExecutorDeps {
   sink: ExecutorSink;
-  /** Grava a operação real liquidada (na página: `persistBotOperation`). Nunca deve lançar. */
-  persist(raw: unknown, account: unknown): void;
-  /** Conta ativa agora; null = sem conta. */
-  account(): unknown | null;
+  /** Registro durável: a ordem entra nele antes da compra e só sai liquidada ou desmentida pela Deriv. */
+  journal: Pick<RealJournal, 'open' | 'bought' | 'failed' | 'settle' | 'block'>;
   /** Id estável (`acct`) da conta da tela, só se o canal de trading aberto for dela; senão null. */
@@ -75,3 +75,6 @@ interface Entry {
   req: RealEntryRequest;
-  account: unknown;
+  /** Conta da compra. */
+  account: string;
+  /** Id no diário; null enquanto a ordem não foi registrada. */
+  id: string | null;
   contractId: number | null;
@@ -103,2 +106,4 @@ export class LabRealExecutor implements RealBridge {
     if (!this.deps.leaseHeld()) return 'Aguardando a trava exclusiva do REAL.';
+    const waiting = this.deps.journal.block(this.deps.accountId()!);
+    if (waiting) return waiting;
     const l = this.deps.limits();
@@ -113,4 +118,5 @@ export class LabRealExecutor implements RealBridge {
   fire(req: RealEntryRequest): boolean {
-    if (this.disposed || this.open || this.late || !this.deps.leaseHeld() || this.deps.accountId() === null) return false;
-    const e: Entry = { req, account: this.deps.account(), contractId: null, phase: 'open', unwatch: null, timer: null };
+    const account = this.deps.accountId();
+    if (this.disposed || this.open || this.late || account === null || !this.deps.leaseHeld()) return false;
+    const e: Entry = { req, account, id: null, contractId: null, phase: 'open', unwatch: null, timer: null };
     this.open = e;
@@ -118,4 +124,20 @@ export class LabRealExecutor implements RealBridge {
     e.timer = setTimeout(() => this.onTimeout(e), REAL_TIMEOUT_MS);
-    this.deps.port.buy({ sym: req.sym, contractType: DERIV_CONTRACT_TYPE[req.kind], barrier: req.barrier, stake: req.stake })
-      .then((r) => this.onBought(e, r), (err: unknown) => this.onBought(e, { error: errorText(err) }));
+    void this.place(e).then((r) => this.onBought(e, r), (err: unknown) => this.onBought(e, { error: errorText(err) }));
+    return true;
+  }
+
+  /** Registra e compra. Se a página fechou ou o prazo passou durante o registro, não compra. */
+  private async place(e: Entry): Promise<{ contractId: number } | { error: string }> {
+    e.id = await this.deps.journal.open(e.account, e.req);
+    // o registro é assíncrono: a conta e a posse podem ter mudado desde a porta
+    if (e.phase !== 'open' || this.deps.accountId() !== e.account || !this.deps.leaseHeld()) return { error: 'Ordem cancelada antes do envio.' };
+    return this.deps.port.buy({ sym: e.req.sym, contractType: DERIV_CONTRACT_TYPE[e.req.kind], barrier: e.req.barrier, stake: e.req.stake });
+  }
+
+  /** A conferência com a Deriv achou o resultado de uma ordem que ainda acompanhamos (POC perdido na queda). */
+  claim(p: PendingReal, contractId: number, c: SettledContract): boolean {
+    const e = [this.open, this.late].find(x => x?.id === p.id);
+    if (!e) return false;
+    e.contractId = contractId;
+    this.onSettled(e, c);
     return true;
@@ -147,2 +169,3 @@ export class LabRealExecutor implements RealBridge {
     if ('error' in r) {
+      if (e.id) this.deps.journal.failed(e.id).catch(() => { /* a conferência descarta depois */ });
       if (e.phase === 'detached') { this.finish(e); return; }
@@ -155,2 +178,3 @@ export class LabRealExecutor implements RealBridge {
     e.contractId = r.contractId;
+    this.deps.journal.bought(e.id!, e.account, r.contractId).catch(() => { /* a conferência acha pelo profit_table */ });
     const unwatch = this.deps.port.watch(r.contractId, (c) => this.onSettled(e, c));
@@ -177,3 +201,4 @@ export class LabRealExecutor implements RealBridge {
     this.finish(e);
-    this.deps.persist(c.raw, e.account);
+    // falha ao gravar deixa a ordem no diário: a próxima conferência grava
+    this.deps.journal.settle(e.id!, e.account, e.req, e.contractId!, c).catch(() => {});
     if (phase === 'detached') return;
@@ -183,4 +208,3 @@ export class LabRealExecutor implements RealBridge {
     const res = {
-      win, profit: c.profit, stake,
-      payout: win && stake > 0 ? +(c.profit / stake).toFixed(4) : null,
+      win, profit: c.profit, stake, account: e.account, contractId: e.contractId!,
       entryDigit: c.entryDigit, exitDigit: c.exitDigit,
```

- [x] **Passo 4: implementar a ponte.** `useLabRealExecution.ts`:

```diff
@@ -9,2 +9,5 @@ import { REAL_ACCOUNT_CHANGED } from '../services/patternLab/PatternLabEngine';
 import { LabRealExecutor, errorText, type LabTradingPort, type SettledContract } from '../services/patternLab/realExecutor';
+import { RealJournal, matchProfitRow, type Lookup } from '../services/patternLab/realJournal';
+import { openRealTradeStore, type PendingReal, type RealTradeStore } from '../services/patternLab/realTradeStore';
+import { DERIV_CONTRACT_TYPE } from '../services/patternLab/contracts';
 import type { LabActions } from './useBearPatternLab';
@@ -14,3 +17,3 @@ import { LOCK_HEARTBEAT_MS, TradingLock } from '../services/tradingLock';
 
-type Actions = Pick<LabActions, 'setRealBridge' | 'recordRealResult' | 'realAborted' | 'recordLateRealResult' | 'revokeReal' | 'realLimits'>;
+type Actions = Pick<LabActions, 'setRealBridge' | 'recordRealResult' | 'realAborted' | 'recordLateRealResult' | 'revokeReal' | 'realLimits' | 'legacyRealTrades' | 'loadRealTrades'>;
 
@@ -19,2 +22,4 @@ interface Args {
   enabled: boolean;
+  /** O engine já existe (estado do papel restaurado). */
+  ready: boolean;
   /** Conta Deriv (o mesmo objeto de `account.update`); null = sem conta. */
@@ -29,2 +34,4 @@ const LEASE_LOST = 'Outro módulo ou outra aba está operando REAL: o laboratór
 const LEASE_UNSUPPORTED = 'REAL indisponível: este navegador não oferece a trava exclusiva entre abas (use HTTPS ou localhost).';
+const REAL_CHANNEL = 'bb2_lab_real';
+const RECHECK_MS = 15_000;
 
@@ -36,6 +43,7 @@ function activeAccountId(info: any | null): string | null {
 
-/** Conta ativa do objeto da Deriv, ou null. */
-function activeAccount(info: any | null): any | null {
-  if (!info?.tokens) return null;
-  return info.tokens.some((t: any) => t.token === info.activeToken) ? info : null;
+/** Objeto de conta para o `persistBotOperation`, com a conta da COMPRA como ativa. */
+function accountInfoFor(account: string): any | null {
+  const info = DerivService.getInstance().getStorageDerivAccount()?.[0];
+  const t = info?.tokens?.find((x: any) => (x.acct ?? x.loginid) === account);
+  return t ? { ...info, activeToken: t.token } : null;
 }
@@ -49,2 +57,45 @@ function lastDigitOf(display: unknown, raw: unknown, sym: string): number | null
 
+/** POC terminal no formato do executor. A API Options manda `exit_spot` em texto e `underlying_symbol`. */
+function toSettled(c: any): SettledContract {
+  const sym = String(c.underlying_symbol ?? c.underlying ?? '');
+  const buy = Number(c.buy_price);
+  return {
+    profit: Number(c.profit),
+    buyPrice: Number.isFinite(buy) && buy > 0 ? buy : null,
+    entryDigit: lastDigitOf(c.entry_tick_display_value ?? c.entry_spot_display_value ?? c.entry_spot, c.entry_tick, sym),
+    exitDigit: lastDigitOf(c.exit_tick_display_value ?? c.exit_spot_display_value ?? c.exit_spot, c.exit_tick, sym),
+    raw: c,
+  };
+}
+
+/** O que houve com uma ordem que ficou no diário: primeiro o contrato, depois o extrato da conta. */
+async function lookupOrder(p: PendingReal, known: Set<number>): Promise<Lookup> {
+  const deriv = DerivService.getInstance();
+  // "não achei" só vale se a pergunta foi respondida pela conta da ordem do começo ao fim
+  const sameAccount = () => { if (deriv.getTradingAccountId() !== p.account) throw new Error('Canal de trading em outra conta.'); };
+  sameAccount();
+  if (p.contractId !== null) {
+    const res = await deriv.send({ proposal_open_contract: 1, contract_id: p.contractId }).catch(() => null);
+    const c = res?.proposal_open_contract;
+    if (c?.contract_id != null) return isTerminal(c) ? { kind: 'settled', contractId: p.contractId, c: toSettled(c) } : { kind: 'open' };
+  }
+  const from = Math.floor(p.openedAt / 1000) - 60;
+  const res = await deriv.send({
+    profit_table: 1, description: 1, limit: 100, sort: 'ASC', date_from: String(from), contract_type: [DERIV_CONTRACT_TYPE[p.req.kind]],
+  });
+  sameAccount();
+  const found = matchProfitRow(p, res?.profit_table?.transactions ?? [], known);
+  if (found.kind !== 'settled') return found;
+  // o extrato basta para o resultado; o POC completa os dígitos e a gravação em Operation
+  const poc = await deriv.send({ proposal_open_contract: 1, contract_id: found.contractId }).catch(() => null);
+  const c = poc?.proposal_open_contract;
+  return c?.contract_id != null && isTerminal(c) ? { ...found, c: toSettled(c) } : found;
+}
+
+/** Uma conexão por aba, que sobrevive à página: um contrato pode liquidar depois que ela fecha. */
+let storePromise: Promise<RealTradeStore> | null = null;
+const sharedStore = () => (storePromise ??= openRealTradeStore());
+/** Só para os testes: a próxima montagem abre o banco de novo. */
+export function resetSharedStore(): void { storePromise = null; }
+
 function isTerminal(c: any): boolean {
@@ -77,12 +128,3 @@ function derivPort(): LabTradingPort {
         if (!c || Number(c.contract_id) !== contractId || !isTerminal(c)) return;
-        const sym = String(c.underlying ?? '');
-        const buy = Number(c.buy_price);
-        const settled: SettledContract = {
-          profit: Number(c.profit),
-          buyPrice: Number.isFinite(buy) && buy > 0 ? buy : null,
-          entryDigit: lastDigitOf(c.entry_tick_display_value ?? c.entry_spot_display_value, c.entry_tick ?? c.entry_spot, sym),
-          exitDigit: lastDigitOf(c.exit_tick_display_value ?? c.exit_spot_display_value, c.exit_tick ?? c.exit_spot, sym),
-          raw: c,
-        };
-        onSettled(settled);
+        onSettled(toSettled(c));
       });
@@ -99,3 +141,3 @@ function derivPort(): LabTradingPort {
  */
-export function useLabRealExecution({ enabled, accountInfo, actions, mode }: Args): void {
+export function useLabRealExecution({ enabled, ready, accountInfo, actions, mode }: Args): void {
   const accountRef = useRef(accountInfo);
@@ -106,2 +148,3 @@ export function useLabRealExecution({ enabled, accountInfo, actions, mode }: Arg
   const leaseRef = useRef<RealLease | null>(null);
+  const syncRef = useRef<() => void>(() => {});
 
@@ -114,2 +157,11 @@ export function useLabRealExecution({ enabled, accountInfo, actions, mode }: Arg
     leaseRef.current = lease;
+    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(REAL_CHANNEL);
+    const journal = new RealJournal({
+      store: sharedStore,
+      lookup: lookupOrder,
+      persist: (raw, account) => persistBotOperation(raw, accountInfoFor(account)),
+      now: () => Date.now(),
+      // canal próprio por aviso: a página pode já ter fechado o dela quando o contrato liquida
+      changed: () => { if (typeof BroadcastChannel === 'undefined') return; const c = new BroadcastChannel(REAL_CHANNEL); c.postMessage('changed'); c.close(); },
+    });
     const executor = new LabRealExecutor({
@@ -121,4 +173,3 @@ export function useLabRealExecution({ enabled, accountInfo, actions, mode }: Arg
       },
-      persist: (raw, account) => persistBotOperation(raw, account as any),
-      account: () => activeAccount(accountRef.current),
+      journal,
       accountId: () => {
@@ -132,3 +183,28 @@ export function useLabRealExecution({ enabled, accountInfo, actions, mode }: Arg
     actionsRef.current.setRealBridge(executor);
+
+    let retry: ReturnType<typeof setTimeout> | null = null;
+    let running: Promise<void> = Promise.resolve();
+    let dead = false;
+    const sync = async () => {
+      const account = activeAccountId(accountRef.current);
+      if (dead || !account) return;
+      if (retry) { clearTimeout(retry); retry = null; }
+      const left = await journal.importLegacy(actionsRef.current.legacyRealTrades())
+        .then(() => journal.sync(account, (p, id, c) => executor.claim(p, id, c), (rows) => {
+          if (!dead && activeAccountId(accountRef.current) === account) actionsRef.current.loadRealTrades(account, rows);
+        }))
+        .catch(() => 1); // banco ou rede falhou: a porta segue fechada e tentamos de novo
+      if (left && !dead) retry = setTimeout(() => syncRef.current(), RECHECK_MS);
+    };
+    syncRef.current = () => { running = running.then(sync); }; // uma conferência por vez
+    channel?.addEventListener('message', () => syncRef.current());
+    // reconexão do canal de trading: o POC de um contrato vivo pode ter se perdido (dívida 47)
+    const onOpen = DerivService.getInstance().observerInstance.on('open', () => syncRef.current());
+
     return () => {
+      dead = true;
+      if (retry) clearTimeout(retry);
+      syncRef.current = () => {};
+      DerivService.getInstance().observerInstance.removeById(onOpen);
+      channel?.close();
       lease.release();
@@ -163,3 +239,4 @@ export function useLabRealExecution({ enabled, accountInfo, actions, mode }: Arg
     prevAccount.current = account;
-  }, [account]);
+    if (enabled && ready && account) syncRef.current();
+  }, [account, enabled, ready]);
 }
```

`useBearPatternLab.ts`:

```diff
@@ -10,2 +10,3 @@ import type { LabCsvOptions } from '../services/patternLab/ledger';
 import type { LabView, RealBridge } from '../services/patternLab/PatternLabEngine';
+import type { RealTrade } from '../services/patternLab/realTradeStore';
 import type { RngHealth } from '../services/patternLab/rngHealth';
@@ -77,2 +78,4 @@ export interface LabActions {
   realLimits(): { stopWin: number; stopLoss: number; pnlToday: number } | null;
+  legacyRealTrades(): RealTrade[];
+  loadRealTrades(account: string, trades: RealTrade[]): void;
   /** Encerra o ciclo de gale sem entrada aberta. */
@@ -220,2 +223,4 @@ export function useBearPatternLab(opts: { hasAccount: boolean }) {
     realLimits: () => runtimeRef.current?.engine?.realLimits() ?? null,
+    legacyRealTrades: () => runtimeRef.current?.engine?.legacyRealTrades() ?? [],
+    loadRealTrades: (account, trades) => { runtimeRef.current?.engine?.loadRealTrades(account, trades); },
     endCycle: () => runtimeRef.current?.engine?.endCycle() ?? NOT_READY,
```

`LaboratorioWL.tsx`:

```diff
@@ -19,2 +19,3 @@ export default function LaboratorioWL() {
     enabled: lab.config.labOn,
+    ready: lab.view !== null,
     accountInfo,
```

`PatternLabPanel.tsx`:

```diff
@@ -59,2 +59,4 @@ const NO_ACTIONS: LabActions = {
   realLimits: () => null,
+  legacyRealTrades: () => [],
+  loadRealTrades: () => {},
   endCycle: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
```

- [x] **Passo 5: ver passar.** Run: `npx vitest run src/__tests__/lab src/__tests__/bearBotUltra2Lab src/__tests__/architectureGuard` e `npx tsc --noEmit`. Esperado: PASS.

- [x] **Passo 6: commit** `fix(laboratorio-wl): ordem REAL registrada antes da compra e conferida na volta`.

---

### Tarefa 6: documentação e verificação

- [x] **Passo 1: guia, seção 4.4 "REAL".** Reescrever os itens 8 e 9: sair da página ou perder a conexão não perde a operação; na volta o laboratório consulta a Deriv, soma o resultado no dia e só então libera o REAL (`Conferindo N ordem(ns)…`). O resultado REAL é **por conta**; sem conta conectada aparece só o histórico anterior a esta versão. Seção 2: duas abas não apagam mais o resultado REAL, mas ticks e papel seguem melhores com uma aba só. Seção 8: citar `realJournal.ts` e `realTradeStore.ts`.
- [x] **Passo 2: `RELIABILITY.md`.** No item do REAL do laboratório: diário antes da compra, conferência por `proposal_open_contract` e `profit_table`, uma linha por conta × contrato.
- [x] **Passo 3: `README.md` do módulo.** "REAL próprio" e "Armazenamento": banco `bb2_lab_real`, migração do bloco antigo com a conta `legado`.
- [x] **Passo 4: dívidas.** Tirar a 47 (paga). Na 49, tirar o trecho do contrato gravado depois do `dispose`.
- [x] **Passo 5: verificação completa.** Run: `npm test`, `npm run lint`, `npx tsc --noEmit`. Esperado: tudo verde.
- [x] **Passo 6: commit** `docs(laboratorio-wl): registro durável do REAL`.

## Riscos

| Risco | Mitigação |
|---|---|
| Gravar antes de comprar atrasa a ordem alguns milissegundos | Contrato de 1 tick com ticks de 1 a 2 s. Medir no gate o intervalo entre a formação e a compra |
| Ordem ambígua segura o REAL da conta por até 24 h | Só acontece sem `contract_id` e com outra compra igual (mercado, tipo, stake e horário) na mesma conta. O motivo aparece na tela |
| Linhas antigas sem conta entram no resultado de qualquer conta | No dia da migração, perda antiga fecha o stop antes, mas **lucro** antigo pode compensar perda da conta e fechá-lo depois (dívida 50). Totais de mais de 2.000 entradas antigas não são recuperáveis; o REAL ainda não rodou com dinheiro (dívida 48) |
| Sem IndexedDB (navegação privada em alguns navegadores) não há REAL | Mensagem explícita; papel e análise seguem em memória |
| Formato do `profit_table` e do POC de contrato encerrado conferido só na documentação | Testar no gate: fechar a página com contrato aberto e voltar |

## Log de progresso

| Data | Tarefa | Nota |
|---|---|---|
| 2026-12-15 | — | Plano escrito a partir da revisão. R03, R09 e R10 reproduzidos em teste. Protótipo das 5 tarefas: suíte do laboratório e do clássico verde, `tsc` limpo. |
| 2026-12-15 | 1 a 6 | Implementadas nos commits `85608f6` a `bdb7545`. Cinco furos do plano corrigidos com teste: falha de rede descartava ordem com mais de 24 h sem consultar a Deriv; ordem sem id podia ficar com o contrato de outra pendência; `send` sem resposta prendia a fila de conferências; a porta reabria no fim do prazo tardio com a ordem ainda em aberto; voltar a uma conta já conferida abria a porta antes da carga. |
| 2026-12-15 | Revisão | Codex (`gpt-6.3-astra`, esforço médio) achou 12 problemas. Corrigidos com teste em `5d9cfc1`: aba que assume a posse não conferia a ordem da que fechou; palpite do extrato valendo sobre o contrato que a compra informou; extrato incompleto tido como completo; POC terminal sem lucro virando `NaN` e desligando os stops; porta liberada antes de a liquidação estar gravada; corrida que recriava ordem liquidada; conferência antiga desfazendo o bloqueio; contrato confirmado aberto descartado em 24 h; contrato achado só no extrato sem gravação em `Operation`. Recusado: dia da liquidação recuperada (decisão abaixo). Adiados para a dívida 50: legado com lucro no stop, reenvio a `Operation` e snapshot com acumuladores incoerentes. |

## Log de decisões

| Data | Decisão |
|---|---|
| 2026-12-15 | Sem armazenamento durável o REAL não liga: sem ele não há como garantir "a perda continua contando depois da recarga". |
| 2026-12-15 | O dia da liquidação achada na conferência é o da **compra**: é o dia cujo stop ela deveria ter afetado. |
| 2026-12-15 | Sem coluna nova de retorno efetivo no CSV (`lucro ÷ stake` já está lá). |
| 2026-12-15 | Aviso entre abas por `BroadcastChannel`; a releitura une por `contract_id`, então avisos repetidos ou fora de ordem não mudam o resultado. |
| 2026-12-15 | Descarte só com resposta da Deriv: 2 min sem rastro (ordem sem id) ou 24 h sem esclarecer. Falta de resposta e contrato confirmado aberto nunca descartam. |
| 2026-12-15 | Ordem sem id só é procurada no extrato depois de 30 s (`REAL_TIMEOUT_MS`): antes disso a própria compra ainda pode responder com o contrato certo. |
| 2026-12-15 | Toda posse nova do REAL exige uma conferência completa antes da primeira ordem. A reconexão confere sem fechar a porta: a ordem viva já a fecha no executor. |
| 2026-12-15 | A revisão pediu contar a liquidação recuperada no dia da liquidação. Mantido o dia da compra: só muda para contrato de 1 tick que atravessa a meia-noite com a página fechada. |
