# Modo Dígitos com entradas — plano de execução

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: superpowers:subagent-driven-development (recomendada) ou superpowers:executing-plans, tarefa por tarefa. Os passos usam checkbox (`- [x]`).

**Objetivo:** o modo Dígitos do Laboratório W/L analisa as 7 volatilidades, indica sequências de 3 dígitos consistentes como padrões do livro, valida-as fora da amostra (SPRT) e opera em papel com o gale do W/L; o REAL vem na fase 2.

**Arquitetura:** uma função pura (`patternKind.ts`) ensina o operador e a validação sombra a reconhecer a formação de um padrão de dígitos (`587`) além do W/L (`WWL`). A varredura de dígitos passa a simular o gale do W/L; uma função pura (`nominate.ts`) escolhe os candidatos, que entram no `PatternBook` com origem `digitos`. O `PatternLabEngine` passa a ter o `DigitLabAnalyzer` das 7 volatilidades, expõe `LabView.digits` e faz o seletor W/L | Dígitos escolher a família que opera.

**Tecnologia:** Next.js 16, React 19, TypeScript, vitest (jsdom).

**Spec:** [docs/doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md](../../doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md) (decisões D1–D8). Em conflito, vale o spec.

> **Reaberto pela [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md). Não usar o REAL de Dígitos com dinheiro.** As 10 tarefas abaixo estão feitas, mas:
>
> | Aqui | Achado | Onde se corrige |
> |---|---|---|
> | Tarefa 10 (D8: REAL só APROVADO com margem > 0) | R02: o gale reentra mesmo com o padrão removido, em queda ou sem margem | [execução REAL](../completed/2026-12-15-lab-execucao-real.md) |
> | Tarefa 8 (tabela nos cards) | R05: o botão diz "Operar em papel" com o REAL ligado | [execução REAL](../completed/2026-12-15-lab-execucao-real.md) |
> | Tarefa 7 (análise no engine) | R12: LIMPAR e mudança de parâmetro deixam a análise antiga na tela | [conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md) |
>
> Os dois gates (papel e conta virtual) estão no roteiro único do plano de [conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md), Tarefa 8.

## Restrições globais

- `services/patternLab/` e `services/digitLab/` continuam puros: sem React, sem `window` (`architectureGuard.test.ts`).
- TDD: o teste falha antes do código. Rodar e ler a saída em cada passo.
- `BearBot2Engine` não é tocado.
- Node: o `nvm` global aponta para a v16, que quebra o vitest. Todo comando de teste roda com `export PATH="/c/Users/Israel/AppData/Local/nvm/v22.16.0:$PATH" &&` na frente (Git Bash).
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push, sem merge.
- Só fazer `git add` dos arquivos da tarefa (o usuário tem alterações próprias na árvore).
- Textos exatos: `'Padrões de dígito operam só em papel nesta versão.'`, `'Ciclo em andamento: termine o gale antes de trocar de modo.'`, `'Padrão de dígito: troque para o modo Dígitos.'`, `'Padrão W/L: troque para o modo W/L.'`, `'Payout fixo: indicação desligada.'`, `'Cota de padrões de dígito cheia.'`, `'Nenhuma sequência consistente nos três períodos.'`, `'Aguardando a primeira análise.'`.
- Números: até **4** indicações por volatilidade por recálculo; cota `digitMaxActive` padrão **40**, faixa **1–400**; `TICKS_PER_CYCLE = 1300` para o aviso de histórico.
- **Antes da Tarefa 1**, as alterações do usuário ainda não commitadas têm de estar commitadas por ele: `VolatilityCard.tsx` e `PatternLabPanel.tsx` (tocados nas Tarefas 7 e 8) e `GUIA_LABORATORIO_WL.md`, `LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md` e `doc_laboratorio_wl/README.md` (tocados na Tarefa 9). Se `git status --short` ainda mostrar esses arquivos modificados, parar e perguntar.

## Foco da revisão

Casos que o spec implica e que nenhum teste de tarefa cobriria sem esta lista (cada um ganhou um teste na tarefa dona):

1. Trocar de W/L para Dígitos no manual com um padrão W/L travado e sem ciclo: a seleção é solta (Tarefa 7).
2. Recarregar a página com uma sequência de dígitos travada no papel: a seleção volta e entra na próxima formação (Tarefa 6).
3. Padrão de dígito APROVADO não aparece na lista de Validados nem no "formando" do card W/L (Tarefa 4).
4. Payout fixo ligado: nenhuma indicação, e o card diz por quê (Tarefa 7).
5. Padrões de dígito no livro não consomem o limite `maxActivePatterns` da descoberta W/L (Tarefa 4).

---

### Tarefa 1: formato do padrão (`patternKind.ts`)

**Arquivos:**
- Criar: `src/app/services/patternLab/patternKind.ts`
- Teste: `src/__tests__/labPatternKind.test.ts`

**Interfaces:**
- Produz:
  - `export type PatternFamily = 'wl' | 'digits'`
  - `export function isDigitPattern(p: string): boolean` — exatamente 3 dígitos.
  - `export function patternFamily(p: string): PatternFamily`
  - `export function formsNow(pattern: string, wl: readonly boolean[], digits: readonly number[]): boolean` — o padrão se formou no último elemento.

- [x] **Passo 1: teste falhando**

```ts
import { describe, it, expect } from 'vitest';
import { formsNow, isDigitPattern, patternFamily } from '../app/services/patternLab/patternKind';

describe('patternKind', () => {
  it('3 dígitos é padrão de dígitos; o resto é W/L', () => {
    expect(isDigitPattern('587')).toBe(true);
    expect(isDigitPattern('090')).toBe(true);
    expect(isDigitPattern('58')).toBe(false);
    expect(isDigitPattern('5870')).toBe(false);
    expect(isDigitPattern('WWL')).toBe(false);
    expect(patternFamily('587')).toBe('digits');
    expect(patternFamily('WWLL')).toBe('wl');
  });

  it('formação W/L compara o fim dos resultados', () => {
    expect(formsNow('WWL', [false, true, true, false], [])).toBe(true);
    expect(formsNow('WWL', [true, true, true], [])).toBe(false);
    expect(formsNow('WWWL', [true, false], [])).toBe(false); // resultados insuficientes
  });

  it('formação de dígitos compara os 3 últimos dígitos', () => {
    expect(formsNow('587', [], [1, 5, 8, 7])).toBe(true);
    expect(formsNow('587', [], [5, 8, 7, 1])).toBe(false);
    expect(formsNow('090', [], [0, 9, 0])).toBe(true);
    expect(formsNow('587', [], [8, 7])).toBe(false); // dígitos insuficientes
  });
});
```

- [x] **Passo 2: rodar e ver falhar**

Run: `npx vitest run src/__tests__/labPatternKind.test.ts`
Esperado: FAIL, módulo `patternKind` não encontrado.

- [x] **Passo 3: implementar**

```ts
/**
 * Formato do padrão do laboratório (spec dígitos 5.1): W/L (`WWL`, 4–8) ou sequência de 3 dígitos
 * crus (`587`). Operador e validação sombra usam `formsNow` para os dois. Puro.
 */
export type PatternFamily = 'wl' | 'digits';

const DIGITS = /^\d{3}$/;

export function isDigitPattern(p: string): boolean {
  return DIGITS.test(p);
}

export function patternFamily(p: string): PatternFamily {
  return isDigitPattern(p) ? 'digits' : 'wl';
}

/** O padrão se formou no último tick: W/L contra os resultados recentes, dígitos contra os dígitos recentes. */
export function formsNow(pattern: string, wl: readonly boolean[], digits: readonly number[]): boolean {
  if (isDigitPattern(pattern)) {
    const o = digits.length - 3;
    if (o < 0) return false;
    for (let k = 0; k < 3; k++) if (digits[o + k] !== pattern.charCodeAt(k) - 48) return false;
    return true;
  }
  const L = pattern.length;
  const o = wl.length - L;
  if (o < 0) return false;
  for (let k = 0; k < L; k++) if (wl[o + k] !== (pattern.charCodeAt(k) === 87)) return false; // 87 = 'W'
  return true;
}
```

- [x] **Passo 4: rodar e ver passar**

Run: `npx vitest run src/__tests__/labPatternKind.test.ts`
Esperado: PASS (3 testes).

- [x] **Passo 5: commit**

```bash
git add src/app/services/patternLab/patternKind.ts src/__tests__/labPatternKind.test.ts
git commit -m "feat(pattern-lab): formato do padrão W/L ou de 3 dígitos (patternKind)"
```

---

### Tarefa 2: varredura de dígitos com o gale do W/L e config nova

**Arquivos:**
- Modificar: `src/app/services/digitLab/types.ts` (`DigitSeqStats`, `ScanOptions`)
- Modificar: `src/app/services/digitLab/scan.ts` (reescrita)
- Modificar: `src/app/services/digitLab/DigitLabAnalyzer.ts` (`DigitLabSettings`, `digitSettingsOf`, `DigitLabView`, `neededTicks`)
- Modificar: `src/app/services/patternLab/types.ts` (sai `digitRecoveryMult`, entra `digitMaxActive`)
- Modificar: `src/app/services/patternLab/contracts.ts:179-183` (clamp)
- Modificar: `src/app/(withSidebar)/laboratorio-wl/components/digits/DigitModePanel.tsx:123` e `:168` (só para compilar; o painel sai na Tarefa 8)
- Testes: `src/__tests__/digitLabScan.test.ts` (reescrito), `src/__tests__/digitLabPeriods.test.ts`, `src/__tests__/digitLabAnalyzer.test.ts`, `src/__tests__/digitLabConfig.test.ts`, `src/__tests__/bearBotUltra2DigitMode.test.tsx` (só fixtures)

**Interfaces:**
- Produz:
  - `DigitSeqStats = { seq: string; key: string; cycles: number; entries: number; wins: number; busts: number; accuracy: number | null; wilson: number | null; profit: number | null }`
  - `ScanOptions = { payoutFor(key: string): number | null; galeMult: number; maxGales: number; z?: number }`
  - `DigitLabSettings = { keys: string[]; minCycles: number; recalcEvery: number; payout: number | null; galeMult: number; maxGales: number; z: number }`
  - `DigitLabView` perde `recoveryMult` e ganha `galeMult: number; maxGales: number; neededTicks: number`. Os campos `interesting`, `others` e `expectedCyclesPerSeq` ficam até a Tarefa 8.
  - `export const TICKS_PER_CYCLE = 1300` em `DigitLabAnalyzer.ts`.
  - `LabConfig.digitMaxActive: number` (40, 1–400). `LabConfig.digitRecoveryMult` deixa de existir.

- [x] **Passo 1: reescrever o teste da varredura (falhando)**

Substituir todo o conteúdo de `src/__tests__/digitLabScan.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { scanDigitSequences } from '../app/services/digitLab/scan';
import { wilsonLowerBound } from '../app/services/patternLab/stats';

// over:1 → WIN com dígito > 1. Gale: stake do nível k = 2^k; maxGales 1 (entrada + 1 gale).
const OPTS = { payoutFor: () => 0.2, galeMult: 2, maxGales: 1 };
const find = (rows: ReturnType<typeof scanDigitSequences>, seq: string, key = 'over:1') => rows.find(r => r.seq === seq && r.key === key);

describe('scanDigitSequences — ciclo com o gale do W/L', () => {
  it('formação seguida de WIN: ciclo de uma entrada', () => {
    const r = find(scanDigitSequences([5, 2, 2, 7], ['over:1'], OPTS), '522');
    expect(r).toMatchObject({ cycles: 1, entries: 1, wins: 1, busts: 0, accuracy: 1 });
    expect(r!.profit).toBeCloseTo(0.2, 10);
  });

  it('LOSS espera a sequência se formar de novo; WIN no gale fecha o ciclo', () => {
    // 522 em i=2 (LOSS no 0); forma de novo em i=7 (≥ i+4); WIN no 7 com stake 2
    const r = find(scanDigitSequences([5, 2, 2, 0, 9, 5, 2, 2, 7], ['over:1'], OPTS), '522');
    expect(r).toMatchObject({ cycles: 1, entries: 2, wins: 1, busts: 0 });
    expect(r!.profit).toBeCloseTo(2 * 0.2 - 1, 10);
  });

  it('LOSS no último gale é estouro', () => {
    const r = find(scanDigitSequences([5, 2, 2, 0, 9, 5, 2, 2, 1], ['over:1'], OPTS), '522');
    expect(r).toMatchObject({ cycles: 1, entries: 2, wins: 0, busts: 1 });
    expect(r!.profit).toBeCloseTo(-3, 10);
  });

  it('a sequência só dispara de novo depois de 3 ticks novos após o resultado', () => {
    // 222 em i=2, resultado no 3; i=3 e i=4 ainda não podem disparar
    expect(find(scanDigitSequences([2, 2, 2, 2, 2, 7], ['over:1'], OPTS), '222')?.cycles).toBe(1);
    // de novo em i=6 (= 2 + 4): dois ciclos
    expect(find(scanDigitSequences([2, 2, 2, 7, 2, 2, 2, 7], ['over:1'], OPTS), '222')?.cycles).toBe(2);
  });

  it('ciclo incompleto no fim do trecho não conta', () => {
    expect(find(scanDigitSequences([5, 2, 2], ['over:1'], OPTS), '522')).toBeUndefined();
    expect(find(scanDigitSequences([5, 2, 2, 0], ['over:1'], OPTS), '522')).toBeUndefined(); // ficou no gale
  });

  it('contratos são independentes no mesmo array', () => {
    const rows = scanDigitSequences([4, 4, 5, 9, 3], ['over:1', 'under:8'], OPTS);
    expect(find(rows, '445', 'over:1')).toMatchObject({ cycles: 1, wins: 1 }); // 9 > 1
    expect(find(rows, '445', 'under:8')).toBeUndefined();                       // 9 perde e o ciclo fica aberto
  });

  it('Wilson sobre as entradas bate com stats.ts', () => {
    const digits = [5, 2, 2, 7, 5, 2, 2, 0, 1, 5, 2, 2, 9];
    // ciclo 1: WIN; ciclo 2: LOSS (i=6) e WIN no gale (i=11)
    const r = find(scanDigitSequences(digits, ['over:1'], { ...OPTS, z: 1.96 }), '522')!;
    expect(r).toMatchObject({ cycles: 2, entries: 3, wins: 2 });
    expect(r.accuracy).toBeCloseTo(2 / 3, 10);
    expect(r.wilson).toBeCloseTo(wilsonLowerBound(2, 3, 1.96), 10);
  });

  it('sem payout: assertividade sai, lucro fica null', () => {
    const r = find(scanDigitSequences([5, 2, 2, 7], ['over:1'], { ...OPTS, payoutFor: () => null }), '522');
    expect(r).toMatchObject({ cycles: 1, accuracy: 1, profit: null });
  });

  it('sequência com zero à esquerda mantém os 3 dígitos', () => {
    expect(find(scanDigitSequences([0, 9, 0, 5], ['over:1'], OPTS), '090')).toMatchObject({ cycles: 1, wins: 1 });
  });
});
```

