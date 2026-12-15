# Laboratório W/L: autorização de cada ordem REAL — exec-plan

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: superpowers:subagent-driven-development (recomendada) ou superpowers:executing-plans, tarefa por tarefa. Os passos usam checkbox (`- [ ]`). **TDD sempre:** teste falhando, ver falhar, implementar.

**Objetivo:** nenhuma ordem REAL do laboratório sai sem conta confirmada, padrão elegível, stop conferido na hora e posse exclusiva do REAL.

**Arquitetura:** o `PatternLabEngine` passa a guardar a conta para a qual o REAL foi confirmado e a conferir conta e elegibilidade em **toda** ordem, inclusive no gale. O `LabRealExecutor` lê os stops direto do engine e só compra com a posse confirmada pela Web Locks API (`RealLease`), que substitui o `localStorage` como árbitro; o `tradingLock` fica só para dizer quem está operando. A tela diz em que modo o botão age e o engine recusa clique feito com o modo velho.

**Tecnologia:** Next.js 16, React 19, TypeScript, vitest (jsdom), Web Locks API.

**Spec:** [REVISAO_LABORATORIO_WL.md](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md), itens **R01, R02, R04, R05, R08 e R11**; [LABORATORIO_PADROES.md](../../doc_laboratorio_wl/LABORATORIO_PADROES.md), itens 5.4, 12, 13, 14 e 15; [SPEC_DIGITOS_COM_ENTRADAS.md](../../doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md), D8.

**Estado:** concluído em 2026-12-15, com a revisão do Codex aplicada. Falta o gate em conta virtual (plano de conformidade). Era o primeiro da fila: [persistência](../active/2026-12-15-lab-persistencia-real.md) e [conformidade](../active/2026-12-15-lab-conformidade-homologacao.md) partem dele. Enquanto o de persistência não terminar, **não usar o REAL do laboratório com dinheiro**.

## Restrições globais

- `services/patternLab/` e `services/digitLab/` continuam puros: sem React, `window`, `document` nem armazenamento (`architectureGuard.test.ts`).
- Nunca gravar, comparar ou registrar o **token** da conta: a identidade é o `acct` (`CR…`/`VRTC…`).
- PAPEL não muda de comportamento, exceto a troca manual × automático no meio do ciclo (R11 vale nos dois modos).
- Duas abas do clássico continuam podendo operar juntas, como hoje.
- Textos exatos: `'A conta mudou: confirme o REAL de novo nesta conta.'`, `'Canal de trading da conta confirmada fora do ar: nenhuma ordem sai.'`, `'Espere a ordem da conta anterior liquidar.'`, `'Aguardando a trava exclusiva do REAL.'`, `'Ciclo em andamento: termine ou encerre o ciclo antes de trocar a execução.'`, `'Operar em papel'`, `'Operar em real'`, `'Não aprovada'`.
- Node 22 ou mais novo (`node --version`). Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push, sem merge. `git add` só dos arquivos da tarefa.

## Foco da revisão

Casos que a revisão não cita ou só sugere, cada um com teste na tarefa dona:

1. **A compra entra na fila e sai em outra conta.** `switchAccount` troca o socket antes de avisar a tela e `send` enfileira; na reconexão o token vem do `localStorage`, que outra aba pode ter mudado. A ordem confirmada para a conta A sairia na B (Tarefas 1 e 4).
2. A conta muda quando o REAL está só **pedido**, esperando o fim de um ciclo de papel (Tarefa 2).
3. O canal de trading cai e volta: segura a ordem, mas não exige nova confirmação (Tarefa 2).
4. O token é renovado na mesma conta: o REAL não cai (Tarefa 4).
5. A tela está até 250 ms atrasada e o usuário clica em "Operar em papel" com o REAL já ligado (Tarefas 2 e 5).

## Como este plano foi preparado

As falhas foram reproduzidas em teste em 2026-12-15 sobre `962bd86`, e os diffs abaixo saíram de um protótipo que passou na suíte e no `tsc`. O protótipo foi descartado: nada está no código. Os diffs usam 1 linha de contexto; aplique pelo conteúdo, não pelo número da linha. Se o código tiver mudado, vale a intenção do passo e o teste.

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `src/app/services/DerivService.tsx` | `getTradingAccountId()`: conta do socket de trading aberto |
| `src/app/services/patternLab/PatternLabEngine.ts` | Autorização por conta, elegibilidade por ordem, `realLimits`, `execBlock`, `revokeReal` |
| `src/app/services/realLease.ts` (novo) | `RealLease`: posse do REAL sobre Web Locks, injetada |
| `src/app/hooks/realLeases.ts` (novo) | Liga `RealLease` ao `navigator.locks` (clássico `shared`, laboratório `exclusive`) |
| `src/app/services/patternLab/realExecutor.ts` | Porta e envio conferem conta, posse e stops |
| `src/app/hooks/useLabRealExecution.ts`, `useBearPatternLab.ts`, `useBearBot2.ts`, `useClassicTradingLock.ts` | Pontes |
| `src/app/(withSidebar)/laboratorio-wl/components/` | Botão por modo, seletor de execução, aviso de REAL desligado |

---

### Tarefa 1: a conta do canal de trading (`DerivService`)

**Arquivos:** modificar `src/app/services/DerivService.tsx`; teste `src/__tests__/derivServiceOtpAuth.test.ts`.

**Interfaces:**
- Produz: `DerivService.getTradingAccountId(): string | null` — conta em que uma compra enviada agora sairia; `null` com o canal fechado, conectando ou trocando de conta.

- [x] **Passo 1: teste falhando**

```diff
@@ -143,2 +143,21 @@ describe('DerivService — OTP com token OAuth', () => {
   });
+
+  it('a conta de trading é a do socket: null na troca, e não segue o token que outra aba gravou', async () => {
+    mockOtpResponse(200, { websocket_url: OTP_URL });
+    const service = DerivService.getInstance();
+    await flush();
+    expect(service.getTradingAccountId()).toBeNull();          // conectando
+    (service as any).ws.readyState = FakeWebSocket.OPEN;
+    (service as any).isAuthorized = true;
+    expect(service.getTradingAccountId()).toBe('DOT123');
+    localStorage.setItem('active_token', 'oauth:outra_aba:CR999');
+    expect(service.getTradingAccountId()).toBe('DOT123');
+    service.cleanup();                                         // primeiro passo do switchAccount
+    expect(service.getTradingAccountId()).toBeNull();
+    service.connect();
+    await flush();
+    (service as any).ws.readyState = FakeWebSocket.OPEN;
+    (service as any).isAuthorized = true;
+    expect(service.getTradingAccountId()).toBe('CR999');
+  });
 });
```

- [x] **Passo 2: ver falhar**

Run: `npx vitest run src/__tests__/derivServiceOtpAuth.test.ts`
Esperado: FAIL, `service.getTradingAccountId is not a function`.

- [x] **Passo 3: implementar**

```diff
@@ -75,2 +75,4 @@ export class DerivService {
   private isAuthorized = false;
+  /** Conta a que o socket de trading atual pertence (o OTP é por conta); null no login legado ou sem socket. */
+  private wsAccountId: string | null = null;
   private authorizeToken: string | null = null;
@@ -585,2 +587,3 @@ export class DerivService {
           this.establishWebSocketConnection(otpData.websocket_url);
+          this.wsAccountId = accountId;
         })
@@ -859,2 +862,3 @@ export class DerivService {
     this.ws = null;
+    this.wsAccountId = null;
 
@@ -1619,2 +1623,12 @@ export class DerivService {
 
+  /**
+   * Conta em que uma compra enviada AGORA sairia; null = canal de trading fechado ou trocando de conta.
+   * Não é a da tela: `switchAccount` troca o socket antes de avisar a conta nova, `send` enfileira a compra
+   * e a reconexão usa o token do localStorage, que outra aba pode ter mudado.
+   */
+  public getTradingAccountId(): string | null {
+    if (!this.isConnected || !this.isAuthorized) return null;
+    return this.wsAccountId ?? (this.getActiveLoginId() || null);
+  }
+
   /**
```

- [x] **Passo 4: ver passar.** Mesmo comando. Esperado: PASS.

- [x] **Passo 5: commit**

```bash
git add src/app/services/DerivService.tsx src/__tests__/derivServiceOtpAuth.test.ts
git commit -m "feat(deriv): conta do canal de trading aberto"
```

---

### Tarefa 2: autorização por conta, padrão e execução no engine (R01, R02, R11)

**Arquivos:** modificar `src/app/services/patternLab/PatternLabEngine.ts` e `labViews.ts`; criar `src/__tests__/labRealAuthorization.test.ts`; ajustar os dublês em `labEngineExec`, `labEngineDigits`, `labEngineVirtualLoss`, `labVirtualLossUI`.

**Interfaces:**
- Produz, em `RealBridge`: `account(): string | null` — conta em que a ordem sairia agora.
- Produz, em `PatternLabEngine`: `revokeReal(reason: string): void`; `realLimits(): { stopWin: number; stopLoss: number; pnlToday: number }`; `execBlock(exec: 'auto' | 'manual'): string | null`; `selectManual(sel, { confirmUnvalidated?, mode?: 'PAPEL' | 'REAL' })`.
- Produz, em `ExecView`: `revoked: string | null`. Constantes exportadas: `AUTO_REAL_NEEDS_APPROVED`, `REAL_ACCOUNT_CHANGED`, `REAL_ACCOUNT_OFFLINE`.

Até a Tarefa 4 o `LabRealExecutor` ainda não tem `account()`: o `tsc` acusa e o engine recusa toda ordem REAL. É o lado seguro.

- [x] **Passo 1: teste falhando.** Criar `src/__tests__/labRealAuthorization.test.ts` (o bloco do R04 entra na Tarefa 4):

