# Laboratório W/L: conformidade com a spec e homologação — exec-plan

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: superpowers:subagent-driven-development (recomendada) ou superpowers:executing-plans, tarefa por tarefa. Os passos usam checkbox (`- [ ]`). **TDD sempre** nas tarefas de código.

**Objetivo:** fechar os itens de conformidade da revisão e reunir num só roteiro os gates manuais que faltam em todos os planos do laboratório.

**Arquitetura:** correções pontuais no engine, no analisador de dígitos e na tela; nenhuma peça nova. A homologação roda só em conta virtual.

**Tecnologia:** Next.js 16, React 19, TypeScript, vitest (jsdom).

**Spec:** [REVISAO_LABORATORIO_WL.md](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md), itens **R12 a R18** e "Validação e ordem proposta para o PR"; [LABORATORIO_PADROES.md](../../doc_laboratorio_wl/LABORATORIO_PADROES.md), itens 5.3, 5.4, 7, 12, 13 e 19.

**Estado:** Tarefas 1 a 7 concluídas em 2026-12-16, com três rodadas de revisão do Codex aplicadas (a última em 2026-12-17). Da Tarefa 8 foi feito o que não exige conta (ver "Homologação" no log); falta o resto, com uma pessoa em conta virtual; C1 e C2 seguem sobre as premissas, à espera do cliente. Os diffs abaixo são os do plano; o que mudou na execução está nos logs. **Dependia de** [execução REAL](../completed/2026-12-15-lab-execucao-real.md) e [persistência](../completed/2026-12-15-lab-persistencia-real.md). As Tarefas 3 e 4 partem de duas decisões de produto (abaixo).

## Decisões de produto (confirmar com o cliente)

| # | Pergunta | Premissa até a resposta |
|---|---|---|
| C1 (R15) | A confirmação do item 12 ("operar real com padrão não validado") vale para quais padrões W/L? Os itens 5.3 e 5.4 proíbem pular a prova dos gerados e operar real abaixo do empate, mesmo fixado. | Vale para padrão da janela e manual que ainda não provou nada. **Não vale** para gerado sem aprovação nem para padrão EM QUEDA, SUSPENSO ou REPROVADO. Padrão que é manual e gerado ao mesmo tempo segue a origem com que entrou no livro. A confirmação nunca muda o status. Tarefa 3. |
| C2 (R14) | "Mesmo tick" (item 13), na disputa entre volatilidades, é a mesma mensagem ou o mesmo epoch? | A mesma **mensagem**. Cada volatilidade manda a sua, em momentos diferentes; esperar as outras atrasaria um contrato de 1 tick. A maior margem decide entre os padrões do mesmo mercado. Tarefa 4: teste e guia. |

Se a resposta de C1 for diferente, muda só `confirmBlock`. Se C2 for "mesmo epoch", abrir plano próprio: exige prazo de espera e medição do atraso.

## Restrições globais

- `services/patternLab/` e `services/digitLab/` continuam puros.
- O custo (item 9B) continua com a taxa **teórica**: R16 muda rótulos, não contas.
- Homologação só em conta **virtual** da Deriv. Quem confirma o REAL e troca de conta é uma pessoa.
- Dados locais são preservados: `prisma/dev.db`, IndexedDB e `localStorage` não são apagados por nenhum passo.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push, sem merge.

## Foco da revisão

1. Resposta do worker que chega **durante** o `store.clear()`: hoje ela repõe a análise apagada, porque `dataGen` só muda depois do `await`. Reproduzido (Tarefa 1).
2. Payout que aparece depois da carga: o ranking tem de ser refeito sem esperar tick (Tarefa 1).
3. Desligar o laboratório não pode derrubar ticks que outro módulo usa (Tarefa 2).
4. Aprovado que cai com o ciclo de gale aberto, no manual (Tarefa 3).
5. `git pull` do merge apaga o `prisma/dev.db` local de quem o tinha versionado (Tarefa 7).

## Como este plano foi preparado

Os diffs saíram de um protótipo aplicado sobre os outros três planos, com a suíte inteira verde (menos os dois testes de docs que já falhavam) e `tsc` limpo. Nada está no código. Aplique pelo conteúdo, não pelo número da linha.

---

### Tarefa 1: análise de dígitos não mostra dado apagado nem espera tick (R12)

**Arquivos:** modificar `src/app/services/digitLab/DigitLabAnalyzer.ts`, `src/app/services/patternLab/PatternLabEngine.ts`; testes `labEngineDigitsWorker.test.ts`, `labEngineGenerated.test.ts`.

**Interfaces:**
- Produz: `DigitLabAnalyzer.configure(settings): boolean` (mudou?) e `forget(sym?: string): void`.

- [x] **Passo 1: testes falhando.** `labEngineDigitsWorker.test.ts`:

```diff
@@ -24,4 +24,4 @@ function make(async = true) {
   );
+  e.setPayout(SYM, KEY, 0.2); // antes da carga: ela já pede a análise, com o payout
   e.seed(SYM, Array.from({ length: 300 }, () => BLOCK).flat().map(d => ({ sym: SYM, epoch: epoch++, digit: d })));
-  e.setPayout(SYM, KEY, 0.2);
   return e;
@@ -34,4 +34,43 @@ beforeEach(() => { h.calls = []; });
 
+describe('análise de dígitos sem tick novo (R12)', () => {
+  const cfg = { ...DEFAULT_LAB_CONFIG, labOn: true, digitMinCycles: 1, contracts: [{ id: 'c1', kind: 'over' as const, digit: 1, enabled: true }] };
+  const ticks = () => Array.from({ length: 300 }, () => BLOCK).flat().map((digit, i) => ({ sym: SYM, epoch: i + 1, digit }));
+  const d = (e: PatternLabEngine) => e.getView().digits[SYM];
+
+  it('a carga do histórico já analisa; LIMPAR apaga a análise da tela', async () => {
+    const e = new PatternLabEngine(cfg, { store: memoryTickStore(), now: () => 0, seed: 1 });
+    e.seed(SYM, ticks());
+    e.setPayout(SYM, KEY, 0.2);
+    expect(d(e).ticks).toBe(1200);
+    expect(d(e).patterns).toHaveLength(4);
+    await e.clearData({ sym: SYM });
+    expect(d(e)).toMatchObject({ ticks: 0, patterns: [], reason: 'Aguardando a primeira análise.' });
+  });
+
+  it('parâmetro novo recalcula na hora', () => {
+    const e = new PatternLabEngine(cfg, { store: memoryTickStore(), now: () => 0, seed: 1 });
+    e.seed(SYM, ticks());
+    e.setPayout(SYM, KEY, 0.2);
+    const before = d(e).neededTicks;
+    e.updateConfig({ digitMinCycles: 5 });
+    expect(d(e).neededTicks).toBe(before * 5);
+  });
+
+  it.each(['durante', 'depois'])('resposta atrasada do worker, %s do store.clear, não restaura os dados apagados', async (when) => {
+    const jobs: ((v: DigitLabView) => void)[] = [];
+    let cleared!: () => void;
+    const store = { ...memoryTickStore(), clear: () => new Promise<void>(r => { cleared = r; }) };
+    const e = new PatternLabEngine(cfg, { store, now: () => 0, seed: 1, digitCompute: () => new Promise(r => { jobs.push(r); }) });
+    e.seed(SYM, ticks());
+    const stale: DigitLabView = { sym: SYM, ticks: 1200, rows: [], periodTicks: [400, 400, 400], payouts: {}, payoutSource: 'real', galeMult: 2.1, maxGales: 2, neededTicks: 1300, reason: null };
+    const done = e.clearData({ sym: SYM });
+    if (when === 'durante') { jobs[0]?.(stale); await flush(); }
+    cleared(); await done;
+    if (when === 'depois') { jobs[0]?.(stale); await flush(); }
+    expect(d(e).ticks).toBe(0);
+  });
+});
+
 describe('engine — análise de dígitos no worker (dívida 46)', () => {
-  it('o tick só envia o job; os candidatos entram quando o resultado chega, e a tela é avisada', async () => {
+  it('a carga só envia o job; os candidatos entram quando o resultado chega, e a tela é avisada', async () => {
     const e = make();
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labEngineDigitsWorker.test.ts`. Esperado: FAIL; depois do LIMPAR, `ticks` continua 1200.