Conferência do caso Wilson: `[5,2,2,7, 5,2,2,0, 1,5,2,2,9]`. `522` forma em i=2 (resultado 7: WIN, ciclo 1). Forma em i=6 (6 ≥ 2+4): resultado 0, LOSS, nível 1. Forma em i=11 (≥ 6+4): resultado 9, WIN, fecha o ciclo 2. Entradas 3, wins 2.

- [x] **Passo 2: rodar e ver falhar**

Run: `npx vitest run src/__tests__/digitLabScan.test.ts`
Esperado: FAIL (`entries` undefined; `busts` undefined).

- [x] **Passo 3: tipos novos**

Em `src/app/services/digitLab/types.ts`, substituir `DigitSeqStats` e `ScanOptions`:

```ts
/** Estatísticas de uma sequência de 3 dígitos × contrato, num trecho do histórico (ciclos de gale completos). */
export interface DigitSeqStats {
  /** Três dígitos, com zero à esquerda (`'090'`). */
  seq: string;
  /** Chave do contrato do laboratório (`over:1`, `under:8`…). */
  key: string;
  /** Ciclos de gale completos (WIN ou estouro). */
  cycles: number;
  /** Entradas dos ciclos completos (cada nível do gale é uma entrada). */
  entries: number;
  wins: number;
  busts: number;
  /** wins ÷ entries; null sem entradas. */
  accuracy: number | null;
  /** Limite inferior de Wilson sobre as entradas. */
  wilson: number | null;
  /** Lucro simulado com stake base $1 e o gale do laboratório; null sem payout. */
  profit: number | null;
}

export interface ScanOptions {
  /** Lucro por $1 do contrato; null = indisponível (lucro fica null). */
  payoutFor(key: string): number | null;
  /** Stake do nível k = 1 × galeMult^k (o gale do laboratório). */
  galeMult: number;
  /** Último nível de gale; LOSS nele é estouro. */
  maxGales: number;
  z?: number;
}
```

- [x] **Passo 4: reescrever `scan.ts`**

```ts
import { outcomeOf } from '../patternLab/contracts';
import { wilsonLowerBound } from '../patternLab/stats';
import type { DigitSeqStats, ScanOptions } from './types';

/** Ticks novos depois do resultado antes de a sequência poder disparar de novo (regra do operador, L = 3). */
const GAP = 3;

/**
 * Varre um trecho de dígitos para as 1.000 sequências de 3 dígitos × contratos com o gale do W/L
 * (spec dígitos 4.1). A sequência forma no tick `i`; a entrada sai nessa formação e o resultado é o
 * dígito de `i+1`. WIN fecha o ciclo; LOSS sobe um nível e espera a próxima formação; LOSS no
 * `maxGales` é estouro. Depois do resultado a sequência precisa de 3 ticks novos (formação em
 * `i ≥ resultado + 3`). Ciclo aberto no fim do trecho não conta. O(ticks × contratos).
 */
export function scanDigitSequences(digits: number[], keys: string[], opts: ScanOptions): DigitSeqStats[] {
  const n = digits.length;
  const z = opts.z ?? 1.96;
  const out: DigitSeqStats[] = [];
  for (const key of keys) {
    const cycles = new Int32Array(1000), entries = new Int32Array(1000), wins = new Int32Array(1000), busts = new Int32Array(1000);
    const winStake = new Float64Array(1000), lossStake = new Float64Array(1000);
    // ciclo aberto: só entra nos totais quando fecha
    const level = new Int32Array(1000), oEntries = new Int32Array(1000), oWins = new Int32Array(1000);
    const oWinStake = new Float64Array(1000), oLossStake = new Float64Array(1000);
    const nextOk = new Int32Array(1000);
    const win = Array.from({ length: 10 }, (_, d) => outcomeOf(d, key));
    for (let i = 2; i + 1 < n; i++) {
      const s = digits[i - 2] * 100 + digits[i - 1] * 10 + digits[i];
      if (i < nextOk[s]) continue;
      const k = level[s];
      const stake = Math.pow(opts.galeMult, k);
      const w = win[digits[i + 1]];
      oEntries[s]++;
      if (w) { oWins[s]++; oWinStake[s] += stake; } else oLossStake[s] += stake;
      nextOk[s] = i + 1 + GAP;
      if (w || k >= opts.maxGales) {
        cycles[s]++;
        if (!w) busts[s]++;
        entries[s] += oEntries[s]; wins[s] += oWins[s];
        winStake[s] += oWinStake[s]; lossStake[s] += oLossStake[s];
        level[s] = 0; oEntries[s] = 0; oWins[s] = 0; oWinStake[s] = 0; oLossStake[s] = 0;
      } else {
        level[s] = k + 1;
      }
    }
    const payout = opts.payoutFor(key);
    const valid = payout !== null && Number.isFinite(payout) && payout > 0;
    for (let s = 0; s < 1000; s++) {
      if (!cycles[s]) continue;
      const e = entries[s];
      out.push({
        seq: String(s).padStart(3, '0'), key, cycles: cycles[s], entries: e, wins: wins[s], busts: busts[s],
        accuracy: e ? wins[s] / e : null,
        wilson: e ? wilsonLowerBound(wins[s], e, z) : null,
        profit: valid ? winStake[s] * payout! - lossStake[s] : null,
      });
    }
  }
  return out;
}
```

- [x] **Passo 5: rodar a varredura**

Run: `npx vitest run src/__tests__/digitLabScan.test.ts`
Esperado: PASS (9 testes).

- [x] **Passo 6: config — testes primeiro**

Em `src/__tests__/digitLabConfig.test.ts`, trocar nas linhas 7, 11 e 16 `digitRecoveryMult: 2.1` por `digitMaxActive: 40`; na linha 15 trocar `digitRecoveryMult: null` por `digitMaxActive: null`; substituir a linha 22 por:

```ts
    expect(clampLabConfig({ digitMaxActive: 5000 }).digitMaxActive).toBe(400);
    expect(clampLabConfig({ digitMaxActive: 0 }).digitMaxActive).toBe(1);
    // config salva antes desta mudança: o campo antigo é ignorado
    expect('digitRecoveryMult' in clampLabConfig({ digitRecoveryMult: 3 } as never)).toBe(false);
```

Run: `npx vitest run src/__tests__/digitLabConfig.test.ts`
Esperado: FAIL (`digitMaxActive` undefined).

- [x] **Passo 7: config — implementar**

Em `src/app/services/patternLab/types.ts`, trocar o campo (linha ~94) e o padrão (linha ~159):

```ts
  /** Máximo de padrões de dígito ativos no livro (CANDIDATO, EM PROVA, APROVADO, EM QUEDA). */
  digitMaxActive: number;
```

```ts
  digitMaxActive: 40,
```

Em `src/app/services/patternLab/contracts.ts`, trocar a linha 183:

```ts
    digitMaxActive: num(p.digitMaxActive, D.digitMaxActive, 1, 400, true),
```

Run: `npx vitest run src/__tests__/digitLabConfig.test.ts`
Esperado: PASS.

- [x] **Passo 8: analisador — testes primeiro**

Em `src/__tests__/digitLabAnalyzer.test.ts`:
- linha 8: `const SET: DigitLabSettings = { keys: ['over:1'], minCycles: 1, recalcEvery: 200, payout: null, galeMult: 2, maxGales: 1, z: 1.96 };`
- no teste "interessantes = até 4 …", trocar `expect(v.expectedCyclesPerSeq).toBe(20);` por `expect(v.neededTicks).toBe(1300);` (minCycles 1 × 1300).
- acrescentar no `describe('DigitLabAnalyzer')`:

```ts
  it('galeMult e maxGales do laboratório entram na simulação e na view', () => {
    const { deps: dp } = deps([5, 2, 2, 0, 9, 5, 2, 2, 7], 0.2);
    const v = new DigitLabAnalyzer(dp, { ...SET, galeMult: 3, maxGales: 2 }).view('R_100');
    expect(v).toMatchObject({ galeMult: 3, maxGales: 2 });
    expect(v.rows).toEqual([]); // 9 ticks: períodos de 3, nenhum ciclo completo na Descoberta
  });
```

Em `src/__tests__/digitLabPeriods.test.ts`:
- trocar o helper `st` por:

```ts
const st = (seq: string, profit: number | null, cycles = 20, key = 'over:1'): DigitSeqStats => ({
  seq, key, cycles, entries: cycles, wins: cycles, busts: 0, accuracy: 1, wilson: 0.9, profit,
});
```

- trocar `const OPTS = { payoutFor: () => 0.2, recoveryMult: 2, minCycles: 1 };` por `const OPTS = { payoutFor: () => 0.2, galeMult: 2, maxGales: 1, minCycles: 1 };`

Em `src/__tests__/bearBotUltra2DigitMode.test.tsx`:
- linha 17: `seq, key: 'over:1', cycles, entries: cycles, wins: cycles, busts: 0, accuracy, wilson: 0.96, profit,`
- linha 28: trocar `recoveryMult: 2.1,` por `galeMult: 2.1, maxGales: 3, neededTicks: 13000,`
- o teste "aviso de amostra e rodapé da simulação" continua valendo: o rodapé novo (Passo 9) mantém `US$ 1` e o multiplicador `2,1`.

Run: `npx vitest run src/__tests__/digitLabAnalyzer.test.ts src/__tests__/digitLabPeriods.test.ts`
Esperado: FAIL (analyzer: `galeMult` não existe nas settings; TypeScript não barra o vitest, a falha vem do `toMatchObject`/`neededTicks`).

- [x] **Passo 9: analisador — implementar**

Em `src/app/services/digitLab/DigitLabAnalyzer.ts`:

```ts
export interface DigitLabSettings {
  keys: string[];
  minCycles: number;
  recalcEvery: number;
  /** null = payout real de cada contrato; número = payout fixo para todos (DG5). */
  payout: number | null;
  /** Gale do laboratório (spec dígitos D2). */
  galeMult: number;
  maxGales: number;
  z: number;
}
```

Em `DigitLabView`, trocar `recoveryMult: number;` por:

```ts
  galeMult: number;
  maxGales: number;
  /** Ticks de histórico para `minCycles` ciclos por sequência (aviso de histórico curto). */
  neededTicks: number;
```

`digitSettingsOf`:

```ts
export function digitSettingsOf(cfg: LabConfig): DigitLabSettings {
  return {
    keys: activeContractKeys(cfg), minCycles: cfg.digitMinCycles, recalcEvery: cfg.digitRecalcEvery,
    payout: cfg.digitPayout, galeMult: cfg.galeMult, maxGales: cfg.maxGales, z: cfg.z,
  };
}
```

Logo abaixo de `const OTHERS = 10;`:

```ts
/**
 * Ticks por ciclo de gale de uma sequência: uma formação a cada ~1.000 ticks e ~1,3 formação por ciclo.
 * shortcut: média fixa para o aviso; varia com o contrato e o maxGales — medir no histórico se o aviso enganar.
 */
export const TICKS_PER_CYCLE = 1300;
```

Em `configure`, trocar `&& p.recoveryMult === settings.recoveryMult` por `&& p.galeMult === settings.galeMult && p.maxGales === settings.maxGales`.