```ts
// Autorização de cada ordem REAL do laboratório (exec-plan 2026-12-15, execução REAL): R01, R02, R04, R11.
import { describe, it, expect } from 'vitest';
import { PatternLabEngine, DIGIT_REAL_NEEDS_APPROVED, AUTO_REAL_NEEDS_APPROVED, REAL_ACCOUNT_CHANGED, REAL_ACCOUNT_OFFLINE, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import { LabRealExecutor, type SettledContract } from '../app/services/patternLab/realExecutor';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';
import { patternId } from '../app/services/patternLab/lifecycle';
import type { RealEntryRequest } from '../app/services/patternLab/decision';

const SYM = 'R_100', OTHER = 'R_75', KEY = 'over:1', SEQ = '587';
const BLOCK = [5, 8, 7, 9];            // 587 em Over 1 é consistente nos três períodos
const FORM = [1, 5, 8, 7];             // dígito neutro + formação
const NOW = Date.UTC(2026, 11, 15, 12);
const LOSS = { win: false, profit: -1, stake: 1, payout: null, entryDigit: 7, exitDigit: 0 };

function make(over: Partial<LabConfig> = {}) {
  let epoch = 1000;
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, analysisMode: 'digits', digitMinCycles: 1, autoMaxBusts: 99, autoMaxLossStreak: 99,
      contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }], ...over },
    { store: memoryTickStore(), now: () => NOW, seed: 7 },
  );
  const book = (e as unknown as { book: { get(id: string): any } }).book;
  for (const sym of [SYM, OTHER]) {
    e.seed(sym, Array.from({ length: 300 }, () => BLOCK).flat().map(d => ({ sym, epoch: epoch++, digit: d })));
    e.setPayout(sym, KEY, 0.2);
    e.onTick({ sym, epoch: epoch++, digit: 5 }); // primeira análise: indica 587
    const p = book.get(patternId(sym, KEY, SEQ));
    Object.assign(p, { status: 'aprovado', approval: { at: 0, entries: 150, accuracy: 148 / 150 } });
    Object.assign(p.validation, { entries: 150, wins: 148, losses: 2 });
  }
  const feed = (sym: string, ds: number[]) => ds.forEach(d => e.onTick({ sym, epoch: epoch++, digit: d }));
  return { e, feed };
}

function withBridge(over: Partial<LabConfig> = {}) {
  const lab = make(over);
  const fired: RealEntryRequest[] = [];
  let account: string | null = 'CR1';
  const bridge: RealBridge = {
    fire: (r) => { fired.push(r); return true; }, gate: () => null, available: () => (account ? null : 'Conecte uma conta para operar no real.'),
    account: () => account, resetGale: () => {}, holdClassic: () => {},
  };
  lab.e.setRealBridge(bridge);
  return { ...lab, fired, setAccount: (a: string | null) => { account = a; }, stakes: () => fired.map(f => f.stake) };
}
const armManual = (t: ReturnType<typeof withBridge>) => {
  expect(t.e.requestMode('REAL')).toEqual({ ok: true, applied: true });
  expect(t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ })).toEqual({ ok: true });
};
const exec = (e: PatternLabEngine) => e.getView().exec;

describe('R01 — o REAL vale só para a conta confirmada', () => {
  it('troca com entrada aberta: a ordem anterior liquida, o ciclo acaba e nada mais sai', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
    t.setAccount('CR2');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(exec(t.e).mode).toBe('REAL');           // a entrada aberta ainda é da conta anterior
    expect(t.e.recordRealResult(LOSS)).toMatchObject({ mode: 'REAL', result: 'LOSS' });
    expect(exec(t.e)).toMatchObject({ mode: 'PAPEL', galeLevel: 0, revoked: REAL_ACCOUNT_CHANGED });
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
  });

  it('a ordem é recusada já no tick, antes de alguém avisar o engine da troca', () => {
    const t = withBridge();
    armManual(t);
    t.setAccount('CR2');
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([]);
    expect(exec(t.e).gateReason).toBe(REAL_ACCOUNT_CHANGED);
  });

  it('canal de trading fora do ar só segura a ordem: de volta, o REAL segue confirmado', () => {
    const t = withBridge();
    armManual(t);
    t.setAccount(null);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([]);
    expect(exec(t.e)).toMatchObject({ mode: 'REAL', gateReason: REAL_ACCOUNT_OFFLINE });
    t.setAccount('CR1');
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
  });

  it('troca entre níveis do gale: volta ao papel na hora', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    expect(exec(t.e).galeLevel).toBe(1);
    t.setAccount('CR2');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(exec(t.e)).toMatchObject({ mode: 'PAPEL', galeLevel: 0 });
  });

  it('troca com REAL pendente: o pedido é descartado e não vale no fim do ciclo', () => {
    const t = withBridge();
    t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ });
    t.feed(SYM, FORM);                              // papel com entrada aberta
    expect(t.e.requestMode('REAL')).toEqual({ ok: true, applied: false });
    t.setAccount('CR2');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    t.feed(SYM, [9]);                               // papel ganha: ciclo termina
    expect(exec(t.e)).toMatchObject({ mode: 'PAPEL', pendingMode: null });
  });

  it('troca com REAL pendente sem aviso: a conta é conferida quando o pedido vai valer', () => {
    const t = withBridge();
    t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ });
    t.feed(SYM, FORM);
    t.e.requestMode('REAL');
    t.setAccount('CR2');
    t.feed(SYM, [9]);
    expect(exec(t.e).mode).toBe('PAPEL');
  });

  it('não dá para reconfirmar enquanto a ordem da conta anterior está aberta; depois dá', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.setAccount('CR2');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(t.e.requestMode('REAL')).toEqual({ ok: false, reason: 'Espere a ordem da conta anterior liquidar.' });
    t.e.recordRealResult(LOSS);
    expect(t.e.requestMode('REAL')).toEqual({ ok: true, applied: true });
    expect(exec(t.e).revoked).toBeNull();
  });

  it('sem REAL ligado nem pedido, revogar não muda nada', () => {
    const t = withBridge();
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(exec(t.e)).toMatchObject({ mode: 'PAPEL', revoked: null });
  });
});

describe('R02 — cada ordem REAL exige aprovação e margem positiva', () => {
  const book = (e: PatternLabEngine) => (e as unknown as { book: { get(id: string): any } }).book.get(patternId(SYM, KEY, SEQ));
  const breaks: [string, (e: PatternLabEngine) => void][] = [
    ['removido do livro', (e) => { e.removePattern(patternId(SYM, KEY, SEQ)); }],
    ['SUSPENSO', (e) => { book(e).status = 'suspenso'; }],
    ['EM QUEDA', (e) => { book(e).status = 'em_queda'; }],
    ['margem negativa (payout 0,01)', (e) => { e.setPayout(SYM, KEY, 0.01); }],
  ];

  it.each(breaks)('manual de dígitos no gale 1, %s: não reentra e o ciclo termina com motivo', (_n, breakIt) => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    breakIt(t.e);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
    expect(exec(t.e)).toMatchObject({ mode: 'REAL', galeLevel: 0, gateReason: DIGIT_REAL_NEEDS_APPROVED });
    expect(t.e.getView().paper.selection).toMatchObject({ pattern: SEQ }); // o alvo não é trocado
  });

  it.each(breaks)('automático no gale 1, %s: não reentra', (_n, breakIt) => {
    const t = withBridge({ exec: 'auto' });
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    breakIt(t.e);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
    expect(exec(t.e).galeLevel).toBe(0);
  });

  it('margem exatamente zero também barra', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    (t.e as unknown as { validatedMetrics(): unknown }).validatedMetrics = () => ({ accuracy: 0.9, wilson: 0.8, margin: 0, expectation: 0 });
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
  });

  it('padrão que continua aprovado reentra no gale', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1, 2.1]);
  });

  it('o texto do automático é o dele', () => { expect(AUTO_REAL_NEEDS_APPROVED).toMatch(/APROVADO/); });
});
```

```ts
describe('R11 — manual × automático não troca no meio do ciclo', () => {
  const pausing = { exec: 'auto' as const, pauseOn: true, pauseTrigger: 'losses' as const, pauseLosses: 1, pauseMinutes: 5 };

  it('gale automático em pausa: pedir manual é recusado e nenhuma ordem sai', () => {
    const t = withBridge(pausing);
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    expect(t.e.execBlock('manual')).toMatch(/Ciclo em andamento/);
    t.e.updateConfig({ exec: 'manual', stake: 3 });
    expect(t.e.getConfig()).toMatchObject({ exec: 'auto', stake: 3 }); // só a troca de execução é barrada
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
  });

  it('fora de ciclo a troca vale', () => {
    const t = withBridge(pausing);
    expect(t.e.execBlock('manual')).toBeNull();
    t.e.updateConfig({ exec: 'manual' });
    expect(t.e.getConfig().exec).toBe('manual');
  });
});

describe('R05 — botão com modo velho não arma ordem no outro modo', () => {
  it('clique rotulado PAPEL depois que o REAL ligou é recusado', () => {
    const t = withBridge();
    t.e.requestMode('REAL');
    expect(t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ }, { mode: 'PAPEL' }))
      .toEqual({ ok: false, reason: 'O modo mudou para REAL: confira o botão e clique de novo.' });
    expect(t.e.getView().paper.selection).toBeNull();
    expect(t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ }, { mode: 'REAL' })).toEqual({ ok: true });
  });
});
```

Retirar do `import` o que só o R04 usa (`LabRealExecutor`, `SettledContract`) até a Tarefa 4.

- [x] **Passo 2: ver falhar**

Run: `npx vitest run src/__tests__/labRealAuthorization.test.ts`
Esperado: FAIL. Nos casos do R02 a mensagem é `expected [ 1, 2.1 ] to deeply equal [ 1 ]`: a segunda ordem saiu.

- [x] **Passo 3: implementar em `PatternLabEngine.ts`**