- [x] **Passo 3: implementar.** `DigitLabAnalyzer.ts`:

```diff
@@ -112,4 +112,4 @@ export class DigitLabAnalyzer {
 
-  /** Parâmetros novos; iguais aos atuais não descartam o cache (o hook chama a cada leitura). */
-  configure(settings: DigitLabSettings): void {
+  /** Parâmetros novos; devolve se mudaram. Iguais aos atuais não descartam o cache. */
+  configure(settings: DigitLabSettings): boolean {
     const p = this.settings;
@@ -120,2 +120,9 @@ export class DigitLabAnalyzer {
     if (!same) this.version++;
+    return !same;
+  }
+
+  /** LIMPAR: esquece o resultado da volatilidade (ou de todas) e descarta o job em andamento. */
+  forget(sym?: string): void {
+    if (sym === undefined) { this.cache.clear(); this.pending.clear(); this.rerun.clear(); return; }
+    this.cache.delete(sym); this.pending.delete(sym); this.rerun.delete(sym);
   }
@@ -144,3 +151,4 @@ export class DigitLabAnalyzer {
   commit(job: DigitJob, view: DigitLabView): boolean {
-    if (this.pending.get(job.sym) === job) this.pending.delete(job.sym);
+    if (this.pending.get(job.sym) !== job) return false; // LIMPAR no meio: o resultado é de dados apagados
+    this.pending.delete(job.sym);
     if (job.version !== this.version) return false;
```

`PatternLabEngine.ts`:

```diff
@@ -180,3 +182,4 @@ export class PatternLabEngine {
     this.vl.configure(vlConfigOf(this.cfg));
-    this.digitAnalyzer.configure(digitSettingsOf(this.cfg));
+    const digitsStale = this.digitAnalyzer.configure(digitSettingsOf(this.cfg));
+    if (digitsStale) this.digitViews = {};
     // o modo que opera mudou: a seleção manual da outra família não pode mais operar (sem ciclo aberto)
@@ -210,2 +213,3 @@ export class PatternLabEngine {
     }
+    if (digitsStale) for (const sym of Object.keys(this.history)) this.runDigits(sym); // sem esperar o próximo tick
     this.notify();
@@ -220,2 +224,3 @@ export class PatternLabEngine {
   setPayout(sym: string, key: string, ratio: number | null): void {
+    const had = this.getPayout(sym, key) !== null;
     (this.payouts[sym] ??= {})[key] = ratio !== null && Number.isFinite(ratio) && ratio > 0 ? ratio : null;
@@ -223,2 +228,4 @@ export class PatternLabEngine {
     this.bump(sym);
+    // payout que apareceu ou sumiu muda o ranking inteiro; a oscilação da cotação espera o próximo recálculo
+    if (had !== (this.getPayout(sym, key) !== null) && this.getHistorySize(sym)) this.runDigits(sym, true);
     this.notify();
@@ -248,2 +255,3 @@ export class PatternLabEngine {
     this.bump(sym);
+    if (sorted.length) this.runDigits(sym);
     this.notify();
@@ -527,3 +537,7 @@ export class PatternLabEngine {
     const dropTicks = !key;
+    // antes de qualquer await: rodada ou worker que voltar durante o `store.clear` é de dados apagados
+    this.dataGen++;
     if (dropTicks) {
+      this.digitAnalyzer.forget(sym);
+      if (sym) delete this.digitViews[sym]; else this.digitViews = {};
       const targets = sym ? [sym] : Object.keys(this.history);
@@ -538,3 +552,2 @@ export class PatternLabEngine {
     }
-    this.dataGen++;
     if (!key) {
```

- [x] **Passo 4: dois testes supunham livro vazio logo após a carga.** Agora a carga já indica sequências de dígito. Em `labEngineGenerated.test.ts`, olhar só os W/L:

```diff
@@ -40,2 +40,5 @@ const pat = (e: PatternLabEngine, id = ID) => e.getView().generated.patterns.fin
 
+/** Padrões W/L do livro: a carga do histórico também indica sequências de dígito. */
+const wl = (e: PatternLabEngine) => e.getView().generated.patterns.filter(p => p.origin !== 'digitos');
+
 describe('engine — descoberta e candidatos', () => {
@@ -57,3 +60,3 @@ describe('engine — descoberta e candidatos', () => {
     await e.generateNow();
-    expect(e.getView().generated.patterns).toHaveLength(0);
+    expect(wl(e)).toHaveLength(0);
     expect(e.getView().generated.round).not.toBeNull();
@@ -206,5 +209,5 @@ describe('engine — ações e persistência', () => {
     ] }));
-    expect(m.e.getView().generated.patterns).toHaveLength(3);
+    expect(wl(m.e)).toHaveLength(3);
     await m.e.clearData({ key: 'over:1' });
-    expect(m.e.getView().generated.patterns.map(p => p.id)).toEqual([patternId(SYM, 'under:7', 'LLLL')]);
+    expect(wl(m.e).map(p => p.id)).toEqual([patternId(SYM, 'under:7', 'LLLL')]);
     expect(m.e.getDigits(SYM).length).toBe(5000);
```

- [x] **Passo 5: ver passar.** Run: `npx vitest run src/__tests__/lab src/__tests__/digitLab`. Esperado: PASS.

- [x] **Passo 6: commit** `fix(laboratorio-wl): LIMPAR, carga e parâmetros refazem a análise de dígitos na hora`.

---

### Tarefa 2: laboratório desligado não pede ticks (R13)

**Arquivos:** modificar `src/app/hooks/useLabMarketFeed.ts`, `LaboratorioWL.tsx`; testes `labMarketFeed.test.ts`, `labStandalone.test.tsx`.

**Interfaces:**
- Produz: `useLabTicks(active: boolean): void`. `useLabMarketFeed()` fica só com conexão e conta.

- [x] **Passo 1: testes falhando.** `labMarketFeed.test.ts`:

```diff
@@ -22,3 +22,3 @@ vi.mock('../app/services/DerivService', () => ({ DerivService: { getInstance: ()
 
-import { useLabMarketFeed } from '../app/hooks/useLabMarketFeed';
+import { useLabMarketFeed, useLabTicks } from '../app/hooks/useLabMarketFeed';
 import { MARKETS } from '../app/services/derivMarkets';
@@ -36,5 +36,4 @@ afterEach(cleanup);
 describe('useLabMarketFeed', () => {
-  it('assina os ticks de todos os mercados quando o canal público conecta', () => {
+  it('acompanha a conexão do canal público sem assinar nada', () => {
     const { result } = renderHook(() => useLabMarketFeed());
-    expect(fake.subscribe).not.toHaveBeenCalled();
     expect(result.current.connected).toBe(false);
@@ -43,8 +42,11 @@ describe('useLabMarketFeed', () => {
     expect(result.current.connected).toBe(true);
-    expect(fake.subscribe.mock.calls.map(c => c[0])).toEqual(MARKETS.map(m => ({ ticks: m.sym })));
+    expect(fake.subscribe).not.toHaveBeenCalled();
   });
 
-  it('já conectado na montagem: assina sem esperar evento', () => {
-    fake.isMarketConnected = true;
-    renderHook(() => useLabMarketFeed());
+  it('useLabTicks: desligado não assina; ligado assina os sete mercados uma vez', () => {
+    const { rerender } = renderHook((on: boolean) => useLabTicks(on), { initialProps: false });
+    expect(fake.subscribe).not.toHaveBeenCalled();
+    rerender(true);
+    expect(fake.subscribe.mock.calls.map(c => c[0])).toEqual(MARKETS.map(m => ({ ticks: m.sym })));
+    rerender(true);
     expect(fake.subscribe).toHaveBeenCalledTimes(MARKETS.length);
```

`labStandalone.test.tsx`:

```diff
@@ -14,2 +14,3 @@ const ACC = { activeToken: 'a', tokens: [{ token: 'a', is_virtual: false }] };
 const labHook = vi.fn();
+const ticksHook = vi.fn();
 vi.mock('../app/hooks/useBearPatternLab', () => ({
@@ -19,2 +20,3 @@ vi.mock('../app/hooks/useLabMarketFeed', () => ({
   useLabMarketFeed: () => ({ connected: true, hasAccount: true, accountInfo: ACC }),
+  useLabTicks: (active: boolean) => ticksHook(active),
 }));
@@ -65,2 +67,12 @@ describe('página do laboratório fora do Ultra 2', () => {
 
+  it('com o laboratório desligado não pede os ticks dos mercados (item 19)', () => {
+    const e = engine();
+    labHook.mockReturnValue({ config: { ...e.getConfig(), labOn: false }, updateConfig: vi.fn(), view: null, status: READY, getRngHealth: () => null, actions: {} });
+    render(<LaboratorioWL />);
+    expect(ticksHook).toHaveBeenLastCalledWith(false);
+    cleanup();
+    mountWith(e);
+    expect(ticksHook).toHaveBeenLastCalledWith(true);
+  });
+
   it('"Operar no real" fica habilitado', () => {
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labMarketFeed src/__tests__/labStandalone`. Esperado: FAIL.

- [x] **Passo 3: implementar.** `useLabMarketFeed.ts`:

```diff
@@ -7,6 +7,4 @@ import { MARKETS } from '../services/derivMarkets';
 /**
- * Fonte de ticks e de conta do laboratório na página própria (`/laboratorio-wl`).
- * No Ultra 2 quem assina os ticks de todos os mercados e acompanha a conta é o `useBearBot2`;
- * fora dele o laboratório faz isso sozinho. `DerivService.subscribe` ignora assinatura repetida
- * e reassina os mercados na reconexão.
+ * Conexão e conta do laboratório na página própria (`/laboratorio-wl`). No Ultra 2 quem faz isso, e
+ * assina os ticks, é o `useBearBot2`. Os ticks daqui são do `useLabTicks`.
  */
@@ -31,4 +29,10 @@ export function useLabMarketFeed(): { connected: boolean; hasAccount: boolean; a
 
+  const hasAccount = !!accountInfo?.tokens?.find((t: any) => t.token === accountInfo.activeToken);
+  return { connected, hasAccount, accountInfo };
+}
+
+/** Assina os ticks dos sete mercados só com o laboratório ligado (item 19). Ao sair não desassina: outros módulos usam. */
+export function useLabTicks(active: boolean): void {
   useEffect(() => {
-    if (!connected) return;
+    if (!active) return;
     const deriv = DerivService.getInstance();
@@ -36,6 +40,3 @@ export function useLabMarketFeed(): { connected: boolean; hasAccount: boolean; a
     MARKETS.forEach(m => { deriv.subscribe({ ticks: m.sym }).catch(() => {}); });
-  }, [connected]);
-
-  const hasAccount = !!accountInfo?.tokens?.find((t: any) => t.token === accountInfo.activeToken);
-  return { connected, hasAccount, accountInfo };
+  }, [active]);
 }
```

`LaboratorioWL.tsx`:

```diff
@@ -3,3 +3,3 @@
 import { useBearPatternLab } from '../../hooks/useBearPatternLab';
-import { useLabMarketFeed } from '../../hooks/useLabMarketFeed';
+import { useLabMarketFeed, useLabTicks } from '../../hooks/useLabMarketFeed';
 import { useLabRealExecution } from '../../hooks/useLabRealExecution';
@@ -13,4 +13,5 @@ import PatternLabPanel from './components/PatternLabPanel';
 export default function LaboratorioWL() {
-  const { hasAccount, accountInfo } = useLabMarketFeed();
+  const { connected, hasAccount, accountInfo } = useLabMarketFeed();
   const lab = useBearPatternLab({ hasAccount });
+  useLabTicks(connected && lab.config.labOn);
   // Som de resultado igual ao do Bear Bot Ultra 2, no papel e no REAL próprio.
```

- [x] **Passo 4: ver passar.** Mesmo comando. Esperado: PASS.

- [x] **Passo 5: commit** `fix(laboratorio-wl): ticks dos mercados só com o laboratório ligado`.

---

### Tarefa 3: a confirmação do item 12 não pula a prova (R15, decisão C1)

**Arquivos:** modificar `src/app/services/patternLab/PatternLabEngine.ts`; teste `src/__tests__/labEngineExec.test.ts`.

**Interfaces:**
- Produz: constantes `GENERATED_REAL_NEEDS_APPROVED` e `FALLEN_REAL_BLOCKED`.

- [x] **Passo 1: testes falhando**

```diff
@@ -1,3 +1,3 @@
 import { describe, it, expect, vi } from 'vitest';
-import { PatternLabEngine, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
+import { PatternLabEngine, FALLEN_REAL_BLOCKED, GENERATED_REAL_NEEDS_APPROVED, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
 import { memoryTickStore } from '../app/services/patternLab/tickStore';
@@ -30,3 +30,3 @@ function bridge(over: Partial<RealBridge> = {}) {
 
-function make(over: Partial<LabConfig> = {}, status: LabStatus = 'aprovado') {
+function make(over: Partial<LabConfig> = {}, status: LabStatus = 'aprovado', origin: 'gerado' | 'manual' = 'gerado') {
   epoch = 100000;
@@ -39,3 +39,3 @@ function make(over: Partial<LabConfig> = {}, status: LabStatus = 'aprovado') {
   e.setPayout(SYM, KEY, 0.2);
-  e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: PAT }] }));
+  e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: PAT, origin }] }));
   const book = (e as unknown as { book: { get(id: string): any } }).book;
@@ -309,3 +309,3 @@ describe('revisão da Fase 4 — real', () => {
   it('I1: manual em PAPEL com padrão sem validação; trocar para REAL pede a confirmação do item 12', () => {
-    const e = make({ exec: 'manual' }, 'candidato');
+    const e = make({ exec: 'manual' }, 'candidato', 'manual');
     const b = bridge();
@@ -322,4 +322,4 @@ describe('revisão da Fase 4 — real', () => {
 
-  it('I1: manual REAL com aprovado que cai para EM QUEDA não entra sem nova confirmação', () => {
-    const e = make({ exec: 'manual' }, 'aprovado');
+  it.each(['manual', 'gerado'] as const)('R15: aprovado (%s) que cai para EM QUEDA para de operar no REAL, sem confirmação possível', (origin) => {
+    const e = make({ exec: 'manual' }, 'aprovado', origin);
     const b = bridge();
@@ -331,7 +331,32 @@ describe('revisão da Fase 4 — real', () => {
     expect(b.fired).toHaveLength(0);
-    expect(view(e).exec.gateReason).toMatch(/confirm/i);
-    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT })).toMatchObject({ ok: false, needsConfirm: true });
-    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: true });
+    const reason = origin === 'gerado' ? GENERATED_REAL_NEEDS_APPROVED : FALLEN_REAL_BLOCKED;
+    expect(view(e).exec.gateReason).toBe(reason);
+    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: false, reason });
     feed(e, [W, ...LLLL]);
-    expect(b.fired).toHaveLength(1);
+    expect(b.fired).toHaveLength(0);
+  });
+
+  it.each([
+    ['gerado em prova', 'em_prova', 'gerado', GENERATED_REAL_NEEDS_APPROVED],
+    ['gerado candidato', 'candidato', 'gerado', GENERATED_REAL_NEEDS_APPROVED],
+    ['manual suspenso', 'suspenso', 'manual', FALLEN_REAL_BLOCKED],
+  ] as const)('R15: %s não aceita confirmação, nem ao travar nem ao ligar o REAL', (_n, status, origin, reason) => {
+    const e = make({ exec: 'manual' }, status, origin);
+    e.setRealBridge(bridge());
+    e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
+    expect(e.requestMode('REAL', { confirmUnvalidated: true })).toEqual({ ok: false, reason });
+    e.clearManual();
+    e.requestMode('REAL');
+    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: false, reason });
+  });
+
+  it('R15: fixado em queda continua barrado (5.4) e a confirmação do manual em prova não muda o status', () => {
+    const e = make({ exec: 'manual' }, 'em_queda', 'manual');
+    e.pinPattern(ID, true);
+    e.setRealBridge(bridge());
+    e.requestMode('REAL');
+    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: false, reason: FALLEN_REAL_BLOCKED });
+    book(e).get(ID).status = 'em_prova';
+    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: true });
+    expect(book(e).get(ID).status).toBe('em_prova');
   });
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labEngineExec.test.ts`. Esperado: FAIL; a confirmação ainda libera gerado em prova e padrão em queda.