Em `compute`, trocar `recoveryMult: s.recoveryMult` no objeto passado a `analyzeDigitPeriods` por `galeMult: s.galeMult, maxGales: s.maxGales`, e no `return` trocar `recoveryMult: s.recoveryMult,` por `galeMult: s.galeMult, maxGales: s.maxGales, neededTicks: Math.ceil(s.minCycles * TICKS_PER_CYCLE),`.

Em `src/app/(withSidebar)/laboratorio-wl/components/digits/DigitModePanel.tsx`:
- apagar a linha 123 (`<NumField label="Multiplicador da recuperação" … />`);
- trocar o texto da linha 168 por:

```tsx
            {`Simulação com stake base de US$ 1 e o gale do laboratório (multiplicador ${String(v.galeMult).replace('.', ',')}, até ${v.maxGales} gales); `
```

- [x] **Passo 10: rodar os testes de dígitos**

Run: `npx vitest run src/__tests__/digitLab src/__tests__/bearBotUltra2DigitMode.test.tsx`
Esperado: PASS.

Run: `npx tsc --noEmit -p .`
Esperado: nenhum erro em `digitLab/`, `patternLab/types.ts`, `contracts.ts` nem `DigitModePanel.tsx`. Se aparecer `digitRecoveryMult` em outro arquivo, trocar pelo uso equivalente (`galeMult`).

- [x] **Passo 11: commit**

```bash
git add src/app/services/digitLab src/app/services/patternLab/types.ts src/app/services/patternLab/contracts.ts "src/app/(withSidebar)/laboratorio-wl/components/digits/DigitModePanel.tsx" src/__tests__/digitLabScan.test.ts src/__tests__/digitLabPeriods.test.ts src/__tests__/digitLabAnalyzer.test.ts src/__tests__/digitLabConfig.test.ts src/__tests__/bearBotUltra2DigitMode.test.tsx
git commit -m "feat(digit-lab): ranking de dígitos simula o gale do W/L; sai a recuperação imediata"
```

---

### Tarefa 3: indicação de candidatos (`nominate.ts`)

**Arquivos:**
- Criar: `src/app/services/digitLab/nominate.ts`
- Teste: `src/__tests__/digitLabNominate.test.ts`

**Interfaces:**
- Consome: `DigitRankRow` (`digitLab/types.ts`), já ordenado pelo lucro na Seleção por `rankDigitSequences`.
- Produz:
  - `export const DIGIT_PICKS_PER_SYM = 4`
  - `export interface NominateOptions { minCycles: number; perSym: number; quotaLeft: number; payoutSource: 'real' | 'fixo'; inBook(key: string, seq: string): boolean }`
  - `export function nominate(rows: DigitRankRow[], o: NominateOptions): DigitRankRow[]`

- [x] **Passo 1: teste falhando**

```ts
import { describe, it, expect } from 'vitest';
import { nominate, DIGIT_PICKS_PER_SYM, type NominateOptions } from '../app/services/digitLab/nominate';
import type { DigitRankRow, DigitSeqStats } from '../app/services/digitLab/types';

const st = (profit: number, cycles = 20): DigitSeqStats => ({ seq: '000', key: 'over:1', cycles, entries: cycles, wins: cycles, busts: 0, accuracy: 1, wilson: 0.9, profit });
const row = (seq: string, o: { consistent?: boolean; cycles?: number; key?: string } = {}): DigitRankRow => ({
  seq, key: o.key ?? 'over:1', total: st(10, o.cycles ?? 20), discovery: st(1), selection: st(1), validation: st(o.consistent === false ? -1 : 1),
  consistent: o.consistent ?? true, fellInValidation: false,
});
const OPTS: NominateOptions = { minCycles: 10, perSym: DIGIT_PICKS_PER_SYM, quotaLeft: 40, payoutSource: 'real', inBook: () => false };

describe('nominate', () => {
  it('só consistentes com ciclos mínimos, na ordem recebida, até 4', () => {
    const rows = [row('111'), row('222', { consistent: false }), row('333', { cycles: 5 }), row('444'), row('555'), row('666'), row('777')];
    expect(nominate(rows, OPTS).map(r => r.seq)).toEqual(['111', '444', '555', '666']);
  });

  it('payout fixo não indica nada', () => {
    expect(nominate([row('111')], { ...OPTS, payoutSource: 'fixo' })).toEqual([]);
  });

  it('não reindica o que já está no livro', () => {
    const r = nominate([row('111'), row('222')], { ...OPTS, inBook: (_k, s) => s === '111' });
    expect(r.map(x => x.seq)).toEqual(['222']);
  });

  it('a cota limita as indicações; cota zerada não indica', () => {
    const rows = [row('111'), row('222'), row('333')];
    expect(nominate(rows, { ...OPTS, quotaLeft: 2 }).map(r => r.seq)).toEqual(['111', '222']);
    expect(nominate(rows, { ...OPTS, quotaLeft: 0 })).toEqual([]);
  });
});
```

- [x] **Passo 2: rodar e ver falhar**

Run: `npx vitest run src/__tests__/digitLabNominate.test.ts`
Esperado: FAIL, módulo `nominate` não encontrado.

- [x] **Passo 3: implementar**

```ts
import type { DigitRankRow } from './types';

/** Indicações por volatilidade a cada recálculo (spec dígitos D4). */
export const DIGIT_PICKS_PER_SYM = 4;

export interface NominateOptions {
  minCycles: number;
  perSym: number;
  /** Vagas na cota de padrões de dígito do livro. */
  quotaLeft: number;
  /** Payout fixo é só para análise: não indica (spec 4.3). */
  payoutSource: 'real' | 'fixo';
  /** O par já está no livro (em qualquer status): não é indicado de novo. */
  inBook(key: string, seq: string): boolean;
}

/**
 * Sequências que viram candidatas à validação sombra (spec dígitos 4.3): consistentes (lucro > 0 nos
 * três períodos), com `minCycles` ciclos no histórico inteiro, fora do livro. `rows` já vem na ordem
 * do lucro na Seleção. Puro.
 */
export function nominate(rows: DigitRankRow[], o: NominateOptions): DigitRankRow[] {
  if (o.payoutSource === 'fixo') return [];
  const max = Math.min(o.perSym, Math.max(0, o.quotaLeft));
  const out: DigitRankRow[] = [];
  for (const r of rows) {
    if (out.length >= max) break;
    if (!r.consistent || r.total.cycles < o.minCycles || o.inBook(r.key, r.seq)) continue;
    out.push(r);
  }
  return out;
}
```

- [x] **Passo 4: rodar e ver passar**

Run: `npx vitest run src/__tests__/digitLabNominate.test.ts`
Esperado: PASS (4 testes).

- [x] **Passo 5: commit**

```bash
git add src/app/services/digitLab/nominate.ts src/__tests__/digitLabNominate.test.ts
git commit -m "feat(digit-lab): indicação de sequências consistentes para a validação sombra"
```

---

### Tarefa 4: livro com origem `digitos`, ranking W/L e exportação

**Arquivos:**
- Modificar: `src/app/services/patternLab/types.ts:4` (`PatternOrigin`)
- Modificar: `src/app/services/patternLab/lifecycle.ts` (tipo de `origin`, `addDigit`, `digitActiveCount`, `fresh`, restauração)
- Modificar: `src/app/services/patternLab/ranking.ts:25` e `buildSymRanking`
- Modificar: `src/app/services/patternLab/PatternLabEngine.ts:134` (`GeneratedPatternView.origin`) e `exportPatterns` (linha ~529)
- Testes: `src/__tests__/labLifecycle.test.ts`, `src/__tests__/labRanking.test.ts`

**Interfaces:**
- Consome: `patternFamily` (Tarefa 1).
- Produz:
  - `PatternOrigin = 'janela' | 'gerado' | 'manual' | 'digitos'`
  - `LabPattern.origin: Extract<PatternOrigin, 'gerado' | 'manual' | 'digitos'>`
  - `PatternBook.addDigit(sym: string, key: string, seq: string, ctx: IngestCtx): boolean`
  - `PatternBook.digitActiveCount(): number` — origem `digitos` em CANDIDATO, EM PROVA, APROVADO ou EM QUEDA.
  - `GeneratedPatternView.origin: LabPattern['origin']`

- [x] **Passo 1: testes do livro (falhando)**

No fim de `src/__tests__/labLifecycle.test.ts` (reaproveitar os imports do arquivo; acrescentar `DEFAULT_LAB_CONFIG` e `PatternStats` se ainda não estiverem importados):

```ts
describe('PatternBook — padrões de dígito (spec dígitos 4.3 e 5.5)', () => {
  const ctx = { epochOf: () => 500, seqOf: () => 0, now: 1 };

  it('addDigit cria CANDIDATO com origem digitos, corte agora e sem duplicar', () => {
    const b = new PatternBook();
    expect(b.addDigit('R_100', 'over:1', '587', ctx)).toBe(true);
    expect(b.addDigit('R_100', 'over:1', '587', ctx)).toBe(false);
    const p = b.get(patternId('R_100', 'over:1', '587'))!;
    expect(p).toMatchObject({ origin: 'digitos', status: 'candidato', cutEpoch: 500, discovery: null });
    expect(p.log[0].text).toMatch(/ranking de dígitos/);
    expect(b.digitActiveCount()).toBe(1);
  });

  it('snapshot → restore mantém a origem digitos e a sequência', () => {
    const b = new PatternBook();
    b.addDigit('R_100', 'over:1', '090', ctx);
    const b2 = new PatternBook();
    b2.restore(JSON.parse(JSON.stringify(b.snapshot())));
    expect(b2.get(patternId('R_100', 'over:1', '090'))).toMatchObject({ origin: 'digitos', pattern: '090' });
  });

  it('padrão de dígito não ocupa o limite de ativos da descoberta W/L', () => {
    const b = new PatternBook();
    b.addDigit('R_100', 'over:1', '587', ctx);
    const st: PatternStats = { occurrences: 40, wins: 38, losses: 2, rawAccuracy: 0.95, maxLossStreak: 1, minLossStreak: 1, avgLossStreak: 1, galeBusts: 0 };
    const r = b.ingest({ N: 10, candidates: [{ sym: 'R_100', key: 'over:1', pattern: 'WWLL', pValue: 0.001, stats: st }] }, ctx, { ...DEFAULT_LAB_CONFIG, maxActivePatterns: 1 });
    expect(r.added).toBe(1);
  });
});
```

Run: `npx vitest run src/__tests__/labLifecycle.test.ts`
Esperado: FAIL (`addDigit` não é função).

- [x] **Passo 2: implementar no livro**

`src/app/services/patternLab/types.ts:4`:

```ts
export type PatternOrigin = 'janela' | 'gerado' | 'manual' | 'digitos';
```

`src/app/services/patternLab/lifecycle.ts`:
- linha 63: `origin: Extract<PatternOrigin, 'gerado' | 'manual' | 'digitos'>;`
- logo depois de `addManual(...) { ... }` (linha ~197):

```ts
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
```

- em `fresh` (linha ~363), trocar o texto do log por:

```ts
      log: [{ t: ctx.now, text: origin === 'gerado' ? 'descoberto: candidato' : origin === 'digitos' ? 'indicado pelo ranking de dígitos: candidato' : 'adicionado à validação (manual)' }],
```

- em `normalizePattern` (restauração, linha ~455): trocar `if (!/^[WL]+$/.test(x.pattern) || …` por `if (!/^([WL]+|\d{3})$/.test(x.pattern) || …` e a linha da origem (~468) por:

```ts
    origin: x.origin === 'manual' ? 'manual' : x.origin === 'digitos' ? 'digitos' : 'gerado',
```

Run: `npx vitest run src/__tests__/labLifecycle.test.ts`
Esperado: PASS.

- [x] **Passo 3: teste do ranking W/L (falhando)**

No fim de `src/__tests__/labRanking.test.ts` (usa o `engineWith` do próprio arquivo; o `g` é o mesmo do teste da dívida 43, com `pattern: '587'`):

```ts
describe('buildSymRanking — padrões de dígito ficam fora do card W/L', () => {
  it('APROVADO de dígito não entra nos Validados', () => {
    const e = engineWith([]);
    const v = e.getView().syms.R_100;
    const validation = { entries: 6, wins: 3, losses: 3, llr: 3, busts: 0, unitPnl: 0.1, discarded: 0, lossRun: 0, lossRuns: 0, lossRunTotal: 0, maxLossRun: 0, minLossRun: 0 };
    const g = {
      id: 'R_100|over:1|587', sym: 'R_100', key: 'over:1', pattern: '587', origin: 'digitos' as const, status: 'aprovado' as const,
      pinned: false, cutEpoch: 0, createdAt: 0, pValue: null, discovery: null,
      validation, sprt: { llr: 3, A: 2.77, B: -1.56, entries: 6 },
      validatedAccuracy: 0.9, validatedWilson: 0.5, validatedMargin: 0.01, validatedExpectation: 0.01, rejections: 0,
    };
    expect(buildSymRanking(v, { topN: 5, contractFilter: null, maxGales: 2, galeMult: 2 }, [g as never]).validated).toEqual([]);
  });
});
```

Run: `npx vitest run src/__tests__/labRanking.test.ts`
Esperado: FAIL (a linha de `587` aparece nos Validados).