```diff
@@ -49,2 +49,4 @@ export interface RealBridge {
   available(): string | null;
+  /** Id estável (`acct`, nunca o token) da conta em que uma ordem sairia agora; null = sem conta ou sem canal de trading. */
+  account(): string | null;
   resetGale(): void;
@@ -57,2 +59,7 @@ export const DIGIT_REAL_NEEDS_APPROVED = 'Sequência de dígito no REAL só quan
 
+/** Regra fixa do item 13: vale também para cada gale do automático REAL. */
+export const AUTO_REAL_NEEDS_APPROVED = 'Padrão fora de APROVADO com margem validada positiva: ciclo REAL encerrado.';
+export const REAL_ACCOUNT_CHANGED = 'A conta mudou: confirme o REAL de novo nesta conta.';
+export const REAL_ACCOUNT_OFFLINE = 'Canal de trading da conta confirmada fora do ar: nenhuma ordem sai.';
+
 /** Onde a descoberta roda (o runtime passa o Web Worker, D20; dívida 45). */
@@ -132,2 +139,6 @@ export class PatternLabEngine {
   private realAck: string | null = null;
+  /** Conta para a qual o usuário confirmou o REAL; null = autorização revogada (nenhuma ordem sai). */
+  private realAccount: string | null = null;
+  /** Por que o REAL foi desligado sem o usuário pedir; some no próximo pedido de modo. */
+  private revoked: string | null = null;
   private pause = new VolatilityPause();
@@ -158,2 +169,3 @@ export class PatternLabEngine {
     const prevMode = this.cfg.analysisMode;
+    if (partial.exec && this.execBlock(partial.exec)) partial = { ...partial, exec: this.cfg.exec };
     this.cfg = clampLabConfig({ ...this.cfg, ...partial });
@@ -342,3 +354,6 @@ export class PatternLabEngine {
   /** Trava volatilidade × contrato × padrão para operar em papel. */
-  selectManual(sel: OperatorSelection, opts: { confirmUnvalidated?: boolean } = {}): { ok: true } | { ok: false; reason: string; needsConfirm?: boolean } {
+  selectManual(sel: OperatorSelection, opts: { confirmUnvalidated?: boolean; mode?: LabMode } = {}): { ok: true } | { ok: false; reason: string; needsConfirm?: boolean } {
+    if (opts.mode && opts.mode !== this.operator.mode) {
+      return { ok: false, reason: `O modo mudou para ${this.operator.mode}: confira o botão e clique de novo.` };
+    }
     if (!MARKETS.some(m => m.sym === sel.sym)) return { ok: false, reason: 'Volatilidade desconhecida.' };
@@ -747,3 +762,3 @@ export class PatternLabEngine {
       fireReal: (req: RealEntryRequest) => this.bridge?.fire(req) ?? false,
-      realGate: () => (this.bridge ? (this.manualRealBlock() ?? this.bridge.gate()) : 'Ponte com o engine real indisponível.'),
+      realGate: () => (this.bridge ? (this.realEntryBlock() ?? this.bridge.gate()) : 'Ponte com o engine real indisponível.'),
     };
@@ -806,3 +821,3 @@ export class PatternLabEngine {
     if (rec) this.afterCycle();
-    if (cfg.exec === 'auto') this.abandonStaleCycle();
+    this.abandonStaleCycle();
     if (cfg.exec === 'auto') triggered = this.gateVirtual(t.sym, triggered);
@@ -830,5 +845,5 @@ export class PatternLabEngine {
   /**
-   * Automático no meio do gale: se o padrão travado saiu do livro ou do status que o modo aceita
-   * (REAL: APROVADO; papel: APROVADO, EM PROVA ou EM QUEDA), ele nunca mais dispararia e o ciclo
-   * ficaria preso. Encerra o ciclo (no real, zera também o gale do clássico).
+   * Ciclo no meio do gale cujo padrão deixou de poder operar: encerra, sem trocar o alvo.
+   * REAL: a mesma regra de cada ordem (`realEligibility`), com o motivo visível. Papel automático:
+   * padrão fora do livro ou do status aceito nunca mais dispararia e o ciclo ficaria preso.
    */
@@ -838,5 +853,12 @@ export class PatternLabEngine {
     if (!sel || op.galeLevel === 0 || op.hasPending()) return;
+    if (op.mode === 'REAL') {
+      const why = this.realEligibility(sel);
+      if (!why) return;
+      this.endCycle();
+      op.gateReason = why; // depois do endCycle, que limpa o motivo
+      return;
+    }
+    if (this.cfg.exec !== 'auto') return;
     const st = this.book.get(patternId(sel.sym, sel.key, sel.pattern))?.status;
-    const ok = op.mode === 'REAL' ? st === 'aprovado' : st === 'aprovado' || st === 'em_prova' || st === 'em_queda';
-    if (ok) return;
+    if (st === 'aprovado' || st === 'em_prova' || st === 'em_queda') return;
     this.endCycle();
@@ -936,7 +958,17 @@ export class PatternLabEngine {
 
-  /** Manual REAL: o padrão travado ainda pode operar (aprovado com margem > 0, ou confirmado pelo usuário). */
-  private manualRealBlock(): string | null {
-    const op = this.operator;
-    const sel = op.selection;
-    if (this.cfg.exec !== 'manual' || op.mode !== 'REAL' || !sel || op.galeLevel > 0) return null;
+  /** Por que nenhuma ordem REAL pode sair agora, antes de consultar a ponte; null = pode. Vale para todo nível do gale. */
+  private realEntryBlock(): string | null {
+    const account = this.bridge?.account() ?? null;
+    if (this.realAccount === null || (account !== null && account !== this.realAccount)) return REAL_ACCOUNT_CHANGED;
+    if (account === null) return REAL_ACCOUNT_OFFLINE;
+    const sel = this.operator.selection;
+    return sel ? this.realEligibility(sel) : null;
+  }
+
+  /**
+   * O padrão pode receber ordem REAL agora? Automático e dígitos: APROVADO com margem validada > 0 em
+   * cada ordem, inclusive no gale. W/L manual: aprovado, ou confirmado pelo usuário (item 12); o ciclo
+   * já aberto por ele segue até o fim.
+   */
+  private realEligibility(sel: OperatorSelection): string | null {
     const id = patternId(sel.sym, sel.key, sel.pattern);
@@ -944,3 +976,4 @@ export class PatternLabEngine {
     if (patternFamily(sel.pattern) === 'digits') return DIGIT_REAL_NEEDS_APPROVED;
-    if (this.realAck === id) return null;
+    if (this.cfg.exec === 'auto') return AUTO_REAL_NEEDS_APPROVED;
+    if (this.operator.galeLevel > 0 || this.realAck === id) return null;
     return 'Padrão sem validação ou fora de APROVADO com margem positiva: escolha-o de novo e confirme para operar no real.';
@@ -948,2 +981,28 @@ export class PatternLabEngine {
 
+  /** Stops do laboratório e PnL REAL do dia lidos na hora (a view atrasa até 250 ms). */
+  realLimits(): { stopWin: number; stopLoss: number; pnlToday: number } {
+    return { stopWin: this.cfg.stopWin, stopLoss: this.cfg.stopLoss, pnlToday: this.operator.realSummaryToday(this.deps.now()).pnl };
+  }
+
+  /** Por que não trocar manual × automático agora; null = pode (itens 13 e 15: nada muda no meio do ciclo). */
+  execBlock(exec: LabConfig['exec']): string | null {
+    if (exec === this.cfg.exec || !this.operator.isLocked()) return null;
+    return 'Ciclo em andamento: termine ou encerre o ciclo antes de trocar a execução.';
+  }
+
+  /**
+   * A autorização do REAL acabou (conta trocada ou desconectada, trava perdida). Nenhuma ordem nova sai
+   * a partir daqui; a entrada aberta ainda liquida e o ciclo termina em PAPEL logo depois.
+   */
+  revokeReal(reason: string): void {
+    const op = this.operator;
+    if (op.mode !== 'REAL' && this.pendingMode !== 'REAL') return;
+    this.realAccount = null;
+    this.realAck = null;
+    this.pendingMode = null;
+    this.revoked = reason;
+    this.afterCycle();
+    this.touchPaper();
+  }
+
   /**
@@ -979,2 +1038,5 @@ export class PatternLabEngine {
       if (why) return { ok: false, reason: why };
+      const account = this.bridge.account();
+      if (account === null) return { ok: false, reason: 'Conecte uma conta para operar no real.' };
+      if (op.mode === 'REAL' && this.realAccount === null) return { ok: false, reason: 'Espere a ordem da conta anterior liquidar.' };
       // item 12: padrão manual travado sem validação exige a confirmação específica
@@ -989,2 +1051,3 @@ export class PatternLabEngine {
       }
+      this.realAccount = account;
     } else if (op.mode === 'REAL' && op.galeLevel > 0 && !op.hasPending()) {
@@ -994,2 +1057,3 @@ export class PatternLabEngine {
     }
+    this.revoked = null;
     if (mode === this.operator.mode) {
@@ -1053,2 +1117,6 @@ export class PatternLabEngine {
     const op = this.operator;
+    if (op.mode === 'REAL' && this.realAccount === null && !op.hasPending()) {
+      op.endCycle(); // autorização revogada: o gale não continua
+      op.setMode('PAPEL');
+    }
     if (this.pendingMode && !op.isLocked()) {
@@ -1056,3 +1124,5 @@ export class PatternLabEngine {
       this.pendingMode = null;
-      if (target !== 'REAL' || (this.bridge && this.bridge.available() === null)) op.setMode(target);
+      const allowed = target !== 'REAL'
+        || (this.bridge && this.bridge.available() === null && this.realAccount !== null && this.bridge.account() === this.realAccount);
+      if (allowed) op.setMode(target);
     }
@@ -1099,2 +1169,3 @@ export class PatternLabEngine {
       realReady: this.bridge !== null && this.bridge.available() === null,
+      revoked: this.revoked,
       virtualLoss: this.virtualLossView(),
```

Em `labViews.ts`:

```diff
@@ -70,2 +70,4 @@ export interface ExecView {
   realReady: boolean;
+  /** O REAL foi desligado pelo sistema (conta trocada, trava perdida): motivo para o aviso. */
+  revoked: string | null;
   /** Loss virtual (plano 2026-12-10): padrão travado no manual; todos os contados no automático. */
```

- [x] **Passo 4: dublês de teste.** Em `labEngineExec.test.ts`, `labEngineDigits.test.ts`, `labEngineVirtualLoss.test.ts`, `labStandalone.test.tsx` e `bearBotUltra2LabPhase4UI.test.tsx`, toda ponte de mentira ganha a conta: trocar `available: () => null,` por `available: () => null, account: () => 'CR1',`. Em `labVirtualLossUI.test.tsx`, o `ExecView` montado à mão ganha `revoked: null`.

- [x] **Passo 5: ver passar**

Run: `npx vitest run src/__tests__/lab src/__tests__/bearBotUltra2Lab`
Esperado: PASS.

- [x] **Passo 6: commit**

```bash
git add src/app/services/patternLab/PatternLabEngine.ts src/app/services/patternLab/labViews.ts src/__tests__/lab*.test.ts src/__tests__/lab*.test.tsx src/__tests__/bearBotUltra2LabPhase4UI.test.tsx
git commit -m "fix(laboratorio-wl): conta e elegibilidade conferidas em cada ordem REAL"
```

---

### Tarefa 3: posse exclusiva do REAL entre abas e módulos (R08)

**Arquivos:** criar `src/app/services/realLease.ts`, `src/app/hooks/realLeases.ts`, `src/__tests__/helpers/fakeLocks.ts`, `src/__tests__/realLease.test.ts`; modificar `src/app/hooks/useBearBot2.ts` e `useClassicTradingLock.ts`.

**Interfaces:**
- Produz: `class RealLease { supported: boolean; held(): boolean; acquire(): Promise<boolean>; release(): void }`, `classicLease(): RealLease` (única por aba, `shared`), `labLease(): RealLease` (nova a cada chamada, `exclusive`), `fakeLocks(): { mgr, count() }` para os testes.

Por que Web Locks: `localStorage` não tem "compare e grave", então duas abas podem ler "livre" ao mesmo tempo, e a validade de 15 s expira numa aba suspensa. A Web Locks API concede de forma atômica e solta quando a aba morre. Ela só existe em HTTPS ou `localhost`: fora disso o laboratório recusa o REAL e o clássico segue como hoje.