- [x] **Passo 3: implementar**

```diff
@@ -62,2 +62,4 @@ export const DIGIT_REAL_NEEDS_APPROVED = 'Sequência de dígito no REAL só quan
 export const AUTO_REAL_NEEDS_APPROVED = 'Padrão fora de APROVADO com margem validada positiva: ciclo REAL encerrado.';
+export const GENERATED_REAL_NEEDS_APPROVED = 'Padrão gerado só opera no REAL APROVADO com margem validada positiva: a prova não pode ser pulada.';
+export const FALLEN_REAL_BLOCKED = 'Padrão em queda, suspenso ou reprovado não opera no REAL, nem fixado.';
 export const REAL_ACCOUNT_CHANGED = 'A conta mudou: confirme o REAL de novo nesta conta.';
@@ -380,2 +388,4 @@ export class PatternLabEngine {
     if (this.operator.mode === 'REAL' && !this.realSafe(id)) {
+      const barred = this.confirmBlock(id);
+      if (barred) return { ok: false, reason: barred };
       if (!opts.confirmUnvalidated) return { ok: false, needsConfirm: true, reason: this.unvalidatedText(sel.sym, sel.key, pat) };
@@ -1010,2 +1023,4 @@ export class PatternLabEngine {
     if (this.cfg.exec === 'auto') return AUTO_REAL_NEEDS_APPROVED;
+    const barred = this.confirmBlock(id);
+    if (barred) return barred;
     if (this.operator.galeLevel > 0 || this.realAck === id) return null;
@@ -1014,2 +1029,14 @@ export class PatternLabEngine {
 
+  /**
+   * W/L: por que nem a confirmação do item 12 libera o REAL; null = a confirmação vale. Ela é para o que
+   * nunca passou por prova (janela, manual); gerado não pula a prova (5.3) e padrão abaixo do empate ou
+   * suspenso não opera real, nem fixado (5.4).
+   */
+  private confirmBlock(id: string): string | null {
+    const p = this.book.get(id);
+    if (!p) return null;
+    if (p.origin === 'gerado') return GENERATED_REAL_NEEDS_APPROVED;
+    return p.status === 'em_queda' || p.status === 'suspenso' || p.status === 'reprovado' ? FALLEN_REAL_BLOCKED : null;
+  }
+
   /** Stops do laboratório e PnL REAL do dia lidos na hora (a view atrasa até 250 ms). */
@@ -1079,2 +1106,4 @@ export class PatternLabEngine {
         if (patternFamily(sel.pattern) === 'digits' && !this.realSafe(id)) return { ok: false, reason: DIGIT_REAL_NEEDS_APPROVED };
+        const barred = this.realSafe(id) ? null : this.confirmBlock(id);
+        if (barred) return { ok: false, reason: barred };
         if (!this.realSafe(id) && this.realAck !== id) {
```

- [x] **Passo 4: ver passar.** Run: `npx vitest run src/__tests__/lab src/__tests__/bearBotUltra2Lab`. Esperado: PASS.

- [x] **Passo 5: guia.** Seção 4.4, REAL, item 3: dizer quais padrões aceitam a confirmação. Registrar a resposta do cliente em C1.

- [x] **Passo 6: commit** `fix(laboratorio-wl): confirmação no REAL não pula a prova nem libera padrão em queda`.

---

### Tarefa 4: disputa entre volatilidades documentada (R14, decisão C2)

**Arquivos:** teste `src/__tests__/labRealAuthorization.test.ts`; `docs/doc_laboratorio_wl/GUIA_LABORATORIO_WL.md`.

- [x] **Passo 1: testes que fixam o comportamento atual**

```ts
describe('R14 — disputa entre volatilidades é por mensagem de tick', () => {
  it('dois mercados que formam no mesmo epoch: entra o da primeira mensagem, mesmo com margem menor', () => {
    const t = withBridge({ exec: 'auto' });
    const p = (t.e as unknown as { book: { get(id: string): any } }).book.get(patternId(OTHER, KEY, SEQ));
    Object.assign(p.validation, { wins: 140, losses: 10 }); // margem positiva, menor que a do R_100
    t.e.requestMode('REAL');
    t.feed(SYM, FORM.slice(0, -1));
    t.feed(OTHER, FORM.slice(0, -1));
    const epoch = 1_000_000;
    t.e.onTick({ sym: OTHER, epoch, digit: 7 });
    t.e.onTick({ sym: SYM, epoch, digit: 7 });
    expect(t.fired.map(f => f.sym)).toEqual([OTHER]);
  });

  it('na mesma mensagem, vários contratos do mercado: entra a maior margem', () => {
    const t = withBridge({ exec: 'auto', contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }, { id: 'c2', kind: 'over', digit: 2, enabled: true }] });
    t.e.setPayout(SYM, 'over:2', 0.4);
    t.e.analyzeDigitsNow();
    const p = (t.e as unknown as { book: { get(id: string): any } }).book.get(patternId(SYM, 'over:2', SEQ));
    Object.assign(p, { status: 'aprovado', approval: { at: 0, entries: 150, accuracy: 148 / 150 } });
    Object.assign(p.validation, { entries: 150, wins: 148, losses: 2 });
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    expect(t.fired.map(f => f.key)).toEqual(['over:2']);
  });
});
```

Run: `npx vitest run src/__tests__/labRealAuthorization.test.ts`. Esperado: PASS de primeira; o teste registra a interpretação.

- [x] **Passo 2: guia, seção "Automático".** Acrescentar: "Cada volatilidade manda o seu tick numa mensagem própria. Quando padrões de mercados diferentes se formam quase juntos, entra o da primeira mensagem; a maior margem decide entre os padrões do mesmo mercado."

- [x] **Passo 3: commit** `test(laboratorio-wl): disputa entre volatilidades por mensagem de tick`.

---

### Tarefa 5: cada vantagem diz a sua base (R16)

**Arquivos:** modificar `labHints.ts`, `VolatilityCard.tsx`, `ExecPanel.tsx` (em `src/app/(withSidebar)/laboratorio-wl/components/`); testes `labCardSpec.test.tsx`, `bearBotUltra2LabPhase4UI.test.tsx`.

- [x] **Passo 1: teste falhando**

```diff
@@ -174,2 +174,22 @@ describe('VolatilityCard — itens 10–11 da spec (#40)', () => {
 
+  it('cada tabela diz a base da vantagem, e a conta fecha com ela (R16)', () => {
+    const e = engineWith({ topN: 10 });
+    for (let i = 0; i < 20; i++) e.onTick({ sym: SYM, epoch: 1000 + i, digit: i % 2 ? 0 : 5 }); // taxa medida longe dos 80%
+    addGenerated(e, 'LLLL', 'aprovado', { entries: 150, wins: 142 });
+    const { card } = renderCard(e);
+    const pts = (row: HTMLElement, table: HTMLElement, name: RegExp) => {
+      const i = within(table).getAllByRole('columnheader').findIndex(h => name.test(h.textContent!));
+      return Number(within(row).getAllByRole('cell')[i].textContent!.replace('−', '-').replace(',', '.').replace(/[^\d.-]/g, ''));
+    };
+    const [validated, window_] = within(card).getAllByRole('table');
+    // fora da amostra: 142/150 − 80% teóricos; o usuário reproduz o filtro do automático
+    expect(pts(within(validated).getByTestId('validated-row'), validated, /Vantagem × teórica/)).toBeCloseTo((142 / 150 - 0.8) * 100, 1);
+    // janela: a taxa medida difere da teórica e é a que aparece no topo do card
+    const view = e.getView().syms[SYM];
+    const natural = view.contracts[0].naturalRate;
+    expect(Math.abs(natural - 0.8)).toBeGreaterThan(0.001);
+    const top = buildSymRanking(view, { ...OPTS, topN: 10 }, e.getView().generated.patterns).exploratory[0];
+    expect(pts(within(window_).getAllByTestId('pattern-row')[0], window_, /Vantagem × medida/)).toBeCloseTo((top.stats.rawAccuracy - natural) * 100, 1);
+  });
+
   it('a tabela tem a coluna "Prova (LLR / entradas)"', () => {
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/labCardSpec.test.tsx`. Esperado: FAIL, coluna não encontrada.