- [x] **Passo 4: implementar no ranking, na view e na exportação**

`src/app/services/patternLab/ranking.ts`:
- `import { patternFamily } from './patternKind';`
- linha 25: `const ORIGIN_ORDER: PatternOrigin[] = ['janela', 'gerado', 'manual', 'digitos'];`
- em `buildSymRanking`, trocar a linha do `mine` por:

```ts
  // padrões de dígito têm a própria tabela no modo Dígitos (spec dígitos 6)
  const mine = book.filter(g => g.sym === view.sym && costByKey.has(g.key) && patternFamily(g.pattern) === 'wl');
```

`src/app/services/patternLab/PatternLabEngine.ts`:
- linha 134: `origin: LabPattern['origin'];`
- `exportPatterns` (o JSON de exportação só conhece `gerado` e `manual`; a importação recusa sequências de dígito):

```ts
  exportPatterns(): string {
    return serializePatterns(this.book.list().filter((p): p is LabPattern & { origin: 'gerado' | 'manual' } => p.origin !== 'digitos'));
  }
```

Run: `npx vitest run src/__tests__/labRanking.test.ts src/__tests__/labLifecycle.test.ts`
Esperado: PASS.

Run: `npx tsc --noEmit -p .`
Esperado: sem erros novos (a origem nova é aceita em `GeneratedTab`, que mostra `p.origin` como texto).

- [x] **Passo 5: commit**

```bash
git add src/app/services/patternLab/types.ts src/app/services/patternLab/lifecycle.ts src/app/services/patternLab/ranking.ts src/app/services/patternLab/PatternLabEngine.ts src/__tests__/labLifecycle.test.ts src/__tests__/labRanking.test.ts
git commit -m "feat(pattern-lab): livro aceita sequências de dígito (origem digitos, cota própria)"
```

---

### Tarefa 5: validação sombra reconhece sequência de dígitos

**Arquivos:**
- Modificar: `src/app/services/patternLab/validation.ts` (`Runtime`, `state`, `step`, `tryOpen`)
- Teste: `src/__tests__/labValidation.test.ts`

**Interfaces:**
- Consome: `formsNow` (Tarefa 1), `PatternBook.addDigit` (Tarefa 4).

- [x] **Passo 1: teste falhando**

No fim de `src/__tests__/labValidation.test.ts`:

```ts
describe('ShadowValidator — sequência de dígitos (spec dígitos 5.3)', () => {
  function digitSetup() {
    const cfgT = { ...cfg };
    const book = new PatternBook();
    book.addDigit('R_100', 'over:1', '587', { epochOf: () => CUT, seqOf: () => 0, now: NOW });
    const v = new ShadowValidator();
    let epoch = CUT, seq = 0;
    const feed = (digits: number[]) => digits.forEach(d => {
      seq++; epoch++;
      v.onTick('R_100', epoch, d, { book, cfg: cfgT, payoutFor: () => 0.2, seq, now: NOW + seq });
    });
    return { book, feed, id: patternId('R_100', 'over:1', '587') };
  }

  it('dispara na formação depois do corte e liquida no tick seguinte', () => {
    const t = digitSetup();
    t.feed([5, 8, 7]);
    expect(t.book.get(t.id)!.validation.entries).toBe(0); // entrada aberta
    t.feed([9]);
    expect(t.book.get(t.id)!.validation).toMatchObject({ entries: 1, wins: 1 });
  });

  it('LOSS: o gale espera a próxima formação', () => {
    const t = digitSetup();
    t.feed([5, 8, 7, 0]);           // LOSS no nível 0
    t.feed([3, 3, 3]);              // sem formação: nada
    expect(t.book.get(t.id)!.validation.entries).toBe(1);
    t.feed([5, 8, 7, 9]);           // forma de novo: WIN no gale
    expect(t.book.get(t.id)!.validation).toMatchObject({ entries: 2, wins: 1, busts: 0 });
  });

  it('dígitos antes do corte não formam a sequência', () => {
    const book = new PatternBook();
    book.addDigit('R_100', 'over:1', '587', { epochOf: () => CUT, seqOf: () => 0, now: NOW });
    const v = new ShadowValidator();
    const ctx = (seq: number) => ({ book, cfg, payoutFor: () => 0.2, seq, now: NOW + seq });
    v.onTick('R_100', CUT - 1, 5, ctx(1));
    v.onTick('R_100', CUT, 8, ctx(2));
    v.onTick('R_100', CUT + 1, 7, ctx(3)); // só o 7 é pós-corte: não forma
    v.onTick('R_100', CUT + 2, 9, ctx(4));
    expect(book.get(patternId('R_100', 'over:1', '587'))!.validation.entries).toBe(0);
  });
});
```

Run: `npx vitest run src/__tests__/labValidation.test.ts`
Esperado: FAIL no primeiro teste (`entries` 0: a sombra compara `587` com W/L).

- [x] **Passo 2: implementar**

`src/app/services/patternLab/validation.ts`:
- `import { formsNow } from './patternKind';`
- em `interface Runtime`, depois de `tail: boolean[];`:

```ts
  /** Dígitos crus pós-corte, no máximo os últimos 8 (padrões de dígito). */
  digits: number[];
```

- em `state`, incluir `digits: []` no objeto novo:

```ts
      r = { cutEpoch: p.cutEpoch, tail: [], digits: [], sinceEntry: Infinity, level: 0, cycle: null, pending: null };
```

- em `step`, renomear o parâmetro `_digit` para `digit` e, logo depois do `if (r.tail.length > MAX_TAIL) r.tail.shift();`:

```ts
    r.digits.push(digit);
    if (r.digits.length > MAX_TAIL) r.digits.shift();
```

- em `tryOpen`, substituir as três primeiras linhas (cálculo de `L`, checagem de tamanho e o laço de comparação) por:

```ts
    if (r.sinceEntry < p.pattern.length || !formsNow(p.pattern, r.tail, r.digits)) return;
```

- [x] **Passo 3: rodar**

Run: `npx vitest run src/__tests__/labValidation.test.ts`
Esperado: PASS (testes antigos e os 3 novos).

- [x] **Passo 4: commit**

```bash
git add src/app/services/patternLab/validation.ts src/__tests__/labValidation.test.ts
git commit -m "feat(pattern-lab): validação sombra reconhece a formação de sequências de dígito"
```

---

### Tarefa 6: operador aceita sequência de dígitos

**Arquivos:**
- Modificar: `src/app/services/patternLab/decision.ts` (`checkSel`, campo `digits`, `select`, `prime`, `clear`, `restoreState`, `dropRestored`, `onTick`, `tryOpen`)
- Teste: criar `src/__tests__/labOperatorDigits.test.ts`

**Interfaces:**
- Consome: `isDigitPattern`, `formsNow` (Tarefa 1).
- Produz: `PaperOperator.select`, `adopt`, `restoreState` aceitam `pattern` de 3 dígitos.

- [x] **Passo 1: teste falhando**

```ts
import { describe, it, expect } from 'vitest';
import { PaperOperator, type OperatorTickCtx } from '../app/services/patternLab/decision';
import { PaperLedger } from '../app/services/patternLab/ledger';

const ctx = (): OperatorTickCtx => ({
  payout: 0.2, params: { stake: 1, galeMult: 2, maxGales: 1, stopWin: 1000, stopLoss: 1000 },
  now: '2026-12-11T12:00:00.000Z', seq: 0, metaFor: () => ({}) as never,
});
const run = (op: PaperOperator, ds: number[]) => ds.map(d => op.onTick('R_100', d, ctx())).filter(Boolean);

describe('PaperOperator — sequência de dígitos', () => {
  it('trava 587, entra na formação e liquida no tick seguinte', () => {
    const op = new PaperOperator(new PaperLedger(100));
    expect(op.select({ sym: 'R_100', key: 'over:1', pattern: '587' }, [1, 2, 3])).toEqual({ ok: true });
    expect(run(op, [5, 8])).toHaveLength(0);
    run(op, [7]);
    expect(op.phase()).toBe('pending');
    const [rec] = run(op, [9]);
    expect(rec).toMatchObject({ pattern: '587', result: 'WIN', stake: 1 });
  });

  it('LOSS: o gale espera 587 de novo (não entra no tick seguinte)', () => {
    const op = new PaperOperator(new PaperLedger(100));
    op.select({ sym: 'R_100', key: 'over:1', pattern: '587' }, []);
    run(op, [5, 8, 7, 0]);
    expect(op.galeLevel).toBe(1);
    run(op, [3, 3, 3]);
    expect(op.phase()).not.toBe('pending');
    const recs = run(op, [5, 8, 7, 9]);
    expect(recs[0]).toMatchObject({ result: 'WIN', stake: 2, galeLevel: 1 });
  });

  it('seleção restaurada de dígito volta e entra na próxima formação (recarga da página)', () => {
    const op = new PaperOperator(new PaperLedger(100));
    op.restoreState({ selection: { sym: 'R_100', key: 'over:1', pattern: '587' }, galeLevel: 0 });
    expect(op.selection).toMatchObject({ pattern: '587' });
    op.prime('R_100', [4, 4, 5, 8]);
    run(op, [7]);
    expect(op.phase()).toBe('pending');
  });

  it('formato inválido continua recusado', () => {
    const op = new PaperOperator(new PaperLedger(100));
    expect(op.select({ sym: 'R_100', key: 'over:1', pattern: '58' }, []).ok).toBe(false);
  });
});
```

Conferir o nome da fase no tipo `OperatorPhase` (`'idle' | 'waiting' | 'pending' | 'stopped'`) e o construtor de `PaperLedger` em `ledger.ts`; se o construtor pedir outro argumento, usar o que `PatternLabEngine` passa (`this.cfg.paperBalanceStart`).

Run: `npx vitest run src/__tests__/labOperatorDigits.test.ts`
Esperado: FAIL no primeiro teste (`select` recusa `587`: "Use apenas W e L.").

- [x] **Passo 2: implementar**

`src/app/services/patternLab/decision.ts`:
- `import { formsNow, isDigitPattern } from './patternKind';`
- campo novo, logo depois de `private results: boolean[] = [];`:

```ts
  /** Últimos dígitos crus do sym selecionado (padrões de dígito). */
  private digits: number[] = [];
```

- `checkSel`:

```ts
  private checkSel(sel: OperatorSelection): { ok: true; pattern: string } | { ok: false; reason: string } {
    const digits = isDigitPattern(sel.pattern);
    const pattern = digits ? sel.pattern : normalizePattern(sel.pattern);
    const bad = digits ? null : validatePattern(pattern, MIN_PATTERN, MAX_PATTERN);
    if (bad) return { ok: false, reason: bad };
    const { kind, barrier } = toDerivContract(sel.key);
    const badContract = validateContract({ kind, digit: barrier });
    if (badContract || !/^(over|under|differ):\d$/.test(sel.key)) return { ok: false, reason: badContract ?? 'Contrato inválido.' };
    return { ok: true, pattern };
  }
```

- `select`: depois de `this.results = recentDigits.slice(-MAX_PATTERN).map(…)`, acrescentar `this.digits = recentDigits.slice(-MAX_PATTERN);`
- `prime`: depois da linha que preenche `this.results`, acrescentar `this.digits = recentDigits.slice(-MAX_PATTERN);`
- `clear`, `restoreState` e `dropRestored`: em cada um, ao lado de `this.results = [];`, acrescentar `this.digits = [];`
- `onTick`: depois de `if (this.results.length > MAX_PATTERN) this.results.shift();`:

```ts
    this.digits.push(digit);
    if (this.digits.length > MAX_PATTERN) this.digits.shift();
```

- `tryOpen`: substituir as quatro primeiras linhas (`const L`, a checagem de tamanho/`sinceEntry`, `const tail` e o laço) por:

```ts
    if (this.sinceEntry < sel.pattern.length || !formsNow(sel.pattern, this.results, this.digits)) return;
```

- [x] **Passo 3: rodar**

Run: `npx vitest run src/__tests__/labOperatorDigits.test.ts src/__tests__/labEnginePaper.test.ts src/__tests__/labDecision.test.ts`
Esperado: PASS. Os testes W/L existentes passam sem alteração (se `labDecision.test.ts` não existir, rodar `npx vitest run src/__tests__/lab` inteiro).

- [x] **Passo 4: commit**

```bash
git add src/app/services/patternLab/decision.ts src/__tests__/labOperatorDigits.test.ts
git commit -m "feat(pattern-lab): operador do papel aceita sequência de 3 dígitos"
```

---

### Tarefa 7: engine — análise das 7 volatilidades, indicação, modo e REAL da fase 1

**Arquivos:**
- Modificar: `src/app/services/patternLab/PatternLabEngine.ts`
- Modificar: `src/app/hooks/useBearPatternLab.ts` (`LabActions` e `actions`)
- Modificar: `src/app/(withSidebar)/laboratorio-wl/components/PatternLabPanel.tsx` (`NO_ACTIONS`)
- Teste: criar `src/__tests__/labEngineDigits.test.ts`