- [x] **Passo 1: testes falhando.** `src/__tests__/helpers/fakeLocks.ts`:

```ts
import type { LockManagerLike } from '../../app/services/realLease';

/** Web Locks de mentira, compartilhado entre "abas": exclusive × shared com ifAvailable. */
export function fakeLocks() {
  let held: { mode: string }[] = [];
  const mgr: LockManagerLike = {
    async request(_name, opts, cb) {
      await Promise.resolve();
      const busy = held.some(h => h.mode === 'exclusive' || opts.mode === 'exclusive');
      if (busy) { await cb(null); return; }
      const me = { mode: opts.mode };
      held.push(me);
      try { await cb({}); } finally { held = held.filter(h => h !== me); }
    },
  };
  return { mgr, count: () => held.length };
}
```

`src/__tests__/realLease.test.ts`:

```ts
// Posse exclusiva do REAL (exec-plan 2026-12-15, execução REAL, R08).
import { describe, it, expect } from 'vitest';
import { RealLease } from '../app/services/realLease';
import { fakeLocks } from './helpers/fakeLocks';

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe('RealLease', () => {
  it('duas abas do laboratório pedindo ao mesmo tempo: só uma ganha', async () => {
    const { mgr } = fakeLocks();
    const a = new RealLease(mgr, 'exclusive'), b = new RealLease(mgr, 'exclusive');
    const r = await Promise.all([a.acquire(), b.acquire()]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect([a.held(), b.held()].filter(Boolean)).toHaveLength(1);
  });

  it('laboratório × clássico se excluem; duas abas do clássico convivem', async () => {
    const { mgr } = fakeLocks();
    const lab = new RealLease(mgr, 'exclusive');
    const c1 = new RealLease(mgr, 'shared'), c2 = new RealLease(mgr, 'shared');
    expect(await c1.acquire()).toBe(true);
    expect(await c2.acquire()).toBe(true);
    expect(await lab.acquire()).toBe(false);
    c1.release(); await flush();
    expect(await lab.acquire()).toBe(false);
    c2.release(); await flush();
    expect(await lab.acquire()).toBe(true);
    expect(await c1.acquire()).toBe(false);
  });

  it('não expira: só solta quando o dono solta', async () => {
    const { mgr, count } = fakeLocks();
    const a = new RealLease(mgr, 'exclusive');
    await a.acquire(); await a.acquire();
    expect(count()).toBe(1);
    a.release(); await flush();
    expect(a.held()).toBe(false);
    expect(count()).toBe(0);
  });

  it('soltar antes de a trava chegar não deixa posse presa', async () => {
    const { mgr, count } = fakeLocks();
    const a = new RealLease(mgr, 'exclusive');
    const p = a.acquire();
    a.release();
    expect(await p).toBe(false);
    await flush();
    expect(a.held()).toBe(false);
    expect(count()).toBe(0);
  });

  it('sem Web Locks, ou com a API falhando, nunca confirma a posse', async () => {
    const none = new RealLease(null, 'exclusive');
    expect(none.supported).toBe(false);
    expect(await none.acquire()).toBe(false);
    const broken = new RealLease({ request: async () => { throw new Error('SecurityError'); } }, 'exclusive');
    expect(await broken.acquire()).toBe(false);
    expect(broken.held()).toBe(false);
  });
});
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/realLease.test.ts`. Esperado: FAIL, módulo `realLease` inexistente.

- [x] **Passo 3: implementar.** `src/app/services/realLease.ts`:

```ts
// Posse exclusiva do REAL entre abas e módulos (exec-plan 2026-12-15, execução REAL, R08).
// O `tradingLock` lê e grava o storage em dois passos e expira por tempo: duas abas podem se achar
// donas. A Web Locks API concede a trava de forma atômica e a solta quando a aba morre. O laboratório
// pede `exclusive`; o clássico pede `shared`, então duas abas do clássico convivem como antes.
// O `tradingLock` continua só para dizer QUEM está operando (texto da tela).

export const REAL_LEASE_NAME = 'bb_real_trading';

/** O pedaço de `navigator.locks` que usamos (injetado nos testes). */
export interface LockManagerLike {
  request(name: string, opts: { mode: 'exclusive' | 'shared'; ifAvailable: true }, cb: (lock: unknown) => Promise<void> | undefined): Promise<unknown>;
}

export class RealLease {
  private release_: (() => void) | null = null;
  private acquiring: Promise<boolean> | null = null;
  private wanted = false;

  constructor(private locks: LockManagerLike | null, private mode: 'exclusive' | 'shared') {}

  /** false = navegador sem Web Locks ou página fora de contexto seguro (HTTPS/localhost). */
  get supported(): boolean { return this.locks !== null; }

  held(): boolean { return this.release_ !== null; }

  /** true só quando a posse foi confirmada pelo navegador. Nunca espera na fila nem lança. */
  acquire(): Promise<boolean> {
    this.wanted = true;
    if (this.held()) return Promise.resolve(true);
    const locks = this.locks;
    if (!locks) return Promise.resolve(false);
    if (this.acquiring) return this.acquiring;
    const p = new Promise<boolean>((resolve) => {
      locks.request(REAL_LEASE_NAME, { mode: this.mode, ifAvailable: true }, (lock) => {
        if (!lock || !this.wanted) { resolve(false); return undefined; }
        return new Promise<void>((done) => { this.release_ = done; resolve(true); });
      }).catch(() => { resolve(false); }).finally(() => { this.release_ = null; }); // solta ou tomada (steal)
    });
    this.acquiring = p;
    void p.finally(() => { if (this.acquiring === p) this.acquiring = null; });
    return p;
  }

  release(): void {
    this.wanted = false;
    const done = this.release_;
    this.release_ = null;
    done?.();
  }
}
```

`src/app/hooks/realLeases.ts`:

```ts
import { RealLease, type LockManagerLike } from '../services/realLease';

/** null = navegador sem Web Locks ou página fora de HTTPS/localhost. */
const browserLocks = (): LockManagerLike | null =>
  (typeof navigator !== 'undefined' && navigator.locks ? (navigator.locks as unknown as LockManagerLike) : null);

let classic: RealLease | null = null;

/** Posse do bot clássico nesta aba: a mesma para o hook do bot e o da trava. */
export function classicLease(): RealLease {
  return (classic ??= new RealLease(browserLocks(), 'shared'));
}

/** Posse do laboratório: uma por montagem da página. */
export function labLease(): RealLease {
  return new RealLease(browserLocks(), 'exclusive');
}
```

- [x] **Passo 4: o clássico pede a posse antes de comprar.** Em `useBearBot2.ts` (a espera só acontece na primeira ordem; depois a posse já é dele):

```diff
@@ -3,2 +3,3 @@ import { WIN_TONES, LOSS_TONES } from './resultTones';
 import { BearBotEngine, createEngine } from '../services/BearBot2Engine';
+import { classicLease } from './realLeases';
 import { DerivService } from '../services/DerivService';
@@ -173,4 +174,13 @@ export function useBearBot() {
     const engine = engineRef.current;
+    // REAL: a posse é confirmada antes da compra (R08). Sem Web Locks vale só o aviso do `tradingLock`, como antes.
+    const lease = classicLease();
+    if (!engine.getConfig().paperMode && lease.supported && !lease.held() && !(await lease.acquire())) {
+      engine.addLog('⛔ Laboratório W/L operando REAL em outra aba: ordem não enviada.', 'warn');
+      return null;
+    }
     const prep = engine.prepareTrade(kind, buildProposalMap());
-    if (!prep) return null;
+    if (!prep) {
+      if (!engine.getConfig().autoOn && !engine.getState().tradeLock) lease.release();
+      return null;
+    }
```

Em `useClassicTradingLock.ts`:

```diff
@@ -3,2 +3,3 @@
 import { useCallback, useEffect, useRef } from 'react';
+import { classicLease } from './realLeases';
 import { LOCK_HEARTBEAT_MS, TradingLock } from '../services/tradingLock';
@@ -64,4 +65,5 @@ export function useClassicTradingLock({ realActive, setExternalHold }: Args): vo
     hold();
+    void classicLease().acquire(); // o robô ligado segura a posse entre uma ordem e outra
     const id = setInterval(hold, LOCK_HEARTBEAT_MS);
-    return () => { clearInterval(id); lock.release('classico'); };
+    return () => { clearInterval(id); lock.release('classico'); classicLease().release(); };
   }, [realActive, check]);
```

- [x] **Passo 5: ver passar**

Run: `npx vitest run src/__tests__/realLease src/__tests__/classicTradingLock src/__tests__/tradingLock src/__tests__/bearBot2`
Esperado: PASS, sem alterar nenhum teste do clássico.

- [x] **Passo 6: commit**

```bash
git add src/app/services/realLease.ts src/app/hooks/realLeases.ts src/app/hooks/useBearBot2.ts src/app/hooks/useClassicTradingLock.ts src/__tests__/realLease.test.ts src/__tests__/helpers/fakeLocks.ts
git commit -m "feat(trava): posse do REAL pela Web Locks API"
```

---

### Tarefa 4: executor e hook conferem conta, posse e stop na hora do envio (R01, R04, R08)

**Arquivos:** modificar `src/app/services/patternLab/realExecutor.ts`, `src/app/hooks/useLabRealExecution.ts`, `src/app/hooks/useBearPatternLab.ts`, `src/app/(withSidebar)/laboratorio-wl/LaboratorioWL.tsx`; testes `labRealExecutor.test.ts`, `labRealExecution.test.ts`, `labRealAuthorization.test.ts`, `labStandalone.test.tsx`.

**Interfaces:**
- Consome: `getTradingAccountId` (T1); `revokeReal`, `realLimits`, `RealBridge.account` (T2); `labLease`, `fakeLocks` (T3).
- Produz, em `ExecutorDeps`: `accountId(): string | null`, `leaseHeld(): boolean`, `limits(): {…} | null`.
- Produz, em `LabActions`: `revokeReal(reason)`, `realLimits()`, `requestExec(exec)`. `useLabRealExecution` perde `limits`.

- [x] **Passo 1: testes falhando.** No `labRealAuthorization.test.ts`, repor os imports e acrescentar antes do bloco do R11:

```ts
describe('R04 — o stop lê o resultado na hora', () => {
  async function withExecutor(cfg: Partial<LabConfig>) {
    const t = make({ exec: 'auto', maxGales: 0, ...cfg });
    const bought: string[] = [];
    let settle: (c: SettledContract) => void = () => {};
    const ex = new LabRealExecutor({
      port: {
        buy: async (p) => { bought.push(p.sym); return { contractId: bought.length }; },
        watch: (_id, cb) => { settle = cb; return () => {}; },
      },
      sink: {
        recordRealResult: (r) => { t.e.recordRealResult(r); }, realAborted: (o) => t.e.realAborted(o),
        recordLateRealResult: (r) => { t.e.recordLateRealResult(r); },
      },
      persist: () => {}, account: () => ({}), leaseHeld: () => true, accountId: () => 'CR1', lockedBy: () => null, limits: () => t.e.realLimits(),
    });
    t.e.setRealBridge(ex);
    t.e.requestMode('REAL');
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    return { ...t, bought, flush, settle: (profit: number) => settle({ profit, buyPrice: 1, entryDigit: 7, exitDigit: profit > 0 ? 9 : 0, raw: {} }) };
  }

  it.each([['loss', { stopLoss: 1 }, -1], ['win', { stopWin: 0.2 }, 0.2]] as const)('stop %s exato: outro mercado que dispara em seguida não compra', async (_n, cfg, profit) => {
    const t = await withExecutor(cfg);
    t.feed(SYM, FORM);
    await t.flush();
    expect(t.bought).toEqual([SYM]);
    t.settle(profit);
    t.feed(OTHER, FORM);                            // mesmo instante: nenhuma tela foi redesenhada
    await t.flush();
    expect(t.bought).toEqual([SYM]);
    expect(exec(t.e).gateReason).toMatch(/Stop (Loss|Win) do REAL do laboratório atingido/);
  });
});
```

Em `labRealExecutor.test.ts`:

```diff
@@ -26,2 +26,3 @@ function setup(over: Partial<ExecutorDeps> = {}) {
   let account: typeof ACC_A | null = ACC_A;
+  let lease = true;
   let lockReason: string | null = null;
@@ -31,2 +32,4 @@ function setup(over: Partial<ExecutorDeps> = {}) {
     account: () => account,
+    accountId: () => account?.name ?? null,
+    leaseHeld: () => lease,
     lockedBy: () => lockReason,
@@ -36,3 +39,3 @@ function setup(over: Partial<ExecutorDeps> = {}) {
   return {
-    ex, port, sink, persist, watchers, unwatched,
+    ex, port, sink, persist, watchers, unwatched, setLease: (v: boolean) => { lease = v; },
     buyOk: async (id: number) => { buyResolve({ contractId: id }); await Promise.resolve(); await Promise.resolve(); },
@@ -72,2 +75,13 @@ describe('LabRealExecutor — disponibilidade e porta', () => {
 
+describe('LabRealExecutor — posse exclusiva (R08)', () => {
+  it('sem a posse nada é enviado, mesmo que ela caia depois da porta', () => {
+    const t = setup();
+    expect(t.ex.gate()).toBeNull();
+    t.setLease(false);
+    expect(t.ex.gate()).toBe('Aguardando a trava exclusiva do REAL.');
+    expect(t.ex.fire(REQ)).toBe(false);
+    expect(t.port.buy).not.toHaveBeenCalled();
+  });
+});
+
 describe('LabRealExecutor — compra e liquidação', () => {
```

Em `labRealExecution.test.ts`:

```diff
@@ -3,3 +3,3 @@
 import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
-import { renderHook, act, cleanup } from '@testing-library/react';
+import { renderHook, act, cleanup, waitFor } from '@testing-library/react';
 
@@ -7,2 +7,4 @@ type Handler = (data?: any) => void;
 const fake = {
+  tradingAccount: 'CR1' as string | null,
+  getTradingAccountId: () => fake.tradingAccount,
   handlers: new Map<string, { ev: string; fn: Handler }>(),
@@ -23,2 +25,4 @@ import { useLabRealExecution } from '../app/hooks/useLabRealExecution';
 import { TRADING_LOCK_KEY } from '../app/services/tradingLock';
+import { REAL_ACCOUNT_CHANGED } from '../app/services/patternLab/PatternLabEngine';
+import { fakeLocks } from './helpers/fakeLocks';
 import type { RealBridge } from '../app/services/patternLab/PatternLabEngine';
@@ -26,3 +30,3 @@ import type { RealEntryRequest } from '../app/services/patternLab/decision';
 
-const ACC = { name: 'Conta', activeToken: 'a', tokens: [{ token: 'a', is_virtual: false }] };
+const ACC = { name: 'Conta', activeToken: 'a', tokens: [{ token: 'a', acct: 'CR1', is_virtual: false }, { token: 'b', acct: 'CR2', is_virtual: false }] };
 const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0, kind: 'over', barrier: 1, payout: 0.2, stake: 1.5 };
@@ -32,3 +36,3 @@ function actions() {
     setRealBridge: vi.fn(), recordRealResult: vi.fn(), realAborted: vi.fn(), recordLateRealResult: vi.fn(),
-    requestMode: vi.fn(() => ({ ok: true, applied: true })),
+    revokeReal: vi.fn(), realLimits: vi.fn(() => ({ stopWin: 20, stopLoss: 20, pnlToday: 0 })),
   };
@@ -39,4 +43,3 @@ function mount(over: Partial<Props> = {}) {
   const props: Props = {
-    enabled: true, accountInfo: ACC, actions: a as unknown as Props['actions'], mode: 'PAPEL',
-    limits: { stopWin: 20, stopLoss: 20, pnlToday: 0 }, ...over,
+    enabled: true, accountInfo: ACC, actions: a as unknown as Props['actions'], mode: 'REAL', ...over,
   };
@@ -44,3 +47,3 @@ function mount(over: Partial<Props> = {}) {
   const bridge = (): RealBridge => a.setRealBridge.mock.calls.filter(c => c[0])[0][0];
-  return { ...r, a, props, bridge };
+  return { ...r, a, props, bridge, open: () => waitFor(() => expect(bridge().gate()).toBeNull()) };
 }
@@ -54,3 +57,7 @@ const poc = (id: number, over: Record<string, unknown> = {}) => ({
 
+let locks: ReturnType<typeof fakeLocks>;
 beforeEach(() => {
+  locks = fakeLocks();
+  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks.mgr });
+  fake.tradingAccount = 'CR1';
   fake.handlers.clear();
@@ -78,3 +85,4 @@ describe('useLabRealExecution', () => {
   it('compra pelo canal de trading no formato da API Options e liquida pelo POC do contrato', async () => {
-    const { a, bridge } = mount();
+    const { a, bridge, open } = mount();
+    await open();
     expect(bridge().fire(REQ)).toBe(true);
@@ -97,3 +105,4 @@ describe('useLabRealExecution', () => {
     fake.send.mockRejectedValueOnce({ code: 'InsufficientBalance', message: 'Saldo insuficiente' });
-    const { a, bridge } = mount();
+    const { a, bridge, open } = mount();
+    await open();
     bridge().fire(REQ);
@@ -108,8 +117,47 @@ describe('useLabRealExecution', () => {
 
-  it('em REAL segura a trava entre módulos; de volta ao papel solta', () => {
-    const { rerender, props } = mount();
-    expect(localStorage.getItem(TRADING_LOCK_KEY)).toBeNull();
-    rerender({ ...props, mode: 'REAL' });
+  it('o stop é lido no engine na hora da porta, sem depender de a tela redesenhar', async () => {
+    const { a, bridge, open } = mount();
+    await open();
+    a.realLimits.mockReturnValue({ stopWin: 20, stopLoss: 1, pnlToday: -1 });
+    expect(bridge().gate()).toBe('Stop Loss do REAL do laboratório atingido.');
+  });
+});
+
+describe('conta (R01)', () => {
+  it('trocar ou desconectar a conta revoga o REAL, mesmo com a tela ainda em PAPEL', () => {
+    const { rerender, props, a } = mount({ mode: 'PAPEL' });
+    expect(a.revokeReal).not.toHaveBeenCalled();
+    rerender({ ...props, accountInfo: { ...ACC, activeToken: 'b' } });
+    expect(a.revokeReal).toHaveBeenCalledWith(REAL_ACCOUNT_CHANGED);
+    rerender({ ...props, accountInfo: null });
+    expect(a.revokeReal).toHaveBeenCalledTimes(2);
+  });
+
+  it('canal de trading já em outra conta, ou fechado: nada é enviado, mesmo com a tela na conta confirmada', async () => {
+    const { bridge, open } = mount();
+    await open();
+    for (const other of ['CR2', null]) {
+      fake.tradingAccount = other;
+      expect(bridge().account()).toBeNull();
+      expect(bridge().gate()).not.toBeNull();
+      expect(bridge().fire(REQ)).toBe(false);
+    }
+    expect(fake.send).not.toHaveBeenCalled();
+  });
+
+  it('token renovado da mesma conta não derruba o REAL', () => {
+    const { rerender, props, a } = mount();
+    rerender({ ...props, accountInfo: { ...ACC, activeToken: 'a2', tokens: [{ token: 'a2', acct: 'CR1', is_virtual: false }] } });
+    expect(a.revokeReal).not.toHaveBeenCalled();
+  });
+});
+
+describe('posse exclusiva (R08)', () => {
+  it('em REAL segura a posse e o aviso entre módulos; de volta ao papel solta os dois', async () => {
+    const { rerender, props, open } = mount();
+    await open();
+    expect(locks.count()).toBe(1);
     expect(JSON.parse(localStorage.getItem(TRADING_LOCK_KEY)!)).toMatchObject({ owner: 'laboratorio' });
     rerender({ ...props, mode: 'PAPEL' });
+    await waitFor(() => expect(locks.count()).toBe(0));
     expect(localStorage.getItem(TRADING_LOCK_KEY)).toBeNull();
@@ -117,12 +165,19 @@ describe('useLabRealExecution', () => {
 
-  it('clássico operando REAL em outra aba bloqueia o REAL do laboratório', () => {
-    localStorage.setItem(TRADING_LOCK_KEY, JSON.stringify({ owner: 'classico', tabId: 'outra', reason: 'Bot clássico operando REAL em outra aba.', expires: Date.now() + 60_000 }));
-    const { bridge } = mount();
-    expect(bridge().available()).toBe('Bot clássico operando REAL em outra aba.');
+  it('duas abas em REAL ao mesmo tempo: uma volta ao papel e não envia nada', async () => {
+    const one = mount(), two = mount();
+    await one.open();
+    await waitFor(() => expect(two.a.revokeReal).toHaveBeenCalledWith(expect.stringMatching(/operando REAL/)));
+    expect(one.a.revokeReal).not.toHaveBeenCalled();
+    expect(two.bridge().fire(REQ)).toBe(false);
+    expect(fake.send).not.toHaveBeenCalled();
   });
 
-  it('conta trocada em REAL volta o laboratório ao papel', () => {
-    const { rerender, props, a } = mount({ mode: 'REAL' });
-    rerender({ ...props, mode: 'REAL', accountInfo: { ...ACC, activeToken: 'b', tokens: [{ token: 'b', is_virtual: false }] } });
-    expect(a.requestMode).toHaveBeenCalledWith('PAPEL');
+  it('navegador sem Web Locks: REAL indisponível com motivo', () => {
+    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
+    expect(mount().bridge().available()).toMatch(/trava exclusiva/);
+  });
+
+  it('clássico operando REAL em outra aba aparece como motivo', () => {
+    localStorage.setItem(TRADING_LOCK_KEY, JSON.stringify({ owner: 'classico', tabId: 'outra', reason: 'Bot clássico operando REAL em outra aba.', expires: Date.now() + 60_000 }));
+    expect(mount().bridge().available()).toBe('Bot clássico operando REAL em outra aba.');
   });
```