- [x] **Passo 3: implementar.** `labHints.ts`:

```diff
@@ -24,3 +24,5 @@ export const LAB_HINTS = {
   vantagem:
-    'Assertividade bruta menos a taxa natural do contrato, em pontos percentuais.',
+    'Assertividade bruta na janela menos a taxa natural MEDIDA na mesma janela (a do topo do card), em pontos percentuais.',
+  vantagemTeorica:
+    'Assertividade fora da amostra menos a taxa TEÓRICA do contrato (Over 1 = 80%), em pontos percentuais. É a base do filtro "Vantagem mínima" do automático.',
   margem:
```

`VolatilityCard.tsx`:

```diff
@@ -242,3 +242,4 @@ export default function VolatilityCard({ sym, name, view, config, paper, actions
             <tr className="text-[#8593aa] border-b border-[#222c3f]">
-              {COLUMNS.map(col => (
+              {COLUMNS.map(c => (c.hint !== 'vantagem' ? c : validatedTable
+                ? { label: 'Vantagem × teórica', hint: 'vantagemTeorica' as const } : { label: 'Vantagem × medida', hint: 'vantagem' as const }) as typeof c).map(col => (
                 <th key={col.label} className={`px-2 py-1.5 text-[9px] uppercase tracking-wider font-semibold whitespace-nowrap ${LEFT.has(col.label) ? 'text-left' : 'text-right'}`}>
```

`ExecPanel.tsx` (e o mesmo rótulo em `bearBotUltra2LabPhase4UI.test.tsx`):

```diff
@@ -139,3 +139,3 @@ export default function ExecPanel({ config, updateConfig, exec, actions }: Props
           </label>
-          <NumField label="Vantagem mínima (pts)" value={config.autoMinAdvantagePts} step={0.5} onCommit={(n) => updateConfig({ autoMinAdvantagePts: n })} />
+          <NumField label="Vantagem mínima × teórica (pts)" value={config.autoMinAdvantagePts} step={0.5} onCommit={(n) => updateConfig({ autoMinAdvantagePts: n })} />
           <NumField label="Máx. estouros" value={config.autoMaxBusts} step={1} onCommit={(n) => updateConfig({ autoMaxBusts: n })} />
```

- [x] **Passo 4: ver passar.** Run: `npx vitest run src/__tests__/labCardSpec src/__tests__/bearBotUltra2Lab`. Esperado: PASS.

- [x] **Passo 5: guia.** Seções 3 e 4.4: a janela usa a taxa medida; validados e o filtro do automático usam a teórica.

- [x] **Passo 6: commit** `fix(laboratorio-wl): rótulo da base de cada vantagem`.

---

### Tarefa 6: sai o que sobrou da ponte com o clássico (R17)

**Arquivos:** modificar `PatternLabEngine.ts`, `decision.ts`, `realExecutor.ts`, `labViews.ts` (em `src/app/services/patternLab/`) e os testes que usam a ponte.

`RealBridge.resetGale` e `holdClassic` não fazem nada desde 2026-12-11 (corpo vazio no executor). Em vez de comentar métodos mortos, eles saem, com a `syncHold` que os alimentava.

- [x] **Passo 1: remover e corrigir os comentários.** `PatternLabEngine.ts`:

```diff
@@ -42,5 +42,6 @@ const LAB_SAVE_MIN_GAP_MS = 5_000;
 /**
- * Ponte com o engine clássico (D46): a página implementa. `fire` pede a entrada real; `gate` diz por
- * que NÃO entrar agora (stop, operação em andamento, robô clássico ligado); `available` diz por que o
- * modo REAL não pode ser ligado (sem conta, paper do clássico ligado); `resetGale` zera o gale (D47).
+ * Execução REAL vista pelo engine. Quem implementa é o `LabRealExecutor`, que compra direto na Deriv.
+ * O engine decide o quê e quando, calcula stake e gale e conta o resultado; `fire` envia a ordem;
+ * `gate` diz por que NÃO enviar agora (posse, conferência, stops, ordem aberta); `available` diz por que
+ * o modo REAL não pode ser ligado.
  */
@@ -52,5 +53,2 @@ export interface RealBridge {
   account(): string | null;
-  resetGale(): void;
-  /** Trava (texto) ou solta (null) o clássico enquanto há ciclo REAL do laboratório aberto. */
-  holdClassic(reason: string | null): void;
 }
@@ -776,15 +774,5 @@ export class PatternLabEngine {
 
-  private heldReason: string | null = null;
   private prunedStructure = -1;
 
-  /** Liga/solta a trava do clássico conforme o ciclo REAL (só chama a ponte quando muda). */
-  private syncHold(): void {
-    const want = this.operator.mode === 'REAL' && this.operator.isLocked() ? 'Ciclo REAL do laboratório em andamento: espere terminar.' : null;
-    if (want === this.heldReason) return;
-    this.heldReason = want;
-    this.bridge?.holdClassic(want);
-  }
-
   private touchPaper(): void {
-    this.syncHold();
     this.paperVersion++;
@@ -885,5 +873,2 @@ export class PatternLabEngine {
     if (rec || this.control.records.length !== before) this.touchPaper();
-    // A entrada manual abre dentro de op.onTick sem passar por touchPaper: a trava do clássico tem
-    // de ligar já na primeira ordem REAL (syncHold só chama a ponte quando o motivo muda).
-    else this.syncHold();
   }
@@ -983,6 +968,3 @@ export class PatternLabEngine {
   setRealBridge(bridge: RealBridge | null): void {
-    if (this.bridge && this.bridge !== bridge) this.bridge.holdClassic(null);
     this.bridge = bridge;
-    this.heldReason = null;
-    this.syncHold();
     this.touchPaper();
@@ -1067,6 +1049,3 @@ export class PatternLabEngine {
 
-  /**
-   * Encerra o ciclo de gale (sem entrada aberta). No real também zera o gale do engine clássico, para
-   * o próximo ciclo começar no stake base dos dois lados.
-   */
+  /** Encerra o ciclo de gale (sem entrada aberta): o próximo começa no stake base. */
   endCycle(): { ok: true } | { ok: false; reason: string } {
@@ -1074,6 +1053,3 @@ export class PatternLabEngine {
     if (op.hasPending()) return { ok: false, reason: 'Entrada aberta: espere a liquidação.' };
-    const wasReal = op.mode === 'REAL';
-    const hadCycle = op.galeLevel > 0;
     op.endCycle();
-    if (wasReal && hadCycle) this.bridge?.resetGale();
     this.afterCycle();
@@ -1117,3 +1093,2 @@ export class PatternLabEngine {
       op.endCycle();
-      this.bridge?.resetGale();
     }
@@ -1135,3 +1110,3 @@ export class PatternLabEngine {
 
-  /** O engine clássico liquidou a entrada real pedida: grava o registro e segue o ciclo. */
+  /** O executor liquidou a entrada real pedida: grava o registro e segue o ciclo. */
   recordRealResult(res: Omit<ExternalResult, 'now'>): LabTradeRecord | null {
@@ -1145,3 +1120,2 @@ export class PatternLabEngine {
     this.pause.onResult(rec.sym, { loss: rec.result === 'LOSS', bust: this.operator.lastBust }, nowMs, this.pauseCfg());
-    if (this.operator.lastBust) this.bridge?.resetGale();
     this.endVirtualCycle(rec);
```

`realExecutor.ts`:

```diff
@@ -9,4 +9,4 @@ import type { PendingReal } from './realTradeStore';
  *
- * Implementa a `RealBridge` que o `PatternLabEngine` já usa, mas compra direto na Deriv (pela porta
- * injetada) em vez de pedir ao engine do bot clássico. O laboratório decide o quê e quando; aqui só
+ * Implementa a `RealBridge` do `PatternLabEngine` e compra direto na Deriv (pela porta injetada); o bot
+ * clássico não participa. O laboratório decide o quê e quando; aqui só
  * se compra, se espera o resultado e se devolve ao engine. Stake e gale vêm do pedido (`req.stake`,
@@ -14,3 +14,3 @@ import type { PendingReal } from './realTradeStore';
  *
- * Regras portadas da ponte com o clássico (`useLabExecution`):
+ * Regras:
  * - uma ordem por vez; contrato que passou do timeout bloqueia outra ordem até liquidar ou expirar;
@@ -145,6 +145,2 @@ export class LabRealExecutor implements RealBridge {
 
-  resetGale(): void { /* o gale é do próprio laboratório (operador do engine) */ }
-
-  holdClassic(_reason: string | null): void { /* a trava entre módulos é feita pelo hook (tradingLock) */ }
-
   /**
```

`decision.ts`:

```diff
@@ -24,3 +24,3 @@ export interface OperatorParams {
 
-/** Pedido de entrada REAL: quem executa é o engine clássico, pela ponte da página (D46). */
+/** Pedido de entrada REAL: quem compra é o `LabRealExecutor`. */
 export interface RealEntryRequest {
@@ -33,3 +33,3 @@ export interface RealEntryRequest {
   payout: number;
-  /** Stake do nível com os parâmetros do ciclo do laboratório (o executor próprio compra com ele; a ponte do clássico ignora). */
+  /** Stake do nível com os parâmetros do ciclo do laboratório. */
   stake: number;
@@ -40,3 +40,3 @@ export interface RealEntryRequest {
 
-/** Resultado de uma entrada REAL liquidada pelo engine clássico. */
+/** Resultado de uma entrada REAL liquidada na Deriv. */
 export interface ExternalResult {
@@ -66,3 +66,3 @@ export interface OperatorTickCtx {
   fireReal?(req: RealEntryRequest): boolean;
-  /** REAL: motivo para NÃO entrar agora (stop, operação em andamento, robô clássico ligado); null = liberado. */
+  /** REAL: motivo para NÃO entrar agora (conta, elegibilidade, posse, stop, ordem aberta); null = liberado. */
   realGate?(): string | null;
@@ -92,3 +92,3 @@ export type OperatorPhase = 'idle' | 'waiting' | 'pending' | 'stopped';
 interface Pending {
-  /** REAL: liquidada pelo engine clássico (`settleExternal`), não no próximo tick. */
+  /** REAL: liquidada pelo executor (`settleExternal`), não no próximo tick. */
   external: boolean;
@@ -115,3 +115,3 @@ export class PaperOperator {
   auto = false;
-  /** A última liquidação estourou o gale (a ponte zera o gale do engine clássico). */
+  /** A última liquidação estourou o gale (pausa e loss virtual leem daqui). */
   lastBust = false;
@@ -124,4 +124,3 @@ export class PaperOperator {
    * `follow`: o resultado tardio ainda pode seguir o ciclo. Encerrar ciclo, trocar de modo ou ZERAR
-   * desligam (o resultado vai só ao registro do real): senão ele ressuscitaria um ciclo encerrado
-   * e o gale do laboratório se separaria do gale do clássico (D52).
+   * desligam (o resultado vai só ao registro do real): senão ele ressuscitaria um ciclo encerrado.
    */
@@ -151,3 +150,3 @@ export class PaperOperator {
     this.gateReason = null;
-    this.stopReason = null; // o stop do papel não vale no REAL (que usa os stops do clássico) e vice-versa
+    this.stopReason = null; // o stop do papel não vale no REAL (que olha o resultado REAL do dia) e vice-versa
     return true;
@@ -215,3 +214,3 @@ export class PaperOperator {
 
-  /** Há entrada aberta (papel aguardando o tick, ou real aguardando o engine clássico). */
+  /** Há entrada aberta (papel aguardando o tick, ou real aguardando a Deriv). */
   hasPending(): boolean { return this.pending !== null; }
@@ -236,4 +235,4 @@ export class PaperOperator {
    * Estado do papel para gravar (#18). Entrada aberta não é gravada (o gale volta ao último nível
-   * liquidado). Em REAL só a seleção vale: o ciclo real não existe depois de recarregar (o gale do
-   * clássico está em memória).
+   * liquidado). Em REAL só a seleção vale: o modo volta a PAPEL ao
+   * recarregar e o ciclo real não continua.
    */
@@ -338,3 +337,3 @@ export class PaperOperator {
     if (this.pending) {
-      if (this.pending.external) return null; // o engine clássico liquida
+      if (this.pending.external) return null; // o executor liquida
       return this.settle(sel, digit, win, ctx);
@@ -374,3 +373,3 @@ export class PaperOperator {
 
-  /** REAL: o engine clássico liquidou a entrada pendente. */
+  /** REAL: a Deriv liquidou a entrada pendente. */
   settleExternal(res: ExternalResult, ctx: OperatorTickCtx): LabTradeRecord | null {
@@ -507,5 +506,4 @@ export class PaperOperator {
       if (!ok) {
-        // a ponte recusou (clássico: gale fora do nível do ciclo; executor próprio: ordem ainda aberta):
-        // sem motivo o ciclo ficaria mudo
-        this.gateReason = 'A ordem real foi recusada pela execução (ordem anterior aberta ou gale fora do nível do ciclo): use Encerrar ciclo.';
+        // o executor recusou entre a porta e o envio: sem motivo o ciclo ficaria mudo
+        this.gateReason = 'A ordem real foi recusada pela execução (ordem anterior aberta, conta ou trava mudou): se persistir, use Encerrar ciclo.';
         this.sinceEntry = 0;
```

`labViews.ts`: em `gateReason`, trocar "(stop, robô clássico ligado…)" por "(stop, trava, conferência de ordem…)".

- [x] **Passo 2: testes.** Tirar `resetGale` e `holdClassic` dos dublês. Apagar o `describe('trava do clássico')` e as linhas `expect(b.resetGale)`/`expect(b.holdClassic)` de `labEngineExec.test.ts`, e o caso `resetGale e holdClassic não fazem nada` de `labRealExecutor.test.ts`.

- [x] **Passo 3: guarda contra a volta.** Em `architectureGuard.test.ts`, acrescentar `resetGale` e `holdClassic` à lista de nomes proibidos que já barra `fireExternal` e `useLabExecution`.

- [x] **Passo 4: verificar.** Run: `npx tsc --noEmit` e `npx vitest run src/__tests__/lab src/__tests__/bearBotUltra2Lab src/__tests__/architectureGuard`. Esperado: PASS.

- [x] **Passo 5: docs.** `README.md` do módulo, "Fase 4": marcar como histórico o trecho do gale do clássico. No plano de [2026-11-28](2026-11-28-laboratorio-padroes-wl.md) a nota de decisões substituídas já existe.

- [x] **Passo 6: commit** `refactor(laboratorio-wl): sai a ponte vazia com o bot clássico`.

---

### Tarefa 7: mudanças globais da branch (R18)

Comparação com `origin/main` em 2026-12-15: `package.json`, `next.config.mjs`, `vitest.config.ts`, `.gitignore`, `prisma/dev.db` (removido) e três arquivos `.claude/.headroom_wrap_*`. Nenhum `import` de código usa os pacotes removidos (TensorFlow, axios, mysql2, uuid, react-icons, lucide-react, json-rules-engine, query-string, `@deriv/deriv-api`).

- [x] **Passo 1: tirar da branch o que é da máquina.** Os `.claude/.headroom_wrap_*` são estado local de ferramenta:

```bash
git restore --source=origin/main --staged --worktree -- .claude/.headroom_wrap_marker.json .claude/.headroom_wrap_owners.json
git rm --cached .claude/.headroom_wrap_settings.lock
echo ".claude/.headroom_wrap_settings.lock" >> .gitignore
```