**Interfaces:**
- Consome: `DigitLabAnalyzer`, `digitSettingsOf`, `DigitLabView` (Tarefa 2); `nominate`, `DIGIT_PICKS_PER_SYM` (Tarefa 3); `addDigit`, `digitActiveCount` (Tarefa 4); `patternFamily` (Tarefa 1).
- Produz (em `PatternLabEngine.ts`):
  - `export const DIGITS_PAPER_ONLY = 'Padrões de dígito operam só em papel nesta versão.'`
  - `export interface DigitPatternRow { id: string; key: string; seq: string; status: LabStatus; cycles: number | null; profit: [number | null, number | null, number | null]; validationEntries: number; validatedAccuracy: number | null; forming: boolean }`
  - `export interface DigitSymView { sym: string; ticks: number; neededTicks: number; payoutSource: 'real' | 'fixo'; patterns: DigitPatternRow[]; reason: string | null }`
  - `LabView.digits: Record<string, DigitSymView>`
  - `analyzeDigitsNow(): void`
  - `analysisModeBlock(mode: LabConfig['analysisMode']): string | null`
  - `LabActions.requestAnalysisMode(mode: LabConfig['analysisMode']): { ok: true } | { ok: false; reason: string }`
  - `LabActions.analyzeDigitsNow(): void`

- [x] **Passo 1: teste falhando**

```ts
import { describe, it, expect } from 'vitest';
import { PatternLabEngine, DIGITS_PAPER_ONLY, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';

const SYM = 'R_100', KEY = 'over:1';
// Over 1 ganha com 5, 8, 7 e 9: 587, 879, 795 e 958 são lucrativos nos três períodos
const BLOCK = [5, 8, 7, 9];
const ONLY_OVER1: LabConfig['contracts'] = [{ id: 'c1', kind: 'over', digit: 1, enabled: true }];
let epoch = 1000;

function make(over: Partial<LabConfig> = {}, blocks = 300) {
  epoch = 1000;
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, contracts: ONLY_OVER1, digitMinCycles: 1, ...over },
    { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 11, 12), seed: 7 },
  );
  const seed = Array.from({ length: blocks }, () => BLOCK).flat();
  e.seed(SYM, seed.map(d => ({ sym: SYM, epoch: epoch++, digit: d })));
  e.setPayout(SYM, KEY, 0.2);
  return e;
}
const feed = (e: PatternLabEngine, ds: number[]) => ds.forEach(d => e.onTick({ sym: SYM, epoch: epoch++, digit: d }));
const digitPatterns = (e: PatternLabEngine) => e.getView().generated.patterns.filter(p => p.origin === 'digitos').map(p => p.pattern).sort();
const BRIDGE = { fire: () => true, gate: () => null, available: () => null, resetGale: () => {}, holdClassic: () => {} } as RealBridge;

describe('engine — indicação de dígitos', () => {
  it('o primeiro tick analisa a volatilidade e indica as consistentes como CANDIDATO', () => {
    const e = make();
    feed(e, [5]);
    expect(digitPatterns(e)).toEqual(['587', '795', '879', '958']);
    const d = e.getView().digits[SYM];
    expect(d.patterns).toHaveLength(4);
    expect(d.patterns.every(p => p.status === 'candidato' && (p.profit[2] ?? 0) > 0)).toBe(true);
    expect(d.reason).toBeNull();
    expect(e.getView().digits.R_75.reason).toBe('Aguardando a primeira análise.');
  });

  it('cota cheia limita as indicações', () => {
    const e = make({ digitMaxActive: 2 });
    feed(e, [5]);
    expect(digitPatterns(e)).toHaveLength(2);
    e.analyzeDigitsNow();
    expect(digitPatterns(e)).toHaveLength(2);
  });

  it('payout fixo não indica e o card diz por quê', () => {
    const e = make({ digitPayout: 0.2 });
    feed(e, [5]);
    expect(digitPatterns(e)).toEqual([]);
    expect(e.getView().digits[SYM].reason).toBe('Payout fixo: indicação desligada.');
  });

  it('a validação sombra conta as entradas depois do corte', () => {
    const e = make();
    feed(e, [5]);
    feed(e, Array.from({ length: 20 }, () => BLOCK).flat().slice(1).concat([5]));
    const p = e.getView().generated.patterns.find(x => x.pattern === '587')!;
    expect(p.validation.entries).toBeGreaterThan(0);
  });
});

describe('engine — modo que opera (spec dígitos D5)', () => {
  it('manual: no W/L recusa sequência; no Dígitos opera 587 em papel', () => {
    const e = make();
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: '587' })).toEqual({ ok: false, reason: 'Padrão de dígito: troque para o modo Dígitos.' });
    e.updateConfig({ analysisMode: 'digits' });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' })).toEqual({ ok: false, reason: 'Padrão W/L: troque para o modo W/L.' });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: '587' })).toEqual({ ok: true });
    feed(e, [5, 8, 7]);
    expect(e.getView().paper.phase).toBe('pending');
    feed(e, [9]);
    expect(e.getView().paper.records[0]).toMatchObject({ pattern: '587', result: 'WIN' });
  });

  it('troca de modo recusada com ciclo aberto', () => {
    const e = make();
    e.updateConfig({ analysisMode: 'digits' });
    e.selectManual({ sym: SYM, key: KEY, pattern: '587' });
    feed(e, [5, 8, 7]);
    expect(e.analysisModeBlock('wl')).toBe('Ciclo em andamento: termine o gale antes de trocar de modo.');
    expect(e.analysisModeBlock('digits')).toBeNull(); // o mesmo modo nunca é recusado
  });

  it('trocar de modo solta a seleção manual da outra família', () => {
    const e = make();
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' }).ok).toBe(true);
    e.updateConfig({ analysisMode: 'digits' });
    expect(e.getView().paper.selection).toBeNull();
  });

  it('automático: candidatos só da família do modo ativo', () => {
    const e = make();
    feed(e, [5]);
    const fams = () => (e as unknown as { autoCandidates(): { pattern: string }[] }).autoCandidates().map(c => c.pattern);
    expect(fams().some(p => /^\d{3}$/.test(p))).toBe(false);
    e.updateConfig({ analysisMode: 'digits' });
    expect(fams().length).toBe(4);
    expect(fams().every(p => /^\d{3}$/.test(p))).toBe(true);
  });
});

describe('engine — REAL na fase 1 (spec dígitos D8)', () => {
  it('REAL recusado no modo Dígitos', () => {
    const e = make();
    e.setRealBridge(BRIDGE);
    e.updateConfig({ analysisMode: 'digits' });
    expect(e.requestMode('REAL')).toEqual({ ok: false, reason: DIGITS_PAPER_ONLY });
  });

  it('com REAL ligado, trocar para Dígitos é recusado', () => {
    const e = make();
    e.setRealBridge(BRIDGE);
    expect(e.requestMode('REAL').ok).toBe(true);
    expect(e.analysisModeBlock('digits')).toBe(DIGITS_PAPER_ONLY);
  });
});
```

Conferir em `PaperView` os nomes `phase`, `records` e `selection` (são os que `labEnginePaper.test.ts` e `VolatilityCard.tsx` já usam).

Run: `npx vitest run src/__tests__/labEngineDigits.test.ts`
Esperado: FAIL (`DIGITS_PAPER_ONLY` undefined; `getView().digits` undefined).

- [x] **Passo 2: tipos e campos no engine**

Imports novos em `PatternLabEngine.ts`:

```ts
import { DigitLabAnalyzer, digitSettingsOf, type DigitLabView } from '../digitLab/DigitLabAnalyzer';
import { nominate, DIGIT_PICKS_PER_SYM } from '../digitLab/nominate';
import { patternFamily } from './patternKind';
```

Depois da interface `VirtualLossItem`:

```ts
/** Recusa do REAL para padrões de dígito na fase 1 (spec dígitos D8). */
export const DIGITS_PAPER_ONLY = 'Padrões de dígito operam só em papel nesta versão.';

/** Linha de um padrão de dígito do livro no card da volatilidade (spec dígitos 6). */
export interface DigitPatternRow {
  id: string;
  key: string;
  seq: string;
  status: LabStatus;
  /** Ciclos no histórico inteiro, do último ranking; null se a sequência saiu do ranking. */
  cycles: number | null;
  /** Lucro na Descoberta, na Seleção e na Validação, do último ranking. */
  profit: [number | null, number | null, number | null];
  validationEntries: number;
  validatedAccuracy: number | null;
  /** Os 2 últimos dígitos batem com o começo da sequência: falta 1 tick para formar. */
  forming: boolean;
}

export interface DigitSymView {
  sym: string;
  ticks: number;
  neededTicks: number;
  payoutSource: 'real' | 'fixo';
  patterns: DigitPatternRow[];
  /** Por que não há padrão de dígito desta volatilidade no livro; null quando há. */
  reason: string | null;
}
```

Em `LabView`, acrescentar:

```ts
  /** Modo Dígitos: padrões de dígito do livro e o estado da análise, por volatilidade. */
  digits: Record<string, DigitSymView>;
```

Campos novos na classe (junto de `private vlPending`):

```ts
  /** Análise de dígitos das 7 volatilidades (spec dígitos 4.4); roda nos dois modos. */
  private digitAnalyzer: DigitLabAnalyzer;
  /** Último ranking de dígitos de cada sym (a identidade muda só quando recalcula). */
  private digitViews: Record<string, DigitLabView> = {};
```

No construtor, depois de `this.vl = …`:

```ts
    this.digitAnalyzer = new DigitLabAnalyzer(this, digitSettingsOf(this.cfg));
```

- [x] **Passo 3: análise e indicação no tick**

Em `onTick`, logo depois do `try { this.runPaper(t, triggered); } catch { … }`:

```ts
    this.runDigits(t.sym);
```

Métodos novos (seção `// ── interno ──`):

```ts
  /** Recalcula o ranking de dígitos do sym quando o analisador decide e indica os candidatos. */
  private runDigits(sym: string, force = false): void {
    try {
      const v = this.digitAnalyzer.view(sym, force);
      if (v === this.digitViews[sym]) return;
      this.digitViews[sym] = v;
      this.bump(sym);
      const picks = nominate(v.rows, {
        minCycles: this.cfg.digitMinCycles, perSym: DIGIT_PICKS_PER_SYM,
        quotaLeft: this.cfg.digitMaxActive - this.book.digitActiveCount(),
        payoutSource: v.payoutSource,
        inBook: (key, seq) => this.book.get(patternId(sym, key, seq)) !== undefined,
      });
      const ctx = this.ingestCtx();
      let added = 0;
      for (const r of picks) if (this.book.addDigit(sym, r.key, r.seq, ctx)) added++;
      if (added) this.touchLab(false);
    } catch {
      // a análise de dígitos nunca pode parar a gravação dos ticks
    }
  }

  private buildDigitSymView(sym: string): DigitSymView {
    const v = this.digitViews[sym];
    const byPair = new Map((v?.rows ?? []).map(r => [`${r.key}|${r.seq}`, r]));
    const last = (this.history[sym] ?? []).slice(-2).map(t => t.digit);
    const patterns: DigitPatternRow[] = this.book.list()
      .filter(p => p.sym === sym && p.origin === 'digitos' && (p.status === 'candidato' || p.status === 'em_prova' || p.status === 'aprovado' || p.status === 'em_queda'))
      .map((p): DigitPatternRow => {
        const r = byPair.get(`${p.key}|${p.pattern}`);
        const e = p.validation.entries;
        return {
          id: p.id, key: p.key, seq: p.pattern, status: p.status,
          cycles: r?.total.cycles ?? null,
          profit: [r?.discovery?.profit ?? null, r?.selection?.profit ?? null, r?.validation?.profit ?? null],
          validationEntries: e, validatedAccuracy: e ? p.validation.wins / e : null,
          forming: last.length === 2 && last[0] === p.pattern.charCodeAt(0) - 48 && last[1] === p.pattern.charCodeAt(1) - 48,
        };
      });
    const ORDER: Record<string, number> = { aprovado: 0, em_queda: 1, em_prova: 2, candidato: 3 };
    patterns.sort((a, b) => (ORDER[a.status] - ORDER[b.status]) || ((b.profit[1] ?? -Infinity) - (a.profit[1] ?? -Infinity)));
    const ticks = v?.ticks ?? 0;
    const neededTicks = v?.neededTicks ?? 0;
    let reason: string | null = null;
    if (!patterns.length) {
      if (!v) reason = 'Aguardando a primeira análise.';
      else if (v.reason) reason = v.reason;
      else if (v.payoutSource === 'fixo') reason = 'Payout fixo: indicação desligada.';
      else if (ticks < neededTicks) reason = `Histórico curto: ${ticks} ticks; para ${this.cfg.digitMinCycles} ciclos por sequência são precisos cerca de ${neededTicks}.`;
      else if (this.book.digitActiveCount() >= this.cfg.digitMaxActive) reason = 'Cota de padrões de dígito cheia.';
      else reason = 'Nenhuma sequência consistente nos três períodos.';
    }
    return { sym, ticks, neededTicks, payoutSource: v?.payoutSource ?? (this.cfg.digitPayout === null ? 'real' : 'fixo'), patterns, reason };
  }
```

Método público (perto de `generateNow`):

