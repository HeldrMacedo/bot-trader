import { describe, expect, it } from 'vitest';
import { VirtualLossTracker, type VirtualLossConfig } from '@/app/services/patternLab/virtualLoss';

const base: VirtualLossConfig = { vlOn: true, vlMode: 'consec', vlQty: 3, vlWindow: 10, vlAfter: 'analyze' };
const A = 'R_100|o1|WWL';
const B = 'R_75|o1|WWL';

function feed(t: VirtualLossTracker, id: string, seq: string): void {
  for (const c of seq) t.recordVirtual(id, c === 'W');
}

describe('VirtualLossTracker', () => {
  it('desligado: porta sempre aberta', () => {
    const t = new VirtualLossTracker({ ...base, vlOn: false });
    expect(t.isOpen(A)).toBe(true);
  });

  it('consecutivo: win zera; abre com vlQty losses seguidos', () => {
    const t = new VirtualLossTracker(base);
    feed(t, A, 'LLW');
    expect(t.isOpen(A)).toBe(false);
    expect(t.progress(A).count).toBe(0);
    feed(t, A, 'LL');
    expect(t.isOpen(A)).toBe(false);
    expect(t.progress(A)).toMatchObject({ count: 2, need: 3, open: false });
    feed(t, A, 'L');
    expect(t.isOpen(A)).toBe(true);
  });

  it('acumulado: conta losses na janela, mesmo intercalados com wins', () => {
    const t = new VirtualLossTracker({ ...base, vlMode: 'accum', vlWindow: 5 });
    feed(t, A, 'LWLW');
    expect(t.isOpen(A)).toBe(false);
    feed(t, A, 'L');
    expect(t.progress(A)).toMatchObject({ count: 3, seen: 5, open: true });
  });

  it('acumulado: loss que sai da janela deixa de contar', () => {
    const t = new VirtualLossTracker({ ...base, vlMode: 'accum', vlWindow: 5 });
    feed(t, A, 'LLWWWW');
    expect(t.progress(A)).toMatchObject({ count: 1, seen: 5 });
  });

  it('acumulado: janela menor que a quantidade sobe para a quantidade', () => {
    const t = new VirtualLossTracker({ ...base, vlMode: 'accum', vlQty: 4, vlWindow: 2 });
    feed(t, A, 'LLLL');
    expect(t.isOpen(A)).toBe(true);
    expect(t.progress(A).seen).toBe(4);
  });

  it('voltar a analisar: abrir o ciclo zera o contador', () => {
    const t = new VirtualLossTracker(base);
    feed(t, A, 'LLL');
    t.onCycleOpen(A);
    expect(t.isOpen(A)).toBe(false);
    expect(t.progress(A).count).toBe(0);
    t.onCycleEnd(A, false);
    expect(t.isOpen(A)).toBe(false);
  });

  it('continuar operando: porta segue aberta depois de um ciclo com win e fecha no estouro', () => {
    const t = new VirtualLossTracker({ ...base, vlAfter: 'recover' });
    feed(t, A, 'LLL');
    t.onCycleOpen(A);
    t.onCycleEnd(A, false);
    expect(t.isOpen(A)).toBe(true);
    t.onCycleOpen(A);
    t.onCycleEnd(A, true);
    expect(t.isOpen(A)).toBe(false);
    expect(t.progress(A).count).toBe(0);
  });

  it('independente por volatilidade: losses de R_75 não mexem em R_100', () => {
    const t = new VirtualLossTracker(base);
    feed(t, B, 'LLL');
    expect(t.isOpen(B)).toBe(true);
    expect(t.isOpen(A)).toBe(false);
    expect(t.progress(A).count).toBe(0);
  });

  it('resetSym zera só a volatilidade pedida', () => {
    const t = new VirtualLossTracker(base);
    feed(t, A, 'LL');
    feed(t, B, 'LL');
    t.resetSym('R_75');
    expect(t.progress(B).count).toBe(0);
    expect(t.progress(A).count).toBe(2);
  });

  it('mudar a regra zera os contadores; mudar só a ação depois de entrar não zera', () => {
    const t = new VirtualLossTracker(base);
    feed(t, A, 'LL');
    t.configure({ ...base, vlAfter: 'recover' });
    expect(t.progress(A).count).toBe(2);
    t.configure({ ...base, vlAfter: 'recover', vlQty: 4 });
    expect(t.progress(A).count).toBe(0);
  });

  it('desligado não conta nada', () => {
    const t = new VirtualLossTracker({ ...base, vlOn: false });
    feed(t, A, 'LLL');
    t.configure(base);
    expect(t.progress(A).count).toBe(0);
  });
});

describe('config do loss virtual', () => {
  it('padrões: desligado, consecutivo, 3, janela 10, voltar a analisar', async () => {
    const { DEFAULT_LAB_CONFIG } = await import('@/app/services/patternLab/types');
    expect(DEFAULT_LAB_CONFIG).toMatchObject({ vlOn: false, vlMode: 'consec', vlQty: 3, vlWindow: 10, vlAfter: 'analyze' });
  });

  it('config antiga sem os campos carrega com os padrões', async () => {
    const { clampLabConfig } = await import('@/app/services/patternLab/contracts');
    expect(clampLabConfig({ labOn: true })).toMatchObject({ vlOn: false, vlMode: 'consec', vlQty: 3, vlWindow: 10, vlAfter: 'analyze' });
  });

  it('storage corrompido cai no padrão e respeita as faixas', async () => {
    const { clampLabConfig } = await import('@/app/services/patternLab/contracts');
    const c = clampLabConfig({ vlOn: 'sim', vlMode: 'x', vlQty: NaN, vlWindow: -4, vlAfter: 7 } as never);
    expect(c).toMatchObject({ vlOn: false, vlMode: 'consec', vlQty: 3, vlAfter: 'analyze' });
    expect(clampLabConfig({ vlQty: 99 }).vlQty).toBe(20);
    expect(clampLabConfig({ vlMode: 'accum', vlAfter: 'recover' })).toMatchObject({ vlMode: 'accum', vlAfter: 'recover' });
  });

  it('janela menor que a quantidade sobe para a quantidade', async () => {
    const { clampLabConfig } = await import('@/app/services/patternLab/contracts');
    expect(clampLabConfig({ vlQty: 6, vlWindow: 2 }).vlWindow).toBe(6);
  });
});

describe('VirtualLossTracker.list', () => {
  it('lista os padrões com evento, com id e progresso', () => {
    const t = new VirtualLossTracker(base);
    feed(t, A, 'LL');
    feed(t, B, 'W');
    expect(t.list()).toEqual([
      { id: A, count: 2, need: 3, seen: 0, open: false },
      { id: B, count: 0, need: 3, seen: 0, open: false },
    ]);
  });
});