- [x] **Passo 2: validar em cópia limpa**, com `DATABASE_URL` apontando para um MySQL **descartável** (nunca o de produção):

```bash
git worktree add ../bot-trader-limpo HEAD
cd ../bot-trader-limpo
npm ci
npx prisma generate
npx prisma db push
npm run build
npm test
```

Esperado: tudo termina sem erro. Abrir com `npm start` as rotas `/laboratorio-wl`, `/bear-bot-ultra-2`, `/bear-bot-differ`, `/bear-bot-ultra` e `/bottrader`: carregam e conectam ao canal de ticks. Depois, `git worktree remove ../bot-trader-limpo`.

- [x] **Passo 3: justificar no PR.** Texto para a descrição:
  - dependências sem uso removidas e TensorFlow fora do `next.config.mjs`;
  - `next dev --webpack` e `lint` em `src` inteiro;
  - `allowedDevOrigins` para túnel, só em desenvolvimento;
  - `testTimeout` de 30 s;
  - **`prisma/dev.db` sai do git: quem usa esse arquivo copia antes do `git pull`, porque o merge apaga a cópia local.** Ele segue no histórico (dívidas 1 e 10).

- [x] **Passo 4: commit** `chore: estado local de ferramenta fora do git`.

---

### Tarefa 8: homologação (gates de todos os planos do laboratório)

Roteiro único. Substitui os gates soltos dos planos de 2026-11-28, 2026-12-10 e 2026-12-11. **Só conta virtual.** Cada item recebe data, quem fez e resultado no log abaixo.

**Antes:** planos de execução REAL, persistência e Combo concluídos; Tarefas 1 a 7 feitas; `npm test`, `npm run lint`, `npx tsc --noEmit` e `npm run build` verdes.

**Papel (sem ordem na Deriv)**
- [ ] 2 h no modo W/L com descoberta ligada: candidatos avançam, nenhuma *long task* acima de 50 ms no painel Performance, e a aba Network não mostra nenhum `buy`.
- [ ] Conferência visual dos cards, abas e selos nos dois modos, com a janela larga e estreita.
- [x] 30 min com loss virtual em duas volatilidades: contadores separados e entrada só em N.
- [ ] Modo Dígitos por alguns dias, comparado com a aba Controle.
- [ ] LIMPAR por volatilidade, por contrato e tudo: a tela esvazia na hora e o resultado REAL continua. Ficam de propósito os padrões fixados e, no LIMPAR por contrato, os ticks e os REPROVADOS em quarentena.

**REAL em conta virtual**
- [x] 1 h no automático. O esperado é `Aguardando padrão validado`.
- [ ] Manual W/L confirmado: stake, gale e os dois stops batem com o painel Operação.
- [ ] Para cada contrato, os mesmos valores no extrato da Deriv, no log, no CSV e no resumo do dia. Em `/operations` **não** aparece: conta virtual não é gravada.
- [ ] Anotar formação, compra e liquidação de 10 contratos: confirmar se liquidam em t+1 ou t+2 (dívida 48) e o atraso entre a formação e a compra.
- [ ] Trocar de conta com ordem aberta e, depois, entre níveis do gale: nenhuma compra na conta nova.
- [ ] Duas abas do laboratório e laboratório × clássico pedindo REAL ao mesmo tempo: só um opera. Repetir com uma aba em segundo plano por 5 min.
- [ ] Fechar a página com contrato aberto e voltar; repetir desligando a rede durante o contrato: o resultado aparece uma vez e conta no stop.
- [x] Sequência de dígito não aprovada: botão desabilitado no REAL.

**Fechamento**
- [ ] Registrar o que não pôde ser observado. É provável não haver sequência de dígito APROVADA para operar: nesse caso, dizer isso, sem marcar como testado.
- [ ] Mover para `completed/` este plano e os que tiverem o gate cumprido; atualizar `active/README.md`, `completed/README.md`, `docs/index.md`, `QUALITY_SCORE.md` e as dívidas 48 e 49.
- [ ] `graphify update .`

## Log de progresso

| Data | Tarefa | Nota |
|---|---|---|
| 2026-12-15 | — | Plano escrito a partir da revisão. R12 reproduzido em teste, inclusive a resposta do worker durante o LIMPAR. Tarefas 1 a 6 testadas em protótipo descartado; o passo 3 da Tarefa 6 e a Tarefa 7 não foram executados. |
| 2026-12-16 | 1 a 6 | Feitas com TDD. Além do plano: com o worker ocupado, a config e a carga novas esperavam o próximo tick (Tarefa 1); teste do manual que cai no meio do gale (Tarefa 3). |
| 2026-12-16 | 7 | Cópia limpa com MySQL descartável: `npm ci`, `prisma generate`, `db push`, build e 1.964 testes ok. As cinco rotas abrem e recebem ticks; em `/laboratorio-wl` nenhum pedido de ticks antes de ligar, sete depois, nenhum `buy`. O build falhava, já na `main`, porque `vitest.score.config.ts` trazia o `vitest.config.ts` para a checagem de tipos: corrigido no `tsconfig.json`. O build também exige `RESEND_API_KEY` (registrado no `CLAUDE.md`). |
| 2026-12-16 | Revisão | Codex (`gpt-6.3-astra`, esforço médio): 3 críticos, 6 importantes, 3 menores. Corrigidos com teste: gerado removido do livro continuava o gale REAL; a elegibilidade não era conferida no envio; APROVADO sem margem aceitava confirmação; a confirmação valia para outro padrão; queda só do canal público deixava todos os módulos sem ticks; resultado de ticks substituídos indicava candidatos; desconectar a conta não refazia o ranking; LIMPAR uma volatilidade descartava a análise de outra; payout fixo refazia à toa. Os menores que ficaram estão na dívida 51. |
| 2026-12-16 | 8, preparo | `npm test` 2.023 ok, lint sem erro, `tsc` limpo e build de produção ok em cópia limpa. Com o Node 16 ativo os testes e o lint nem abrem: usar Node 20.12 ou mais novo. |
| 2026-12-16 | Revisão 2 | Codex (`gpt-6.3-astra`, esforço médio), quatro passadas sobre as correções da revisão anterior e as mudanças de loss virtual e dígitos. Corrigidos com teste falhando antes: resultado tardio retomava o gale REAL depois de trocar de família, desativar o contrato ou soltar o padrão; confirmação do item 12 valia em outra conta; ordem saía sem payout atual ou com o stop atingido durante o registro; gale de contrato desativado ficava preso ou usava payout velho; formação com o contrato REAL aberto contava loss virtual; gravação ou carga iniciada antes do LIMPAR devolvia ticks; LIMPAR tudo apagava o papel gravado; assinatura de ticks perdida ou duplicada na reconexão; aprovação gravada incoerente era aceita. Ficou a dívida 53. |
| 2026-12-16 | 8, papel sem conta | Ver "Homologação". Três defeitos achados no navegador e corrigidos: histórico parava em 2.000 ticks (a Deriv devolve no máximo 2.000 por pedido, o código pedia 5.000 e entendia que tinha acabado) e podia ficar com buraco depois de uma ausência; balões de ajuda escondidos criavam rolagem horizontal; gravar o histórico de uma vez travava a tela por até 105 ms por volatilidade. Dívida 54 aberta. |
| 2026-12-17 | Revisão 3 | Codex (`gpt-6.3-astra`, esforço médio), sobre tudo o que estava sem commit, incluindo os três consertos da homologação. Primeira passada: 3 críticos, 5 importantes, 1 menor. Corrigidos com teste falhando antes: gale de ordem em timeout usava o stake da config nova; outro padrão recusado durante o timeout encerrava o ciclo dela; aprovação gravada com menos de 50 entradas liberava o REAL; pedido de histórico perdido na queda travava a carga; LIMPAR e desligar no meio da gravação devolvia ticks apagados; falha ao gravar a primeira página apagava o histórico salvo; payout da conta anterior valia depois da troca de conta; assinatura perdida nunca era encerrada; balão de ajuda cortado na borda. Segunda passada, sobre essas correções: 3 importantes e 2 menores, também corrigidos (lacuna que cresce enquanto o pedido espera; laço duplicado na Home; histórico do laboratório aceito pelo Differ; pedido depois de cancelar; runtime que voltava a `ready` depois de desligado). Terceira passada: 1 importante (computador suspenso com o pedido pendente deixava lacuna), corrigido do mesmo jeito; essa última correção não voltou ao Codex. |
| 2026-12-17 | 8 | `npm test` 2.044 ok, lint sem erro, `tsc` limpo. Nenhum item novo do roteiro foi cumprido: o que falta exige conta virtual e uma pessoa. O balão de ajuda foi conferido só em teste, não no navegador. |
| 2026-12-18 | Dívidas | Pagas 41, 51, 52, 53 e 54, a 49 menos a multiplicidade do SPRT e a 50 menos a conferência do `shortcode` real. Continua aberta a 48, que exige compra. Dois defeitos anteriores a este trabalho, em todos os módulos, corrigidos junto: operação real gravada no usuário errado quando outra aba trocava o login, e duas trocas de conta seguidas deixando a tela em uma conta e o socket na outra. Compra pedida em uma conta agora é recusada se o socket for de outra; o resto desse caso (dívida 55) foi pago em seguida. `npm test` 2.161 ok, lint sem erro, `tsc` limpo. |
| 2026-12-18 | Revisão 4 | Codex (`gpt-6.3-astra`, esforço médio) sobre as dívidas, em passadas sucessivas. Primeira: 2 críticos, 6 importantes, 3 menores. Segunda: 1 crítico, 4 importantes, 2 menores. Terceira: 1 crítico, 2 importantes, 1 menor. Quarta: 1 crítico, 1 menor; a correção deles não voltou ao Codex. Corrigidos com teste, exceto dois deixados de propósito: aumentar o histórico só vale na próxima ativação (a tela avisa) e ausência maior que uma página recarrega tudo. A captura do dono no `layout.js` não tem teste de tela: o Vitest do projeto não lê JSX em `.js`. |
| 2026-12-18 | Dívida 55 | Cada aba reconecta na própria conta, mesmo se outra aba trocar a conta ativa. Vale para todos os robôs, com teste. A revisão do Codex achou 1 crítico, 3 altos e 3 médios; corrigidos com teste, menos o login legado da Deriv, que já existia e não compra (dívida 56). Entre eles: trocar de conta com o token de antes de uma renovação mostrava DEMO e comprava na REAL; uma aba antiga regravava a sessão depois do logout; a Home descartava operações de login só com conta real. |

