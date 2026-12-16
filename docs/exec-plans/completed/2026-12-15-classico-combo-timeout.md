# Bear Bot Ultra 2: Combo com uma perna liquidada antes do timeout — exec-plan

> **Para agentes:** superpowers:executing-plans. Uma tarefa só. Os passos usam checkbox (`- [ ]`). **TDD sempre.**

**Objetivo:** quando o timeout de 30 s pega um Combo com uma perna já liquidada, o resultado tardio soma as duas pernas num só trade.

**Arquitetura:** o hook pergunta ao engine o que já liquidou antes de abortar e põe esse parcial no grupo tardio, que já existe e já soma pernas.

**Tecnologia:** React 19, TypeScript, vitest (jsdom).

**Spec:** [REVISAO_LABORATORIO_WL.md](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md), item **R07**. O preâmbulo de [LABORATORIO_PADROES.md](../../doc_laboratorio_wl/LABORATORIO_PADROES.md) pede para preservar o Combo: por isso a mudança fica **sozinha, em commit e revisão próprios**.

**Estado:** concluído em 2026-12-16, com a revisão do Codex aplicada. Os diffs abaixo são os do plano; o que mudou na execução está no log de decisões.

## Restrições globais

- Só muda o caminho do timeout. Combo que liquida no prazo, perna única, papel e gale ficam iguais: nenhum teste existente do clássico é alterado.
- Cada contrato vai ao banco uma vez (`persistBotOperation`).
- Commit termina com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push, sem merge.

## Foco da revisão

1. A perna que perde pode ser a **primeira**: hoje a perda some e o ganho tardio zera o gale. Coberto nas duas ordens.
2. Evento terminal repetido da perna já contada e da tardia. Coberto.
3. Só uma perna abriu: segue como operação simples. Coberto.

## O defeito

`armSafetyTimeout` monta o grupo tardio só com `openContractsRef`. Se uma perna já liquidou, sobra uma no mapa, `combo` fica falso e `abortPendingTrade` apaga o parcial guardado no engine. Com +US$ 0,90 antes e −US$ 1 depois, entram −US$ 1 no PnL em vez de −US$ 0,10. Reproduzido em 2026-12-15.

### Tarefa 1: levar o parcial para o grupo tardio

**Arquivos:** modificar `src/app/services/BearBot2Engine.ts`, `src/app/hooks/useBearBot2.ts`; teste `src/__tests__/bearBot2LateContractHook.test.tsx`.

**Interfaces:**
- Produz: `BearBotEngine.comboSettled(): { legs: number; profit: number; exits: number[] } | null`.

- [x] **Passo 1: teste falhando**

```diff
@@ -216,2 +216,47 @@ describe('contrato que liquida depois do timeout de 30 s (#33)', () => {
 
+  describe('combo com uma perna liquidada antes do timeout (R07)', () => {
+    async function comboThenFirst(first: Record<string, unknown>) {
+      vi.useFakeTimers();
+      let id = 960;
+      mockSend.mockImplementation(async (req: any) => (req.buy ? { buy: { contract_id: id++ } } : {}));
+      const hook = renderHook(() => useBearBot());
+      act(() => { hook.result.current.updateConfig({ paperMode: false, mode: 'combo', stake: 1, comboOver: 5, comboUnder: 4 }); });
+      await act(async () => { await hook.result.current.executeTrade('combo'); });
+      act(() => emit(poc(first)));
+      expect(hook.result.current.state.trades).toHaveLength(0);
+      await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
+      expect(hook.result.current.state.tradeLock).toBe(false);
+      return hook.result;
+    }
+    const WIN = { status: 'won', profit: '0.90', buy_price: '1.00', exit_spot: '100.07' };
+    const LOST = { status: 'lost', profit: '-1.00', buy_price: '1.00', exit_spot: '100.03' };
+
+    it.each([
+      ['ganho antes, perda depois', { contract_id: 960, ...WIN }, { contract_id: 961, ...LOST }],
+      ['perda antes, ganho depois', { contract_id: 961, ...LOST }, { contract_id: 960, ...WIN }],
+    ])('%s: um trade com o líquido, um passo de gale, cada contrato gravado uma vez', async (_n, first, second) => {
+      const result = await comboThenFirst(first);
+      act(() => { emit(poc(second)); emit(poc(second)); emit(poc(first)); });
+      const st = result.current.state;
+      expect(st.trades).toHaveLength(1);
+      expect(st.trades[0]).toMatchObject({ modo: 'COMBO', resultado: 'LOSS', lucro: '-0.10', stake: '2.00', late: true });
+      expect(st.pnl).toBeCloseTo(-0.1, 6);
+      expect(st.galeLevel).toBe(1);
+      expect(persistMock).toHaveBeenCalledTimes(2);
+    });
+
+    it('só uma perna abriu: segue como operação simples', async () => {
+      vi.useFakeTimers();
+      let n = 0;
+      mockSend.mockImplementation(async (req: any) => { if (!req.buy) return {}; if (n++) throw new Error('recusada'); return { buy: { contract_id: 970 } }; });
+      const { result } = renderHook(() => useBearBot());
+      act(() => { result.current.updateConfig({ paperMode: false, mode: 'combo', stake: 1, comboOver: 5, comboUnder: 4 }); });
+      await act(async () => { await result.current.executeTrade('combo'); });
+      await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
+      act(() => emit(poc({ contract_id: 970, ...LOST })));
+      expect(result.current.state.trades).toHaveLength(1);
+      expect(result.current.state.trades[0]).toMatchObject({ lucro: '-1.00', stake: '1.00' });
+    });
+  });
+
   it('erro de compra (sem contrato aberto) não deixa contrato tardio', async () => {
```