Em `labStandalone.test.tsx`:

```diff
@@ -56,3 +56,3 @@ function mountWith(e: PatternLabEngine) {
 describe('página do laboratório fora do Ultra 2', () => {
-  it('liga o executor REAL próprio com a conta, o modo e os stops do laboratório', () => {
+  it('liga o executor REAL próprio com a conta, as ações e o modo do laboratório', () => {
     const { actions } = mountWith(engine());
@@ -61,3 +61,2 @@ describe('página do laboratório fora do Ultra 2', () => {
       enabled: true, accountInfo: ACC, actions, mode: 'PAPEL',
-      limits: { stopWin: 7, stopLoss: 4, pnlToday: 0 },
     });
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labReal src/__tests__/labStandalone`. Esperado: FAIL; no R04, `expected [ 'R_100', 'R_75' ] to deeply equal [ 'R_100' ]` ou `accountId is not a function`.

- [x] **Passo 3: implementar o executor**

```diff
@@ -63,6 +63,10 @@ export interface ExecutorDeps {
   account(): unknown | null;
+  /** Id estável (`acct`) da conta da tela, só se o canal de trading aberto for dela; senão null. */
+  accountId(): string | null;
   /** Motivo de outro módulo estar operando REAL (trava entre módulos); null = livre. */
   lockedBy(): string | null;
+  /** Posse exclusiva do REAL confirmada pelo navegador, conferida a cada ordem (R08). */
+  leaseHeld(): boolean;
   /** Stops do laboratório e PnL REAL do dia. */
-  limits(): { stopWin: number; stopLoss: number; pnlToday: number };
+  limits(): { stopWin: number; stopLoss: number; pnlToday: number } | null;
 }
@@ -89,3 +93,3 @@ export class LabRealExecutor implements RealBridge {
   available(): string | null {
-    if (!this.deps.account()) return 'Conecte uma conta para operar no real.';
+    if (!this.deps.accountId()) return 'Conecte uma conta para operar no real.';
     return this.deps.lockedBy();
@@ -93,2 +97,4 @@ export class LabRealExecutor implements RealBridge {
 
+  account(): string | null { return this.deps.accountId(); }
+
   gate(): string | null {
@@ -96,3 +102,5 @@ export class LabRealExecutor implements RealBridge {
     if (why) return why;
+    if (!this.deps.leaseHeld()) return 'Aguardando a trava exclusiva do REAL.';
     const l = this.deps.limits();
+    if (!l) return 'O laboratório ainda está carregando.';
     if (l.pnlToday <= -Math.abs(l.stopLoss)) return 'Stop Loss do REAL do laboratório atingido.';
@@ -105,3 +113,3 @@ export class LabRealExecutor implements RealBridge {
   fire(req: RealEntryRequest): boolean {
-    if (this.disposed || this.open || this.late) return false;
+    if (this.disposed || this.open || this.late || !this.deps.leaseHeld() || this.deps.accountId() === null) return false;
     const e: Entry = { req, account: this.deps.account(), contractId: null, phase: 'open', unwatch: null, timer: null };
```

- [x] **Passo 4: implementar as pontes.** `useLabRealExecution.ts`:

```diff
@@ -3,2 +3,3 @@
 import { useEffect, useRef } from 'react';
+import { labLease } from './realLeases';
 import { DerivService } from '../services/DerivService';
@@ -6,2 +7,3 @@ import { persistBotOperation } from '../services/botOperationPersistence';
 import { extractLastDigit } from '../services/bearbot2.types';
+import { REAL_ACCOUNT_CHANGED } from '../services/patternLab/PatternLabEngine';
 import { LabRealExecutor, errorText, type LabTradingPort, type SettledContract } from '../services/patternLab/realExecutor';
@@ -9,5 +11,6 @@ import type { LabActions } from './useBearPatternLab';
 import type { LabMode } from '../services/patternLab/types';
+import type { RealLease } from '../services/realLease';
 import { LOCK_HEARTBEAT_MS, TradingLock } from '../services/tradingLock';
 
-type Actions = Pick<LabActions, 'setRealBridge' | 'recordRealResult' | 'realAborted' | 'recordLateRealResult' | 'requestMode'>;
+type Actions = Pick<LabActions, 'setRealBridge' | 'recordRealResult' | 'realAborted' | 'recordLateRealResult' | 'revokeReal' | 'realLimits'>;
 
@@ -21,4 +24,2 @@ interface Args {
   mode: LabMode;
-  /** Stops do laboratório e PnL REAL do dia. */
-  limits: { stopWin: number; stopLoss: number; pnlToday: number };
 }
@@ -26,2 +27,10 @@ interface Args {
 const LAB_LOCK_REASON = 'Laboratório W/L operando REAL em outra aba: pare o REAL dele antes.';
+const LEASE_LOST = 'Outro módulo ou outra aba está operando REAL: o laboratório voltou ao papel.';
+const LEASE_UNSUPPORTED = 'REAL indisponível: este navegador não oferece a trava exclusiva entre abas (use HTTPS ou localhost).';
+
+/** Id da conta ativa na corretora (nunca o token, que é segredo e muda a cada login); null = sem conta. */
+function activeAccountId(info: any | null): string | null {
+  const t = info?.tokens?.find((x: any) => x.token === info.activeToken);
+  return t?.acct ?? t?.loginid ?? null;
+}
 
@@ -90,10 +99,9 @@ function derivPort(): LabTradingPort {
  */
-export function useLabRealExecution({ enabled, accountInfo, actions, mode, limits }: Args): void {
+export function useLabRealExecution({ enabled, accountInfo, actions, mode }: Args): void {
   const accountRef = useRef(accountInfo);
   const actionsRef = useRef(actions);
-  const limitsRef = useRef(limits);
   accountRef.current = accountInfo;
   actionsRef.current = actions;
-  limitsRef.current = limits;
   const lockRef = useRef<TradingLock | null>(null);
+  const leaseRef = useRef<RealLease | null>(null);
 
@@ -104,2 +112,4 @@ export function useLabRealExecution({ enabled, accountInfo, actions, mode, limit
     lockRef.current = lock;
+    const lease = labLease();
+    leaseRef.current = lease;
     const executor = new LabRealExecutor({
@@ -113,4 +123,9 @@ export function useLabRealExecution({ enabled, accountInfo, actions, mode, limit
       account: () => activeAccount(accountRef.current),
-      lockedBy: () => lock.heldByOther('laboratorio')?.reason ?? null,
-      limits: () => limitsRef.current,
+      accountId: () => {
+        const shown = activeAccountId(accountRef.current);
+        return shown !== null && DerivService.getInstance().getTradingAccountId() === shown ? shown : null;
+      },
+      lockedBy: () => (lease.supported ? lock.heldByOther('laboratorio')?.reason ?? null : LEASE_UNSUPPORTED),
+      leaseHeld: () => lease.held(),
+      limits: () => actionsRef.current.realLimits(),
     });
@@ -118,2 +133,4 @@ export function useLabRealExecution({ enabled, accountInfo, actions, mode, limit
     return () => {
+      lease.release();
+      leaseRef.current = null;
       executor.dispose();
@@ -129,16 +146,20 @@ export function useLabRealExecution({ enabled, accountInfo, actions, mode, limit
     if (!enabled || !lock) return;
-    if (mode !== 'REAL') { lock.release('laboratorio'); return; }
+    const lease = leaseRef.current;
+    if (mode !== 'REAL' || !lease) { lock.release('laboratorio'); return; }
+    // até a posse ser confirmada a porta recusa toda ordem (`leaseHeld`)
+    let stale = false;
+    void lease.acquire().then((ok) => { if (!ok && !stale) actionsRef.current.revokeReal(LEASE_LOST); });
     lock.acquire('laboratorio', LAB_LOCK_REASON);
     const id = setInterval(() => lock.acquire('laboratorio', LAB_LOCK_REASON), LOCK_HEARTBEAT_MS);
-    return () => { clearInterval(id); lock.release('laboratorio'); };
+    return () => { stale = true; clearInterval(id); lease.release(); lock.release('laboratorio'); };
   }, [enabled, mode]);
 
-  // Conta trocou ou caiu em REAL: o REAL confirmado era de outra conta, então volta ao papel.
-  const token = activeAccount(accountInfo)?.activeToken ?? null;
-  const prevToken = useRef(token);
+  // Conta trocou ou caiu: a autorização era da conta anterior. Vale também com o REAL só pedido, e não
+  // depende do `mode` da tela, que chega até 250 ms atrasado.
+  const account = activeAccountId(accountInfo);
+  const prevAccount = useRef(account);
   useEffect(() => {
-    const prev = prevToken.current;
-    prevToken.current = token;
-    if (enabled && mode === 'REAL' && prev !== token) actionsRef.current.requestMode('PAPEL');
-  }, [token, enabled, mode]);
+    if (prevAccount.current !== account) actionsRef.current.revokeReal(REAL_ACCOUNT_CHANGED);
+    prevAccount.current = account;
+  }, [account]);
 }
```

`useBearPatternLab.ts`:

```diff
@@ -50,3 +50,3 @@ function createDeps(): LabRuntimeDeps {
 export interface LabActions {
-  selectManual(sel: { sym: string; key: string; pattern: string }, opts?: { confirmUnvalidated?: boolean }): { ok: true } | { ok: false; reason: string; needsConfirm?: boolean };
+  selectManual(sel: { sym: string; key: string; pattern: string }, opts?: { confirmUnvalidated?: boolean; mode?: LabMode }): { ok: true } | { ok: false; reason: string; needsConfirm?: boolean };
   clearManual(): { ok: true } | { ok: false; reason: string };
@@ -57,2 +57,4 @@ export interface LabActions {
   requestAnalysisMode(mode: LabConfig['analysisMode']): { ok: true } | { ok: false; reason: string };
+  /** Troca manual × automático; recusa com ciclo aberto (itens 13 e 15). */
+  requestExec(exec: LabConfig['exec']): { ok: true } | { ok: false; reason: string };
   /** "Analisar agora" do modo Dígitos. */
@@ -71,3 +73,7 @@ export interface LabActions {
   requestMode(mode: LabMode, opts?: { confirmUnvalidated?: boolean }): { ok: true; applied: boolean } | { ok: false; reason: string; needsConfirm?: boolean };
-  /** Encerra o ciclo de gale sem entrada aberta (no real também zera o gale do clássico). */
+  /** A autorização do REAL acabou (conta, trava): nenhuma ordem nova; volta ao papel assim que puder. */
+  revokeReal(reason: string): void;
+  /** Stops e PnL REAL do dia lidos na hora; null = laboratório carregando. */
+  realLimits(): { stopWin: number; stopLoss: number; pnlToday: number } | null;
+  /** Encerra o ciclo de gale sem entrada aberta. */
   endCycle(): { ok: true } | { ok: false; reason: string };
@@ -194,2 +200,8 @@ export function useBearPatternLab(opts: { hasAccount: boolean }) {
     },
+    requestExec: (exec) => {
+      const why = runtimeRef.current?.engine?.execBlock(exec) ?? null;
+      if (why) return { ok: false, reason: why };
+      updateConfig({ exec });
+      return { ok: true };
+    },
     analyzeDigitsNow: () => { runtimeRef.current?.engine?.analyzeDigitsNow(); },
@@ -206,2 +218,4 @@ export function useBearPatternLab(opts: { hasAccount: boolean }) {
     requestMode: (mode, opts) => runtimeRef.current?.engine?.requestMode(mode, opts) ?? NOT_READY,
+    revokeReal: (reason) => { runtimeRef.current?.engine?.revokeReal(reason); },
+    realLimits: () => runtimeRef.current?.engine?.realLimits() ?? null,
     endCycle: () => runtimeRef.current?.engine?.endCycle() ?? NOT_READY,
```

`LaboratorioWL.tsx`: apagar a linha `limits: { … },` da chamada de `useLabRealExecution`.

- [x] **Passo 5: ver passar.** Run: `npx vitest run src/__tests__/lab`. Esperado: PASS.

- [x] **Passo 6: commit**

```bash
git add src/app/services/patternLab/realExecutor.ts src/app/hooks/useLabRealExecution.ts src/app/hooks/useBearPatternLab.ts "src/app/(withSidebar)/laboratorio-wl/LaboratorioWL.tsx" src/__tests__/labReal*.test.ts src/__tests__/labStandalone.test.tsx
git commit -m "fix(laboratorio-wl): executor confere conta, posse e stop no envio"
```

---

### Tarefa 5: a tela diz onde o clique opera (R05, R11)

**Arquivos:** modificar `digits/DigitPatternTable.tsx`, `VolatilityCard.tsx`, `ExecPanel.tsx`, `PatternLabPanel.tsx` (em `src/app/(withSidebar)/laboratorio-wl/components/`); testes `labDigitCards.test.tsx`, `bearBotUltra2LabPhase4UI.test.tsx`.

**Interfaces:**
- Consome: `selectManual(..., { mode })` e `ExecView.revoked` (T2), `requestExec` (T4).
- Produz: `DigitPatternTable` com as props `mode: 'PAPEL' | 'REAL'` e `approved: Set<string>` (ids APROVADOS com margem validada > 0).

- [x] **Passo 1: testes falhando.** `labDigitCards.test.tsx`:

```diff
@@ -24,6 +24,7 @@ function labWithDigits(over: Partial<LabConfig> = {}) {
 
-function renderPanel(over: Partial<LabConfig> = {}, actionsOver: Partial<LabActions> = {}) {
+function renderPanel(over: Partial<LabConfig> = {}, actionsOver: Partial<LabActions> = {}, prepare: (e: PatternLabEngine) => void = () => {}) {
   const { e, cfg } = labWithDigits(over);
+  prepare(e);
   const actions = {
-    selectManual: vi.fn((sel) => e.selectManual(sel)),
+    selectManual: vi.fn((sel, o) => e.selectManual(sel, o)),
     requestAnalysisMode: vi.fn(() => ({ ok: true as const })),
@@ -68,3 +69,38 @@ describe('modo Dígitos nos cards (spec dígitos 6)', () => {
     fireEvent.click(within(screen.getByTestId('vol-card-R_100')).getAllByRole('button', { name: /Operar em papel/ })[0]);
-    expect(actions.selectManual).toHaveBeenCalledWith(expect.objectContaining({ sym: 'R_100', key: 'over:1', pattern: expect.stringMatching(/^\d{3}$/) }), undefined);
+    expect(actions.selectManual).toHaveBeenCalledWith(expect.objectContaining({ sym: 'R_100', key: 'over:1', pattern: expect.stringMatching(/^\d{3}$/) }), { mode: 'PAPEL' });
+  });
+
+  describe('o botão diz onde a próxima formação vai operar (R05)', () => {
+    const goReal = (e: PatternLabEngine) => {
+      e.setRealBridge({ fire: () => true, gate: () => null, available: () => null, account: () => 'CR1', resetGale: () => {}, holdClassic: () => {} });
+      const p = (e as any).book.get('R_100|over:1|587');
+      p.status = 'aprovado'; p.validation.entries = 150; p.validation.wins = 148;
+      e.requestMode('REAL');
+    };
+    const card = () => within(screen.getByTestId('vol-card-R_100'));
+
+    it('REAL: nada diz "papel"; só a aprovada com margem opera e as outras ficam desabilitadas', () => {
+      const { actions } = renderPanel({}, {}, goReal);
+      expect(card().queryByRole('button', { name: /papel/i })).toBeNull();
+      const ok = card().getByRole('button', { name: 'Operar em real Over 1 587' });
+      expect(ok.textContent).toBe('Operar em real');
+      const barred = card().getAllByRole('button', { name: /^Não aprovada para o real/ });
+      expect(barred).toHaveLength(3);
+      barred.forEach(b => expect(b).toBeDisabled());
+      fireEvent.click(ok);
+      expect(actions.selectManual).toHaveBeenCalledWith(expect.objectContaining({ pattern: '587' }), { mode: 'REAL' });
+    });
+
+    it('de volta ao PAPEL o texto volta e todas operam', () => {
+      renderPanel({}, {}, (e) => { goReal(e); e.requestMode('PAPEL'); });
+      expect(card().getAllByRole('button', { name: /^Operar em papel/ })).toHaveLength(4);
+    });
+
+    it('tela atrasada: o clique em "papel" com o REAL já ligado não trava nada', () => {
+      const { e } = renderPanel();
+      goReal(e); // o painel ainda mostra PAPEL
+      fireEvent.click(card().getByRole('button', { name: 'Operar em papel Over 1 587' }));
+      expect(screen.getByRole('alert').textContent).toMatch(/O modo mudou para REAL/);
+      expect(e.getView().paper.selection).toBeNull();
+    });
   });
```

`bearBotUltra2LabPhase4UI.test.tsx`:

```diff
@@ -45,2 +45,3 @@ function actionsFor(e: PatternLabEngine) {
     endCycle: vi.fn(() => e.endCycle()),
+    requestExec: vi.fn((x) => { const why = e.execBlock(x); return why ? { ok: false, reason: why } : { ok: true }; }),
     releasePause: vi.fn((s) => e.releasePause(s)),
@@ -126,8 +127,28 @@ describe('selo e troca de modo', () => {
 describe('automático', () => {
-  it('mostra o status "Aguardando padrão validado" e o seletor Auto/Manual grava exec', () => {
+  it('mostra o status "Aguardando padrão validado" e o seletor Auto/Manual pede a troca', () => {
     const e = engineWith({ exec: 'auto' });
-    const { updateConfig } = setup(e);
+    const { actions, updateConfig } = setup(e);
     expect(screen.getByTestId('exec-status').textContent).toBe('Aguardando padrão validado');
     fireEvent.change(screen.getByLabelText('Execução'), { target: { value: 'manual' } });
-    expect(updateConfig).toHaveBeenCalledWith({ exec: 'manual' });
+    expect(actions.spy.requestExec).toHaveBeenCalledWith('manual');
+    expect(updateConfig).not.toHaveBeenCalled();
+  });
+
+  it('com ciclo aberto a troca Auto/Manual é recusada e o motivo aparece (R11)', () => {
+    const e = engineWith();
+    e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' });
+    let ep = 30_000;
+    [L, L, L, L, L].forEach(d => { (e as any).tickClock(); e.onTick({ sym: SYM, epoch: ep++, digit: d }); });
+    setup(e);
+    fireEvent.change(screen.getByLabelText('Execução'), { target: { value: 'auto' } });
+    expect(screen.getByRole('alert').textContent).toMatch(/Ciclo em andamento/);
+  });
+
+  it('REAL desligado pelo sistema mostra o motivo (R01, R08)', () => {
+    const e = engineWith();
+    e.requestMode('REAL');
+    e.revokeReal('A conta mudou: confirme o REAL de novo nesta conta.');
+    setup(e);
+    expect(screen.getByTestId('exec-revoked').textContent).toMatch(/A conta mudou/);
+    expect(screen.getByTestId('mode-badge').textContent).toMatch(/PAPEL/);
   });
@@ -204,3 +225,3 @@ describe('manual em REAL com padrão não validado', () => {
     expect(actions.spy.selectManual).toHaveBeenCalledTimes(2);
-    expect(actions.spy.selectManual.mock.calls[1][1]).toEqual({ confirmUnvalidated: true });
+    expect(actions.spy.selectManual.mock.calls[1][1]).toEqual({ mode: 'REAL', confirmUnvalidated: true });
   });
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labDigitCards src/__tests__/bearBotUltra2LabPhase4UI`. Esperado: FAIL; em REAL a tabela ainda mostra "Operar em papel".

- [x] **Passo 3: implementar.** `DigitPatternTable.tsx`:

```diff
@@ -3,3 +3,3 @@
 import { contractLabel } from '../../../../services/patternLab/contracts';
-import type { DigitSymView, PaperView, VirtualLossItem } from '../../../../services/patternLab/PatternLabEngine';
+import { DIGIT_REAL_NEEDS_APPROVED, type DigitSymView, type PaperView, type VirtualLossItem } from '../../../../services/patternLab/PatternLabEngine';
 import HelpTip from '../../../components/HelpTip';
@@ -14,2 +14,6 @@ interface Props {
   vlOn: boolean;
+  /** Modo vigente: o texto do botão diz onde a próxima formação vai operar. */
+  mode: 'PAPEL' | 'REAL';
+  /** Ids que podem operar no REAL (APROVADO com margem validada > 0). */
+  approved: Set<string>;
   onOperate(key: string, pattern: string): void;
@@ -21,5 +25,6 @@ const tone = (n: number | null) => (n === null ? 'text-[#8593aa]' : n > 0 ? 'tex
 /** Padrões de dígito do livro de uma volatilidade (spec dígitos 6). */
-export default function DigitPatternTable({ sym, digit, paper, vlItems, vlOn, onOperate }: Props) {
+export default function DigitPatternTable({ sym, digit, paper, vlItems, vlOn, mode, approved, onOperate }: Props) {
   if (!digit.patterns.length) return <p className="text-xs text-[#8593aa]">{digit.reason}</p>;
   const sel = paper.selection;
+  const verb = mode === 'REAL' ? 'Operar em real' : 'Operar em papel';
   const paperBy = new Map(paper.byPattern.filter(p => p.sym === sym).map(p => [`${p.key}|${p.pattern}`, p]));
@@ -48,2 +53,3 @@ export default function DigitPatternTable({ sym, digit, paper, vlItems, vlOn, on
             const vl = vlBy.get(`${r.key}|${r.seq}`);
+            const barred = mode === 'REAL' && !approved.has(r.id);
             return (
@@ -52,5 +58,6 @@ export default function DigitPatternTable({ sym, digit, paper, vlItems, vlOn, on
                   {operating ? <span className="text-[10px] font-bold text-green-300">● operando</span> : (
-                    <button type="button" aria-label={`Operar em papel ${contractLabel(r.key)} ${r.seq}`} onClick={() => onOperate(r.key, r.seq)}
-                      className="text-[10px] px-2 py-0.5 rounded border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60 hover:text-[#eef2f8]">
-                      Operar em papel
+                    <button type="button" aria-label={`${barred ? 'Não aprovada para o real:' : verb} ${contractLabel(r.key)} ${r.seq}`}
+                      disabled={barred} title={barred ? DIGIT_REAL_NEEDS_APPROVED : undefined} onClick={() => onOperate(r.key, r.seq)}
+                      className="text-[10px] px-2 py-0.5 rounded border border-[#2e3a52] text-[#c3ccdb] enabled:hover:border-indigo-500/60 enabled:hover:text-[#eef2f8] disabled:opacity-50">
+                      {barred ? 'Não aprovada' : verb}
                     </button>
```

`VolatilityCard.tsx`:

```diff
@@ -85,2 +85,4 @@ export default function VolatilityCard({ sym, name, view, config, paper, actions
   const real = mode === 'REAL';
+  /** Aprovados com margem validada > 0: os únicos que a sequência de dígito pode operar no REAL. */
+  const approvedIds = new Set((generated ?? []).filter(g => g.status === 'aprovado' && (g.validatedMargin ?? 0) > 0).map(g => g.id));
   /** Padrão não validado no REAL: espera a confirmação do usuário (Fase 4). */
@@ -88,3 +90,4 @@ export default function VolatilityCard({ sym, name, view, config, paper, actions
   const operate = (key: string, pattern: string, confirmUnvalidated = false) => {
-    const r = actions.selectManual({ sym, key, pattern }, confirmUnvalidated ? { confirmUnvalidated: true } : undefined);
+    // `mode` é o que o botão dizia: se o modo mudou desde o último desenho, o engine recusa
+    const r = actions.selectManual({ sym, key, pattern }, { mode, ...(confirmUnvalidated ? { confirmUnvalidated: true } : {}) });
     if (!r.ok && 'needsConfirm' in r && r.needsConfirm) { setConfirm({ key, pattern, reason: r.reason }); setError(null); return; }
@@ -181,3 +184,3 @@ export default function VolatilityCard({ sym, name, view, config, paper, actions
           {digit ? (
-            <DigitPatternTable sym={sym} digit={digit} paper={paper} vlItems={vlItems} vlOn={config.vlOn} onOperate={(key, pattern) => operate(key, pattern)} />
+            <DigitPatternTable sym={sym} digit={digit} paper={paper} mode={mode} approved={approvedIds} vlItems={vlItems} vlOn={config.vlOn} onOperate={(key, pattern) => operate(key, pattern)} />
           ) : (<>
```

`ExecPanel.tsx`:

```diff
@@ -105,2 +105,5 @@ export default function ExecPanel({ config, updateConfig, exec, actions }: Props
       )}
+      {exec.revoked && (
+        <p data-testid="exec-revoked" role="alert" className="text-[11px] text-yellow-300 bg-yellow-500/10 border border-yellow-500/30 rounded px-2 py-1">{exec.revoked}</p>
+      )}
       {exec.pendingMode && (
@@ -118,3 +121,3 @@ export default function ExecPanel({ config, updateConfig, exec, actions }: Props
         <span>Execução</span>
-        <select aria-label="Execução" value={config.exec} onChange={(e) => updateConfig({ exec: e.target.value as LabConfig['exec'] })} className={SELECT}>
+        <select aria-label="Execução" value={config.exec} onChange={(e) => { const r = actions.requestExec(e.target.value as LabConfig['exec']); setNotice('reason' in r ? r.reason : null); }} className={SELECT}>
           <option value="manual">Manual</option>
```

`PatternLabPanel.tsx`:

```diff
@@ -44,2 +44,3 @@ const NO_ACTIONS: LabActions = {
   requestAnalysisMode: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
+  requestExec: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
   analyzeDigitsNow: () => {},
@@ -56,2 +57,4 @@ const NO_ACTIONS: LabActions = {
   requestMode: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
+  revokeReal: () => {},
+  realLimits: () => null,
   endCycle: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
```

- [x] **Passo 4: ver passar.** Run: `npx vitest run src/__tests__/lab src/__tests__/bearBotUltra2Lab` e `npx tsc --noEmit`. Esperado: PASS e nenhum erro em `src/`.

- [x] **Passo 5: commit**

```bash
git add "src/app/(withSidebar)/laboratorio-wl/components" src/__tests__/labDigitCards.test.tsx src/__tests__/bearBotUltra2LabPhase4UI.test.tsx
git commit -m "fix(laboratorio-wl): botão de Dígitos diz o modo e barra sequência não aprovada"
```

---

### Tarefa 6: documentação e verificação

**Arquivos:** `docs/doc_laboratorio_wl/GUIA_LABORATORIO_WL.md`, `docs/doc_laboratorio_wl/README.md`, `docs/RELIABILITY.md`, `docs/exec-plans/tech-debt-tracker.md`, este plano.

- [x] **Passo 1: guia, seção 4.4 "REAL".**
  - Item 1: o REAL também exige HTTPS ou `localhost` (trava exclusiva do navegador).
  - Item 5: trocar ou desconectar a conta desliga o REAL; a ordem aberta liquida, o gale não continua e é preciso confirmar de novo.
  - Novo item: a cada ordem, inclusive no gale, o laboratório confere a aprovação e a margem. Automático e Dígitos que deixam de ser APROVADO com margem > 0 encerram o ciclo e mostram o motivo.
  - "Automático": a troca manual × automático é recusada com ciclo aberto.
- [x] **Passo 2: guia, seção 5.3 e 5.4.** O botão mostra "Operar em real" no REAL e "Não aprovada" nas sequências que não podem operar.
- [x] **Passo 3: `RELIABILITY.md`.** Reescrever o item da trava: quem decide é a Web Locks API (`services/realLease.ts`; laboratório exclusivo, clássico compartilhado); o `tradingLock` só informa quem opera; sem Web Locks o REAL do laboratório não liga.
- [x] **Passo 4: dívida.** No item 49, tirar o trecho do `pnlToday` com throttle (pago aqui).
- [x] **Passo 5: verificação completa**

Run: `npm test`, `npm run lint`, `npx tsc --noEmit`
Esperado: tudo verde; lint com 0 erros. Testes de tempo que falharem sob carga têm de passar sozinhos; anotar no log.

- [x] **Passo 6: commit** `docs(laboratorio-wl): autorização por ordem e trava exclusiva do REAL`.

O gate em conta virtual fica no [plano de conformidade](../active/2026-12-15-lab-conformidade-homologacao.md), junto com os demais.

## Riscos

| Risco | Mitigação |
|---|---|
| Payout que oscila em torno do empate encerra ciclos de gale em andamento | É o que a revisão pede (margem positiva em cada ordem). O motivo aparece na tela; medir a frequência no gate |
| Página servida por HTTP fora de `localhost` fica sem REAL no laboratório | Mensagem explícita. O clássico não muda |
| A primeira ordem do clássico espera a posse (milissegundos) | Só quando ele ainda não a tem; o robô ligado já a segura |
| Login legado (token sem `oauth:`) não informa a conta do socket | `getTradingAccountId` cai na conta da sessão, como hoje |

## Log de progresso

| Data | Tarefa | Nota |
|---|---|---|
| 2026-12-15 | — | Plano escrito a partir da revisão. R01, R02, R04 e R11 reproduzidos em teste. Protótipo das 5 tarefas: suíte do laboratório e do clássico verde, `tsc` limpo. |
| 2026-12-15 | 1 a 6 | Implementadas nos commits `5df923b` a `7e4cb32`. O `RealLease` do plano tinha uma corrida (o fim do pedido antigo apagava a posse nova), corrigida com teste. Acrescentado `classicLease.test.tsx`: o plano não testava o lado do clássico. |
| 2026-12-15 | Revisão | Codex (`gpt-6.3-astra`, esforço médio) achou 7 problemas. Corrigidos com teste: compra do clássico depois de sair da página; compra na fila da conexão sem posse; posse presa depois de compra recusada; resultado tardio retomando o gale depois de trocar manual × automático; REAL pendente perdido com o canal fora do ar; ZERAR PAPEL deixando o REAL pendente. O sétimo está nas decisões. Suíte 1.891/1.891, lint com 0 erros. |

## Log de decisões

| Data | Decisão |
|---|---|
| 2026-12-15 | Troca de conta **encerra** o ciclo REAL. A troca pedida pelo usuário ("Voltar ao papel" com ordem aberta) segue a regra antiga: vale no fim do ciclo (item 13). |
| 2026-12-15 | W/L manual: o ciclo já aberto com confirmação segue até o fim. O alcance dessa exceção é o R15, no plano de conformidade. |
| 2026-12-15 | Web Locks com modo `shared` no clássico, para não proibir duas abas dele, que hoje funcionam. |
| 2026-12-15 | Identidade da conta pelo `acct`, e só quando o socket de trading aberto é dela: a conta da tela chega depois da troca do socket. |
| 2026-12-15 | Trocar de conta com a ordem aberta fecha o socket da conta anterior e o resultado pode não chegar. Nenhuma ordem nova sai, mas a perda fica fora do stop até a conferência por conta do [plano de persistência](../active/2026-12-15-lab-persistencia-real.md). É mais um motivo para não usar dinheiro antes dele. |
| 2026-12-15 | `DerivService.send` aceita `stillValid`: a compra do clássico que esperou a conexão na fila é conferida de novo antes de sair. A fila em si não mudou. |