### Homologação

Build de produção em cópia limpa, MySQL descartável, Chrome sem janela, ticks reais da Deriv, **sem conta conectada**. Sem conta não há payout, então não há validação, entrada em papel nem indicação de dígitos. Nenhum item do roteiro foi marcado nessa sessão. Em 2026-12-17 viu-se que o canal público responde `proposal` sem conta, e o item de loss virtual foi cumprido assim.

| Item | Feito por | Resultado | O que falta |
|---|---|---|---|
| 2 h no W/L com descoberta | Claude, 20 min em Gerados e 8 min em Ranking | Nenhuma *long task* acima de 50 ms depois da carga; depois da correção, nenhuma na carga também. Nenhum `buy` nem `proposal`. Sem erro no console | 2 h com conta, vendo candidato avançar |
| Conferência visual | Claude, 1.600 e 390 px, as seis abas do W/L e o modo Dígitos | Abrem sem erro e sem rolagem horizontal depois da correção | Selos, validados e linhas de dígito preenchidas |
| Loss virtual em duas volatilidades | Claude, 2026-12-17, 30 min em R_100 e R_75, fora da página, com ticks e payouts reais | Cumprido: contadores separados e entrada só em N, sem divergência em 5.418 ticks ([log do plano](../completed/2026-12-10-loss-virtual-laboratorio-wl.md)) | Nada. A tela com contagem andando pode ser vista junto com a conferência visual |
| LIMPAR | Claude, por contrato, R_100 e tudo | Tela e IndexedDB esvaziam na hora; por contrato os ticks ficam; o papel gravado continua | Resultado REAL preservado |
| Dígitos por alguns dias e todos os de REAL | — | Não feitos | Pessoa, em conta virtual |

#### Sessão de 2026-12-18 (Claude, navegador Hero, pelo túnel)

Servidor de **desenvolvimento**, conta **virtual** conectada, ticks e payouts reais. Todo `buy` foi descartado na página antes de sair: nenhum contrato foi comprado.

| Item | Resultado | O que falta |
|---|---|---|
| Sequência de dígito não aprovada no REAL | Cumprido: 40 de 40 botões desabilitados ("Não aprovada"), com o motivo no `title` | Nada |
| Conferência visual | Seis abas do W/L e o modo Dígitos, em 1.600 e 390 px, sem rolagem horizontal nem `NaN`/`undefined`; linhas de dígito preenchidas, selos CANDIDATO e EM PROVA vistos; imagem conferida só em Gerados (390 px) e Dígitos (1.600 px) | Selos APROVADO, EM QUEDA, SUSPENSO e REPROVADO, e a tabela de validados preenchida |
| 1 h no automático REAL | Cumprido: 60 min, todas as leituras em `Aguardando padrão validado`, nenhum `buy` tentado. A Deriv fechou o canal uma vez e o laboratório reconectou sem mudar de estado | Nada |
| 2 h no W/L com descoberta | 121 min (a primeira hora em REAL automático). Padrões EM PROVA de 11 para 39, nenhum aprovado ou reprovado, nenhum `buy` | Desempenho: nenhuma *long task* acima de 50 ms nos primeiros 81 min, mas a aba ficou visível só em cerca de 8 deles. Depois disso outros testes rodavam na máquina e a medida não vale. Repetir com a aba visível e build de produção |
| LIMPAR | R_100, contrato Over 1 e tudo: a tela esvazia em cerca de 0,3 s e os ticks somem do IndexedDB; por contrato os ticks ficam; o padrão fixado ficou nos três | Resultado REAL preservado (não havia operação REAL gravada) e REPROVADO em quarentena (não havia nenhum) |
| Duas abas pedindo REAL | A segunda aba do laboratório é recusada com aviso, também depois de 5 min com a primeira em segundo plano | Laboratório × clássico |
| Erro de hidratação no console | Não é do app: o Hero injeta um atributo no `<html>` | Nada |

## Log de decisões

| Data | Decisão |
|---|---|
| 2026-12-18 | **C1 e C2 confirmadas pelo cliente** com a resposta adotada no código: a confirmação do item 12 não vale para gerado sem aprovação nem para EM QUEDA, SUSPENSO ou REPROVADO; "mesmo tick" é a mesma mensagem. |
| 2026-12-18 | Dívida 41: o limite de estouros cresce com os ciclos da prova, até a taxa de um padrão no empate; limite 0 segue sendo nenhum. Dívida 49: perder a entrada pode chegar exatamente ao stop loss, não passar; gale que não cabe encerra o ciclo. |
| 2026-12-15 | R17: os métodos vazios da ponte são removidos, não só recomentados. |
| 2026-12-15 | Ao desligar o laboratório os ticks não são desassinados: a assinatura é compartilhada por `DerivService` com os outros módulos. |
| 2026-12-16 | No manual REAL só a confirmação do próprio padrão libera o que não está APROVADO com margem > 0; o gale aberto, sozinho, não libera mais. APROVADO que perdeu a margem espera ela voltar: já passou pela prova, então não é o caso do item 12. |
| 2026-12-16 | Ordem em timeout: trocar de família, desativar o contrato ou soltar o padrão, sem gale aberto, faz o resultado tardio só entrar no log e no stop. Com gale aberto o ciclo segue, e só o resultado diz em que nível. |
| 2026-12-17 | O payout é da conta: trocar de conta apaga os coletados e recomeça a coleta. Até o novo chegar, nenhuma ordem REAL sai. |
| 2026-12-16 | A confirmação do item 12 é do par conta × padrão, e só vale em resposta ao aviso daquela conta. |
| 2026-12-16 | Padrão removido do livro pelo usuário volta a ser padrão da janela e aceita a confirmação do item 12. REPROVADO não pode ser removido durante a quarentena. |