- [x] **Passo 2: ver falhar.** Run: `npx vitest run src/__tests__/bearBot2LateContractHook.test.tsx`. Esperado: 2 falhas (as duas ordens de chegada); "só uma perna abriu" já passa e fica como proteção.

- [x] **Passo 3: implementar.** `BearBot2Engine.ts`:

```diff
@@ -1605,2 +1605,13 @@ export class BearBotEngine {
 
+  /** Pernas do combo já liquidadas enquanto a outra segue aberta; null = nenhuma. */
+  comboSettled(): { legs: number; profit: number; exits: number[] } | null {
+    const cp = this.comboPending;
+    if (!cp || !cp.results.length) return null;
+    return {
+      legs: cp.results.length,
+      profit: cp.results.reduce((a: number, b: number) => a + b, 0),
+      exits: cp.exits.filter((d): d is number => d !== null),
+    };
+  }
+
   isComboPending(): boolean {
```

`useBearBot2.ts`, em `armSafetyTimeout`:

```diff
@@ -66,5 +66,10 @@ export function useBearBot() {
         const legs = [...openContractsRef.current];
-        const combo = pendingKindRef.current === 'combo' && legs.length > 1;
+        // perna já liquidada só existe no engine, e o abort abaixo a descartaria: ela entra no grupo tardio (R07)
+        const settled = pendingKindRef.current === 'combo' ? engine.comboSettled() : null;
+        const combo = pendingKindRef.current === 'combo' && legs.length > 0 && (legs.length > 1 || settled !== null);
         const group = combo ? legs[0][0] : undefined;
-        if (group !== undefined) lateCombosRef.current.set(group, { legs: legs.length, profit: 0, stake: 0, exits: [] });
+        if (group !== undefined) lateCombosRef.current.set(group, {
+          legs: legs.length, profit: settled?.profit ?? 0,
+          stake: (settled?.legs ?? 0) * engine.getState().curStake, exits: settled?.exits ?? [],
+        });
         for (const [id, kind] of legs) {
```

- [x] **Passo 4: ver passar.** Run: `npx vitest run src/__tests__/bearBot`. Esperado: PASS, sem mexer em outro teste.

- [x] **Passo 5: verificação e commit.** Run: `npm test`, `npm run lint`, `npx tsc --noEmit`.

```bash
git add src/app/services/BearBot2Engine.ts src/app/hooks/useBearBot2.ts src/__tests__/bearBot2LateContractHook.test.tsx
git commit -m "fix(bear-bot-2): combo com uma perna liquidada antes do timeout soma o líquido"
```

- [x] **Passo 6:** registrar no log e mover este plano para `completed/`, atualizando `active/README.md`, `completed/README.md` e `docs/index.md`.

## Limite conhecido

Se a segunda perna não liquidar em 10 min (`LATE_CONTRACT_TTL_MS`), o grupo é descartado e a primeira fica fora do PnL da tela; ela já está em `/operations`. É o comportamento atual para qualquer contrato tardio e não muda aqui.

## Log de progresso

| Data | Nota |
|---|---|
| 2026-12-15 | Plano escrito. Defeito reproduzido nas duas ordens; correção testada em protótipo descartado. |
| 2026-12-16 | Implementado em `dcc4885`, com as 2 falhas esperadas vistas antes. |
| 2026-12-16 | Revisão do Codex (`gpt-6.3-astra`, esforço médio): nenhuma regressão; um defeito anterior e duas lacunas nos testes. Corrigidos em `65f2d98`: as pernas do Combo não guardavam o stake da compra, e a perna tardia sem `buy_price` usava o stake editado depois; os testes agora conferem quais contratos foram gravados, a repetição da primeira perna com a outra aberta e o modo da operação simples. |

## Log de decisões

| Data | Decisão |
|---|---|
| 2026-12-16 | `comboSettled()` devolve o stake já somado, a partir do `tradeStake` travado na compra, e não `legs × curStake` como no plano: `curStake` muda se o stake for editado com a ordem aberta. Coberto por teste. |