```ts
  /** "Analisar agora" do modo Dígitos: recalcula as 7 volatilidades e indica. */
  analyzeDigitsNow(): void {
    for (const m of MARKETS) this.runDigits(m.sym, true);
    this.notify();
  }
```

Em `getView`, incluir no objeto `view`:

```ts
      digits: Object.fromEntries(MARKETS.map(m => [m.sym, this.buildDigitSymView(m.sym)])),
```

Em `updateConfig`, depois de `this.vl.configure(vlConfigOf(this.cfg));`:

```ts
    this.digitAnalyzer.configure(digitSettingsOf(this.cfg));
```

- [x] **Passo 4: modo que opera, manual, automático e REAL**

Método público (perto de `requestMode`):

```ts
  /** Por que não trocar o modo que opera agora; null = pode (spec dígitos D5 e D8). */
  analysisModeBlock(mode: LabConfig['analysisMode']): string | null {
    if (mode === this.cfg.analysisMode) return null;
    const op = this.operator;
    if (op.hasPending() || op.galeLevel > 0) return 'Ciclo em andamento: termine o gale antes de trocar de modo.';
    if (mode === 'digits' && (op.mode === 'REAL' || this.pendingMode === 'REAL')) return DIGITS_PAPER_ONLY;
    return null;
  }
```

Em `updateConfig`: guardar `const prevMode = this.cfg.analysisMode;` na primeira linha e, depois do `this.digitAnalyzer.configure(...)`:

```ts
    // o modo que opera mudou: a seleção manual da outra família não pode mais operar (sem ciclo aberto)
    if (prevMode !== this.cfg.analysisMode) {
      const sel = this.operator.selection;
      if (sel && patternFamily(sel.pattern) !== this.cfg.analysisMode && this.operator.clear().ok) this.touchPaper();
    }
```

`selectManual`: substituir as linhas `const bad = validatePattern(…)`, `if (bad) …` e `const pat = normalizePattern(sel.pattern);` por:

```ts
    const fam = patternFamily(sel.pattern);
    if (fam !== this.cfg.analysisMode) {
      return { ok: false, reason: fam === 'digits' ? 'Padrão de dígito: troque para o modo Dígitos.' : 'Padrão W/L: troque para o modo W/L.' };
    }
    if (fam === 'wl') {
      const bad = validatePattern(sel.pattern, this.cfg.minLen, this.cfg.maxLen);
      if (bad) return { ok: false, reason: bad };
    }
    const pat = fam === 'digits' ? sel.pattern : normalizePattern(sel.pattern);
```

`autoCandidates`: trocar `return this.book.list().map(…)` por `return this.book.list().filter(p => patternFamily(p.pattern) === this.cfg.analysisMode).map(…)`.

`requestMode`: primeira linha do método:

```ts
    if (mode === 'REAL' && this.cfg.analysisMode === 'digits') return { ok: false, reason: DIGITS_PAPER_ONLY };
```

`buildSymView` (card W/L): trocar `const book = this.book.list().filter(p => p.sym === sym && p.status !== 'reprovado');` por:

```ts
    const book = this.book.list().filter(p => p.sym === sym && p.status !== 'reprovado' && patternFamily(p.pattern) === 'wl');
```

`buildPatternMeta`: trocar a atribuição de `origins` por:

```ts
    const origins: PatternOrigin[] = patternFamily(sel.pattern) === 'digits' ? ['digitos'] : row?.origins
      ?? (this.manualFor(sel.key).includes(sel.pattern) ? ['manual'] : ['janela']);
```

- [x] **Passo 5: rodar o engine**

Run: `npx vitest run src/__tests__/labEngineDigits.test.ts`
Esperado: PASS (10 testes). Se "a validação sombra conta as entradas" falhar com 0, conferir que o corte é o epoch do tick da indicação e que o `feed` seguinte continua o bloco (o último dígito alimentado foi 5).

- [x] **Passo 6: ações no hook**

`src/app/hooks/useBearPatternLab.ts`, em `LabActions`:

```ts
  /** Troca o modo que opera (W/L | Dígitos); recusa com ciclo aberto ou com REAL na fase 1. */
  requestAnalysisMode(mode: LabConfig['analysisMode']): { ok: true } | { ok: false; reason: string };
  /** "Analisar agora" do modo Dígitos. */
  analyzeDigitsNow(): void;
```

No objeto `actions`:

```ts
    requestAnalysisMode: (mode) => {
      const why = runtimeRef.current?.engine?.analysisModeBlock(mode) ?? null;
      if (why) return { ok: false, reason: why };
      updateConfig({ analysisMode: mode }); // sem engine (laboratório desligado) não há ciclo: troca direto
      return { ok: true };
    },
    analyzeDigitsNow: () => { runtimeRef.current?.engine?.analyzeDigitsNow(); },
```

`PatternLabPanel.tsx`, em `NO_ACTIONS`:

```ts
  requestAnalysisMode: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
  analyzeDigitsNow: () => {},
```

Run: `npx tsc --noEmit -p .`
Esperado: só erros em objetos de teste tipados como `LabActions` (ex.: `actionsFor` em `bearBotUltra2LabPhase2UI.test.tsx`). Em cada um, acrescentar as duas propriedades com o mesmo formato de `NO_ACTIONS`, e rodar de novo até zerar.

- [x] **Passo 7: suíte do laboratório**

Run: `npx vitest run src/__tests__/lab src/__tests__/digitLab src/__tests__/bearBotUltra2Lab`
Esperado: PASS. Falha só de tempo (`labEngine` desempenho) com a máquina carregada: rodar o arquivo sozinho e anotar no log.

- [x] **Passo 8: commit**

```bash
git add src/app/services/patternLab/PatternLabEngine.ts src/app/hooks/useBearPatternLab.ts "src/app/(withSidebar)/laboratorio-wl/components/PatternLabPanel.tsx" src/__tests__/labEngineDigits.test.ts
git add -u src/__tests__
git commit -m "feat(pattern-lab): engine analisa dígitos nas 7 volatilidades, indica candidatos e escolhe o modo que opera"
```

(`git add -u src/__tests__` só pega testes já versionados que receberam as duas ações novas; conferir com `git diff --cached --stat` antes do commit.)

---

### Tarefa 8: tela do modo Dígitos nos cards

**Arquivos:**
- Criar: `src/app/(withSidebar)/laboratorio-wl/components/digits/DigitToolbar.tsx`
- Criar: `src/app/(withSidebar)/laboratorio-wl/components/digits/DigitPatternTable.tsx`
- Modificar: `src/app/(withSidebar)/laboratorio-wl/components/VolatilityCard.tsx` (props `digit` e `vlItems`)
- Modificar: `src/app/(withSidebar)/laboratorio-wl/components/PatternLabPanel.tsx` (seletor e ramo Dígitos)
- Modificar: `src/app/(withSidebar)/laboratorio-wl/components/labHints.ts`
- Modificar: `src/app/(withSidebar)/laboratorio-wl/LaboratorioWL.tsx` (sai `getDigitView`)
- Modificar: `src/app/hooks/useBearPatternLab.ts` (sai `getDigitView`, `digitRef` e o import do analisador)
- Modificar: `src/app/services/digitLab/DigitLabAnalyzer.ts` (saem `interesting`, `others`, `expectedCyclesPerSeq`)
- Apagar: `src/app/(withSidebar)/laboratorio-wl/components/digits/DigitModePanel.tsx`, `src/__tests__/bearBotUltra2DigitMode.test.tsx`
- Testes: criar `src/__tests__/labDigitCards.test.tsx`; ajustar `src/__tests__/labHook.test.tsx` (teste de `getDigitView`), `src/__tests__/labStandalone.test.tsx:51`, `src/__tests__/digitLabAnalyzer.test.ts` (teste "interessantes")

**Interfaces:**
- Consome: `DigitSymView`, `DigitPatternRow`, `VirtualLossItem`, `PaperView` (Tarefa 7); `LabActions.requestAnalysisMode`, `analyzeDigitsNow` (Tarefa 7).
- Produz: `VolatilityCard` com `digit?: DigitSymView` e `vlItems?: VirtualLossItem[]`.

- [x] **Passo 1: teste da tela (falhando)**

Ler `src/__tests__/labStandalone.test.tsx` e `src/__tests__/labCardSpec.test.tsx` para copiar o jeito de renderizar `PatternLabPanel` com uma `LabView` falsa (`render(<PatternLabPanel … />)`, `screen`). Criar `src/__tests__/labDigitCards.test.tsx`:

```tsx
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';
import type { LabActions } from '../app/hooks/useBearPatternLab';

afterEach(cleanup);

const ONLY_OVER1: LabConfig['contracts'] = [{ id: 'c1', kind: 'over', digit: 1, enabled: true }];

function labWithDigits(over: Partial<LabConfig> = {}) {
  const cfg = { ...DEFAULT_LAB_CONFIG, labOn: true, contracts: ONLY_OVER1, digitMinCycles: 1, analysisMode: 'digits' as const, ...over };
  const e = new PatternLabEngine(cfg, { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 11, 12), seed: 7 });
  let epoch = 1000;
  const seed = Array.from({ length: 300 }, () => [5, 8, 7, 9]).flat();
  e.seed('R_100', seed.map(d => ({ sym: 'R_100', epoch: epoch++, digit: d })));
  e.setPayout('R_100', 'over:1', 0.2);
  e.onTick({ sym: 'R_100', epoch: epoch++, digit: 5 });
  return { e, cfg };
}

function renderPanel(over: Partial<LabConfig> = {}, actionsOver: Partial<LabActions> = {}) {
  const { e, cfg } = labWithDigits(over);
  const actions = {
    selectManual: vi.fn((sel) => e.selectManual(sel)),
    requestAnalysisMode: vi.fn(() => ({ ok: true as const })),
    analyzeDigitsNow: vi.fn(),
    releasePause: vi.fn(),
    ...actionsOver,
  } as unknown as LabActions;
  render(<PatternLabPanel config={cfg} updateConfig={vi.fn()} view={e.getView()} status={{ phase: 'ready' } as never} getRngHealth={() => null} hasAccount actions={actions} />);
  return { e, actions };
}

describe('modo Dígitos nos cards (spec dígitos 6)', () => {
  it('o card da volatilidade lista as sequências do livro com status, períodos e botão de operar', () => {
    renderPanel();
    const card = screen.getByTestId('vol-card-R_100');
    const rows = within(card).getAllByTestId('digit-row');
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText(/CANDIDATO/i)).toBeTruthy();
    expect(within(card).getAllByRole('button', { name: /Operar em papel/ }).length).toBe(4);
    expect(screen.queryByTestId('digit-others')).toBeNull(); // painel antigo removido
  });

  it('card sem padrões mostra o motivo', () => {
    renderPanel();
    expect(within(screen.getByTestId('vol-card-R_75')).getByText('Aguardando a primeira análise.')).toBeTruthy();
  });

  it('"Analisar agora" chama a ação', () => {
    const { actions } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Analisar agora' }));
    expect(actions.analyzeDigitsNow).toHaveBeenCalled();
  });

  it('seletor usa requestAnalysisMode e mostra a recusa', () => {
    renderPanel({}, { requestAnalysisMode: vi.fn(() => ({ ok: false as const, reason: 'Ciclo em andamento: termine o gale antes de trocar de modo.' })) });
    fireEvent.click(screen.getByRole('tab', { name: 'W/L' }));
    expect(screen.getByRole('alert').textContent).toContain('Ciclo em andamento');
  });

  it('operar uma sequência chama selectManual com os 3 dígitos', () => {
    const { actions } = renderPanel();
    fireEvent.click(within(screen.getByTestId('vol-card-R_100')).getAllByRole('button', { name: /Operar em papel/ })[0]);
    expect(actions.selectManual).toHaveBeenCalledWith(expect.objectContaining({ sym: 'R_100', key: 'over:1', pattern: expect.stringMatching(/^\d{3}$/) }), undefined);
  });

  it('configurações do modo: sem multiplicador da recuperação; com a cota', () => {
    renderPanel();
    expect(screen.queryByText(/Multiplicador da recuperação/)).toBeNull();
    expect(screen.getAllByText(/Máx\. padrões de dígito no livro/).length).toBeGreaterThan(0);
  });
});
```

Ajustar o `status`/props de `PatternLabPanel` ao que `labStandalone.test.tsx` passa, se diferirem.

Run: `npx vitest run src/__tests__/labDigitCards.test.tsx`
Esperado: FAIL (não há `digit-row`; o painel antigo ainda aparece).

- [x] **Passo 2: dicas**

Em `labHints.ts`, acrescentar ao objeto `LAB_HINTS`:

```ts
  sequenciaDigito:
    'Sequência de 3 dígitos crus. A entrada sai no tick em que os 3 últimos dígitos formam a sequência; o resultado vem do tick seguinte. '
    + 'O gale espera a sequência se formar de novo (cerca de uma vez a cada 1.000 ticks).',
  lucroPeriodos:
    'Lucro simulado (stake base $1, gale do laboratório) em cada terço do histórico: Descoberta, Seleção e Validação. '
    + 'Só entra no livro quem tem lucro nos três. Ainda é dentro da amostra: quem decide é a validação depois do corte.',
  cotaDigitos:
    'Máximo de padrões de dígito ativos no livro (candidato, em prova, aprovado, em queda). Com a cota cheia, nenhuma sequência nova entra.',
```

- [x] **Passo 3: `DigitPatternTable.tsx`**

```tsx
'use client';

import { contractLabel } from '../../../../services/patternLab/contracts';
import type { DigitSymView, PaperView, VirtualLossItem } from '../../../../services/patternLab/PatternLabEngine';
import HelpTip from '../../../components/HelpTip';
import { LAB_HINTS } from '../labHints';
import { STATUS, contractTone, fmtPct, fmtUsdSigned } from '../labFormat';

interface Props {
  sym: string;
  digit: DigitSymView;
  paper: PaperView;
  vlItems: VirtualLossItem[];
  vlOn: boolean;
  onOperate(key: string, pattern: string): void;
}

const money = (n: number | null) => (n === null ? '—' : fmtUsdSigned(n));
const tone = (n: number | null) => (n === null ? 'text-[#8593aa]' : n > 0 ? 'text-green-400' : 'text-red-400');

/** Padrões de dígito do livro de uma volatilidade (spec dígitos 6). */
export default function DigitPatternTable({ sym, digit, paper, vlItems, vlOn, onOperate }: Props) {
  if (!digit.patterns.length) return <p className="text-xs text-[#8593aa]">{digit.reason}</p>;
  const sel = paper.selection;
  const paperBy = new Map(paper.byPattern.filter(p => p.sym === sym).map(p => [`${p.key}|${p.pattern}`, p]));
  const vlBy = new Map(vlItems.filter(v => v.sym === sym).map(v => [`${v.key}|${v.pattern}`, v]));
  const th = 'px-2 py-1.5 text-[9px] uppercase tracking-wider font-semibold whitespace-nowrap';
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px] border-collapse">
        <thead>
          <tr className="text-[#8593aa] border-b border-[#222c3f]">
            <th className={`${th} text-left`}>Ação</th>
            <th className={`${th} text-left`}>Contrato</th>
            <th className={`${th} text-left`}><span className="inline-flex items-center gap-1">Sequência<HelpTip label="Sequência" hint={LAB_HINTS.sequenciaDigito} idPrefix={`lab-${sym}-dig`} /></span></th>
            <th className={`${th} text-left`}>Status</th>
            <th className={`${th} text-right`}>Ciclos</th>
            <th className={`${th} text-right`}><span className="inline-flex items-center gap-1">Lucro D / S / V<HelpTip label="Lucro D / S / V" hint={LAB_HINTS.lucroPeriodos} idPrefix={`lab-${sym}-dig`} /></span></th>
            <th className={`${th} text-right`}>Validação</th>
            {vlOn && <th className={`${th} text-right`}>Loss virtual</th>}
            <th className={`${th} text-right`}>Resultado papel</th>
          </tr>
        </thead>
        <tbody>
          {digit.patterns.map(r => {
            const operating = sel && sel.sym === sym && sel.key === r.key && sel.pattern === r.seq;
            const p = paperBy.get(`${r.key}|${r.seq}`);
            const vl = vlBy.get(`${r.key}|${r.seq}`);
            return (
              <tr key={r.id} data-testid="digit-row" className="border-b border-[#1a2232] text-[#c3ccdb]">
                <td className="px-2 py-1.5 text-left whitespace-nowrap">
                  {operating ? <span className="text-[10px] font-bold text-green-300">● operando</span> : (
                    <button type="button" aria-label={`Operar em papel ${contractLabel(r.key)} ${r.seq}`} onClick={() => onOperate(r.key, r.seq)}
                      className="text-[10px] px-2 py-0.5 rounded border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60 hover:text-[#eef2f8]">
                      Operar em papel
                    </button>
                  )}
                </td>
                <td className="px-2 py-1.5 text-left"><span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${contractTone(r.key)}`}>{contractLabel(r.key)}</span></td>
                <td className="px-2 py-1.5 text-left font-mono font-bold tracking-widest">{r.seq}{r.forming && <span className="ml-1 text-amber-300">●</span>}</td>
                <td className="px-2 py-1.5 text-left"><span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span></td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.cycles ?? '—'}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                  {r.profit.map((x, i) => <span key={i} className={tone(x)}>{i ? ' / ' : ''}{money(x)}</span>)}
                </td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{`${r.validationEntries} · ${fmtPct(r.validatedAccuracy)}`}</td>
                {vlOn && <td className="px-2 py-1.5 text-right font-mono tabular-nums">{vl ? `${vl.count}/${vl.need}` : '—'}</td>}
                <td className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${!p ? 'text-[#8593aa]' : p.pnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                  {p ? `${p.entries} · ${fmtUsdSigned(p.pnl)}` : '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
```

Conferir o caminho relativo de `HelpTip` copiando o import usado em `VolatilityCard.tsx` (`'../../components/HelpTip'` a partir de `components/`; daqui é um nível a mais).

- [x] **Passo 4: `DigitToolbar.tsx`**

```tsx
'use client';

import type { LabConfig } from '../../../../services/patternLab/types';
import type { DigitSymView } from '../../../../services/patternLab/PatternLabEngine';
import type { LabActions } from '../../../../hooks/useBearPatternLab';
import HelpTip from '../../../components/HelpTip';
import NumField from '../NumField';
import { LAB_HINTS } from '../labHints';

interface Props {
  config: LabConfig;
  updateConfig(partial: Partial<LabConfig>): void;
  digits: Record<string, DigitSymView>;
  actions: LabActions;
}

/** Topo do modo Dígitos: parâmetros, "Analisar agora" e avisos (spec dígitos 6). */
export default function DigitToolbar({ config, updateConfig, digits, actions }: Props) {
  const short = Object.values(digits).filter(d => d.ticks > 0 && d.ticks < d.neededTicks);
  return (
    <div className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <NumField label="Ciclos mínimos" value={config.digitMinCycles} step={1} onCommit={(n) => updateConfig({ digitMinCycles: n })} />
        <NumField label="Recalcular a cada (ticks)" value={config.digitRecalcEvery} step={50} onCommit={(n) => updateConfig({ digitRecalcEvery: n })} />
        <NumField label="Payout fixo % (0 = real)" value={config.digitPayout === null ? 0 : +(config.digitPayout * 100).toFixed(2)} step={1} onCommit={(n) => updateConfig({ digitPayout: n > 0 ? n / 100 : null })} />
        <span className="inline-flex items-end gap-1">
          <NumField label="Máx. padrões de dígito no livro" value={config.digitMaxActive} step={5} onCommit={(n) => updateConfig({ digitMaxActive: n })} />
          <HelpTip label="Máx. padrões de dígito no livro" hint={LAB_HINTS.cotaDigitos} idPrefix="lab-dig" />
        </span>
        <button type="button" onClick={() => actions.analyzeDigitsNow()} className="ml-auto px-3 py-1.5 rounded-md border border-teal-500/60 text-xs font-bold text-[#eef2f8]">
          Analisar agora
        </button>
      </div>
      {config.digitPayout !== null && <p className="text-[11px] text-amber-200">Payout fixo: indicação desligada.</p>}
      {short.map(d => (
        <p key={d.sym} className="text-[11px] text-amber-200">{`${d.sym}: ${d.ticks} ticks; para ${config.digitMinCycles} ciclos por sequência são precisos cerca de ${d.neededTicks}.`}</p>
      ))}
    </div>
  );
}
```

- [x] **Passo 5: `VolatilityCard.tsx`**

- imports: `import DigitPatternTable from './digits/DigitPatternTable';` e acrescentar `DigitSymView` ao import de tipos de `PatternLabEngine`.
- `Props`, depois de `virtualLoss?`:

```ts
  /** Modo Dígitos: a tabela de sequências do livro substitui as tabelas W/L. */
  digit?: DigitSymView;
  /** Loss virtual de todos os padrões contados (coluna da tabela de dígitos). */
  vlItems?: VirtualLossItem[];
```

- desestruturar `digit` e `vlItems = []` na assinatura.
- a barra "Coletando N/301" é da janela W/L: no modo Dígitos ela não esconde a tabela. Trocar `{view.collecting ? (` por `{view.collecting && !digit ? (`.
- no ramo não-`collecting`, depois dos blocos `confirm` e `error` (eles ficam compartilhados) e antes de `<div data-testid={`validated-${sym}`}`: envolver tudo do banner `formingRow` até o parágrafo final de "Ordem: margem…" num condicional. Na prática: mover o bloco `{formingRow && (…)}` para baixo dos blocos `confirm`/`error`, e então:

```tsx
          {digit ? (
            <DigitPatternTable sym={sym} digit={digit} paper={paper} vlItems={vlItems} vlOn={config.vlOn} onOperate={(key, pattern) => operate(key, pattern)} />
          ) : (<>
            {/* bloco formingRow, Validados, Exploratório e o parágrafo "Ordem: …" exatamente como estavam */}
          </>)}
```

- [x] **Passo 6: `PatternLabPanel.tsx`**

- imports: trocar `DigitModePanel` por `DigitToolbar` (`./digits/DigitToolbar`); remover o import de `DigitLabView`, a prop `getDigitView` de `Props` e a constante `NO_DIGITS`; tirar `getDigitView = NO_DIGITS` da assinatura.
- estado novo: `const [modeError, setModeError] = useState<string | null>(null);`
- `onClick` do seletor:

```tsx
                onClick={() => {
                  if (config.analysisMode === id) return;
                  const r = actions.requestAnalysisMode(id);
                  setModeError(r.ok ? null : r.reason);
                }}
```

- logo depois do `</div>` do seletor:

```tsx
          {modeError && (
            <p role="alert" className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">
              <span aria-hidden="true">▲ </span><span>{modeError}</span>
            </p>
          )}
```

- trocar `<DigitModePanel config={config} updateConfig={updateConfig} getDigitView={getDigitView} />` por:

```tsx
            !view ? (
              <p className="text-sm text-[#8593aa]">{status.phase === 'loading' ? 'Inicializando o laboratório e carregando o histórico…' : 'Inicializando…'}</p>
            ) : (
              <div className="flex flex-col gap-4">
                <DigitToolbar config={config} updateConfig={updateConfig} digits={view.digits} actions={actions} />
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
                  {MARKETS.map(m => (
                    <VolatilityCard key={m.sym} sym={m.sym} name={m.nm} view={view.syms[m.sym]} config={config} paper={view.paper} actions={actions} contractFilter={null} mode={view.exec.mode} generated={view.generated.patterns} pauseMs={view.exec.pauses.find(p => p.sym === m.sym)?.remainingMs ?? null}
                      virtualLoss={view.exec.virtualLoss.filter(v => v.sym === m.sym).sort((a, b) => b.count - a.count)[0] ?? null}
                      digit={view.digits[m.sym]} vlItems={view.exec.virtualLoss} />
                  ))}
                </div>
              </div>
            )
```

- [x] **Passo 7: remover o painel antigo e o `getDigitView`**

```bash
git rm "src/app/(withSidebar)/laboratorio-wl/components/digits/DigitModePanel.tsx" src/__tests__/bearBotUltra2DigitMode.test.tsx
```

- `LaboratorioWL.tsx`: apagar a linha `getDigitView={lab.getDigitView}`.
- `useBearPatternLab.ts`: apagar o import de `DigitLabAnalyzer`/`digitSettingsOf`/`DigitLabView`, o `digitRef`, o `getDigitView` e tirá-lo do `return`.
- `labHook.test.tsx`: apagar o teste `getDigitView: null no modo W/L …` (linha 166 em diante, até o fim desse `it`).
- `labStandalone.test.tsx:51`: tirar `getDigitView: () => null, `.
- `DigitLabAnalyzer.ts`: tirar de `DigitLabView` os campos `interesting`, `others` e `expectedCyclesPerSeq`, e de `compute` as linhas que os calculam e as constantes `INTERESTING`/`OTHERS`.
- `digitLabAnalyzer.test.ts`: no teste "interessantes = …", trocar o nome para `'ranking com 20.000 ticks: ticks e histórico necessário'` e deixar só `expect(v.ticks).toBe(20000); expect(v.neededTicks).toBe(1300);`.

- [x] **Passo 8: rodar**

Run: `npx vitest run src/__tests__/labDigitCards.test.tsx src/__tests__/labHook.test.tsx src/__tests__/labStandalone.test.tsx src/__tests__/digitLabAnalyzer.test.ts src/__tests__/labCardSpec.test.tsx src/__tests__/labVirtualLossUI.test.tsx`
Esperado: PASS.

Run: `npx tsc --noEmit -p .` e `npm run lint`
Esperado: 0 erros de tipo; lint com 0 erros.

- [x] **Passo 9: commit**

```bash
git add "src/app/(withSidebar)/laboratorio-wl" src/app/hooks/useBearPatternLab.ts src/app/services/digitLab/DigitLabAnalyzer.ts src/__tests__/labDigitCards.test.tsx src/__tests__/labHook.test.tsx src/__tests__/labStandalone.test.tsx src/__tests__/digitLabAnalyzer.test.ts
git commit -m "feat(pattern-lab): cards mostram as sequências de dígito; sai o painel de uma volatilidade"
```

---

### Tarefa 9: desempenho, documentação e verificação final

**Arquivos:**
- Teste: `src/__tests__/digitLabAnalyzer.test.ts` (desempenho com 19 contratos)
- Docs: `docs/doc_laboratorio_wl/GUIA_LABORATORIO_WL.md` (seções 4 e 5), `docs/doc_laboratorio_wl/LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md`, `docs/doc_laboratorio_wl/README.md`, `docs/doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md` (estado), `docs/exec-plans/active/2026-12-10-modo-digitos-laboratorio.md` (DG3, DG4, DG7), `docs/exec-plans/active/README.md`, este plano (log)

- [x] **Passo 1: teste de desempenho**

No `describe('DigitLabAnalyzer')`:

```ts
  it('20.000 ticks × 19 contratos: recálculo de uma volatilidade < 300 ms', () => {
    const keys = [...Array.from({ length: 9 }, (_, d) => `over:${d}`), ...Array.from({ length: 9 }, (_, d) => `under:${d + 1}`), 'differ:5'];
    const { deps: dp } = deps(random(20000, 11));
    const a = new DigitLabAnalyzer(dp, { ...SET, keys });
    a.view('R_100'); // aquece o JIT
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      a.view('R_100', true);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(300);
  });
```

Run: `npx vitest run src/__tests__/digitLabAnalyzer.test.ts`
Esperado: PASS. Anotar o tempo medido (`best`) no log deste plano. Se passar de 100 ms com 19 contratos, registrar em `docs/exec-plans/tech-debt-tracker.md`: "análise de dígitos roda na thread principal; mover para o worker se o recálculo travar a tela".

- [x] **Passo 2: documentação**

- **Guia, seção 5:** reescrever a partir do estado novo — análise nas 7 volatilidades; simulação com o gale do W/L (spec 4.1, com o exemplo do caso Wilson da Tarefa 2); indicação de até 4 consistentes por volatilidade; validação sombra; operar em papel (manual e automático); o seletor escolhe o modo que opera; tabela do card (colunas da spec 6); avisos; REAL só na fase 2. Remover as menções a cards de destaque, tabela "outros", gráfico de consistência e multiplicador da recuperação.
- **Guia, seção 4.4:** acrescentar uma linha: "No modo Dígitos as entradas seguem o mesmo fluxo, com a sequência de 3 dígitos no lugar do padrão W/L."
- **`LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md`:** atualizar "Parâmetros" (sai `digitRecoveryMult`, entra `digitMaxActive`), "Varredura de um ciclo" (gale), a frase "O modo não opera" (passa a operar em papel) e "Tela" (cards). Acrescentar link para o spec.
- **README do módulo:** a linha do modo por dígitos passa a citar entradas em papel e o spec.
- **Spec:** "Estado" vira "fase 1 implementada; gate em papel pendente".
- **Plano de 2026-12-10 (modo dígitos):** nas linhas DG3, DG4 e DG7 da tabela de decisões, acrescentar "Substituída por SPEC_DIGITOS_COM_ENTRADAS.md (2026-12-11)".
- **`active/README.md`:** incluir este plano com o estado "Fase 1 implementada; falta o gate em papel e a fase 2".

Run: `npx vitest run src/__tests__/docsHarness.test.ts`
Esperado: PASS.

- [x] **Passo 3: verificação completa**

Run: `npm test 2>&1 | tail -15`
Esperado: tudo passa, exceto no máximo os testes de tempo já conhecidos (`labEngine` desempenho, `labEnginePaper` "taxa cai para 1/16") — cada um rodado sozinho tem de passar; anotar no log.

Run: `npm run lint`
Esperado: 0 erros.

- [x] **Passo 4: log e commit**

Preencher o "Log de progresso" abaixo com os commits, os tempos e qualquer decisão tomada durante a execução.

```bash
git add docs src/__tests__/digitLabAnalyzer.test.ts
git commit -m "docs(pattern-lab): modo Dígitos com entradas em papel (fase 1)"
```

**Gate manual da fase 1 (usuário):** alguns dias com o modo Dígitos em papel; comparar o resultado dos padrões de dígito com o grupo de controle (aba Controle). A fase 2 só começa depois desse gate.

---

### Tarefa 10 (fase 2, só depois do gate da fase 1): REAL para dígitos

**Arquivos:**
- Modificar: `src/app/services/patternLab/PatternLabEngine.ts` (`requestMode`, `analysisModeBlock`, `selectManual`, `requestMode` com confirmação)
- Teste: `src/__tests__/labEngineDigits.test.ts`

**Interfaces:**
- `DIGITS_PAPER_ONLY` deixa de ser usado nas duas recusas; o REAL de dígito segue `realSafe` sem o caminho de confirmação.

- [x] **Passo 1: testes (falhando)**

Em `labEngineDigits.test.ts`, substituir o `describe('engine — REAL na fase 1 …')` por:

```ts
describe('engine — REAL de dígitos (fase 2, spec dígitos D8)', () => {
  it('modo Dígitos pode ligar o REAL; a troca de modo com REAL ligado é aceita', () => {
    const e = make();
    e.setRealBridge(BRIDGE);
    expect(e.requestMode('REAL').ok).toBe(true);
    expect(e.analysisModeBlock('digits')).toBeNull();
    e.updateConfig({ analysisMode: 'digits' });
    expect(e.requestMode('REAL').ok).toBe(true);
  });

  it('manual REAL: sequência sem APROVADO com margem > 0 é recusada, sem confirmação', () => {
    const e = make();
    feed(e, [5]);
    e.setRealBridge(BRIDGE);
    e.updateConfig({ analysisMode: 'digits' });
    e.requestMode('REAL');
    const r = e.selectManual({ sym: SYM, key: KEY, pattern: '587' }, { confirmUnvalidated: true });
    expect(r).toEqual({ ok: false, reason: 'Sequência de dígito no REAL só quando APROVADA com margem validada positiva.' });
  });
});
```

Run: `npx vitest run src/__tests__/labEngineDigits.test.ts`
Esperado: FAIL.

- [x] **Passo 2: implementar**

- `requestMode`: apagar a linha `if (mode === 'REAL' && this.cfg.analysisMode === 'digits') …`. No bloco do item 12 (confirmação de padrão manual), pular a confirmação quando `patternFamily(sel.pattern) === 'digits'` e recusar com o texto acima se `!this.realSafe(id)`.
- `analysisModeBlock`: apagar a linha `if (mode === 'digits' && …) return DIGITS_PAPER_ONLY;`.
- `selectManual`: antes do bloco `if (this.operator.mode === 'REAL' && !this.realSafe(id))`, acrescentar:

```ts
    if (fam === 'digits' && this.operator.mode === 'REAL' && !this.realSafe(id)) {
      return { ok: false, reason: 'Sequência de dígito no REAL só quando APROVADA com margem validada positiva.' };
    }
```

- `manualRealBlock`: para sequência de dígito, ignorar `realAck` (só `realSafe` libera).
- Se `DIGITS_PAPER_ONLY` ficar sem uso, apagar a constante e o import nos testes.

- [x] **Passo 3: rodar, docs e commit**

Run: `npx vitest run src/__tests__/labEngineDigits.test.ts src/__tests__/lab` e `npm test`
Esperado: PASS.

Docs: guia (seção 5, "REAL") e spec ("fase 2 implementada; gate na conta virtual da Deriv pendente"). O REAL usa a conta escolhida na página (virtual ou real); nada a mudar no executor.

```bash
git add src/app/services/patternLab/PatternLabEngine.ts src/__tests__/labEngineDigits.test.ts docs
git commit -m "feat(pattern-lab): REAL para sequências de dígito APROVADAS (fase 2)"
```

**Gate da fase 2 (teste de aceite):** uma sessão com a conta virtual da Deriv. Depois dos dois gates, mover este plano para `completed/`.

---

## Log de progresso

| Data | Tarefa | Commit | Nota |
|------|--------|--------|------|
| 2026-12-11 | Spec | ae04001 | Desenho aprovado (D1–D8) |
| 2026-12-11 | Pré-condição | a569bfd | Alterações pendentes do usuário commitadas a pedido dele |
| 2026-12-11 | 1 | 567193b | `patternKind.ts` |
| 2026-12-11 | 2 | e37b8d3 | Varredura com o gale; `digitMaxActive` |
| 2026-12-11 | 3 | 0ddaa21 | `nominate.ts` |
| 2026-12-11 | 4 | 1fbe0ee | Origem `digitos` no livro; fora do ranking W/L e da exportação |
| 2026-12-11 | 5 | b4a8555 | Validação sombra com dígitos |
| 2026-12-11 | 6 | fb60489 | Operador do papel com dígitos |
| 2026-12-11 | 7 | fab08b0 | Engine: 7 volatilidades, indicação, modo que opera, REAL recusado. onTick ~0,8 → ~1,0 ms no teste "papel travado" |
| 2026-12-11 | 8 | dc3fed5 | Cards do modo Dígitos; sai o `DigitModePanel` |
| 2026-12-11 | 9 | (este commit) | Desempenho: 138 ms com 19 contratos (dívida 46); docs |
| 2026-12-11 | Revisão final | (commit seguinte) | `restorePaper` soltava a sequência de dígito travada ao recarregar (Foco da revisão 2); corrigido com teste no engine |
| 2026-12-11 | `npm test` | — | 149 arquivos: 145 passam; as falhas são de tempo/timeout sob carga (`bearBot2EntryScore`, `labEngine` desempenho, `digitLabAnalyzer` 19 contratos) e passam rodadas sozinhas |
| 2026-12-12 | 10 | 57f491a | REAL para sequência APROVADA com margem > 0; `DIGITS_PAPER_ONLY` vira `DIGIT_REAL_NEEDS_APPROVED`; teste extra: ligar o REAL com sequência travada sem aprovação |
| 2026-12-12 | Pendência | d389103 | Log/CSV da entrada de dígito com as métricas do ranking de dígitos (antes saíam vazias) |
| 2026-12-12 | Dívida 46 | 83482fe | Recálculo de dígitos no Web Worker (`digit.worker.ts`, `digitRunner.ts`), injetado no engine por `LabDeps.digitCompute`; sem ele, síncrono |
| 2026-12-12 | Risco | d8f79ab | "Analisar agora" com recálculo em andamento recalcula quando ele volta |
| 2026-12-12 | Dívida 45 | 35ff687, 0371585, 5e66a11 | Runner da descoberta injetado (`LabDeps.discovery`); sai `manualSym`, `manualSymLocked` e `manualSelection`; views em `labViews.ts` (engine ~1.570 → ~1.280 linhas) |
| 2026-12-15 | Revisão | — | Conferido contra a [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md): R02, R05 e R12 reabrem as Tarefas 10, 8 e 7; correções nos planos de 2026-12-15 |

## Decisões em aberto com o cliente

Vieram do plano [modo de análise por dígitos](../completed/2026-12-10-modo-digitos-laboratorio.md), concluído em 2026-12-16.

| # | Dúvida | O que vale até a resposta |
|---|--------|---------------------------|
| DG1 | "Esquecida" muda alguma regra (por exemplo, só entrar quando a sequência está há muitos ticks sem sair)? | É só o nome do modo; não há regra de atraso. |
| DG2 | O tamanho da sequência é sempre 3? | Fixo em 3. |
| DG5 | Payout real da Deriv ou o hipotético de 23% das imagens? | Payout real, com opção de fixar um valor (só análise: desliga a indicação). |
| DG6 | Proporção dos períodos Descoberta/Seleção/Validação? | Três partes iguais em número de ticks. |
| DG8 | Por volatilidade ou somando todas? | Por volatilidade. |
| DG11 | Com payout fixo e nenhum padrão de dígito no livro, a tela deve listar o ranking? O spec 4.3 diz "calculado e mostrado", mas a tela do spec 6 só lista padrões do livro. Sem a lista, fixar o payout não serve para comparar com o relatório do cliente (DG5). | Não lista: o card mostra só "Payout fixo: indicação desligada." |

## Log de decisões

- 2026-12-11: plano escrito a partir do spec. A cota de dígitos conta CANDIDATO, EM PROVA, APROVADO e EM QUEDA (o limite W/L `maxActivePatterns` conta só CANDIDATO e EM PROVA).
- 2026-12-11: exportação de padrões ignora os de dígito (o formato e a importação só conhecem W/L).
- 2026-12-11: na fase 2, padrão de dígito no REAL manual não tem o caminho de confirmação do W/L (spec 5.4).
- 2026-12-12: a Tarefa 10 foi executada antes do gate da fase 1, a pedido do usuário ("siga com a proxima fase"). A trava no código continua: no REAL, sequência de dígito só opera APROVADA com margem validada > 0. Os dois gates manuais (papel e conta virtual) seguem pendentes; o plano fica em `active/` até eles.
- 2026-12-12: `manualRealBlock` também recusa sequência de dígito fora de APROVADO (com o texto da fase 2), mesmo com `realAck` de uma confirmação antiga.
- 2026-12-11 (execução): `labDigitCards.test.tsx` precisou de `// @vitest-environment jsdom`; o seletor usa `'reason' in r` porque o TS do projeto não estreita a união por `ok`.
