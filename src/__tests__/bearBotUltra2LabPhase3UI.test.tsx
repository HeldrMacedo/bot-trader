// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/bear-bot-ultra-2/components/patternLab/PatternLabPanel';
import { PatternLabEngine, type LabView } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { mulberry32 } from '../app/services/patternLab/stats';
import type { LabConfig } from '../app/services/patternLab/types';
import type { LabRuntimeStatus } from '../app/services/patternLab/labRuntime';
import type { LabActions } from '../app/hooks/useBearPatternLab';

afterEach(cleanup);

const READY: LabRuntimeStatus = { phase: 'ready', storeFallback: false, pollerOn: true };
const ONLY_OVER1 = [{ id: 'c1', kind: 'over' as const, digit: 1, enabled: true }];

function planted(n: number, seed: number): number[] {
  const r = mulberry32(seed);
  const out: number[] = [];
  let run = 0;
  while (out.length < n) {
    let d = Math.floor(r() * 10);
    if (run >= 4 && r() < 0.99) d = 2 + Math.floor(r() * 8);
    out.push(d);
    run = d >= 2 ? run + 1 : 0;
  }
  return out;
}

async function engineWithCandidate(cfg: Partial<LabConfig> = {}) {
  const e = new PatternLabEngine(clampLabConfig({ labOn: true, contracts: ONLY_OVER1, ...cfg }), { store: memoryTickStore(), now: () => Date.UTC(2026, 10, 28, 15), seed: 7 });
  const digits = planted(5000, 3);
  e.seed('R_100', digits.map((d, i) => ({ sym: 'R_100', epoch: i + 1, digit: d })));
  e.setPayout('R_100', 'over:1', 0.2);
  await e.generateNow();
  return e;
}

function actionsFor(e: PatternLabEngine) {
  const spy = {
    selectManual: vi.fn((sel) => e.selectManual(sel)),
    clearManual: vi.fn(() => e.clearManual()),
    resetPaper: vi.fn(() => e.resetPaper()),
    exportCsv: vi.fn(() => e.exportTradesCSV()),
    generateNow: vi.fn(() => e.generateNow()),
    pinPattern: vi.fn((id: string, on: boolean) => e.pinPattern(id, on)),
    removePattern: vi.fn((id: string) => e.removePattern(id)),
    reactivatePattern: vi.fn((id: string) => e.reactivatePattern(id)),
    exportPatterns: vi.fn(() => e.exportPatterns()),
    importPatterns: vi.fn((json: string) => e.importPatterns(json)),
    clearData: vi.fn((f: { sym?: string; key?: string }) => e.clearData(f)),
  };
  return { ...spy, spy } as unknown as LabActions & { spy: typeof spy };
}

function setup(engine: PatternLabEngine, patchView?: (v: LabView) => LabView) {
  const updateConfig = vi.fn();
  const actions = actionsFor(engine);
  const view = patchView ? patchView(engine.getView()) : engine.getView();
  render(<PatternLabPanel
    config={engine.getConfig()} updateConfig={updateConfig} view={view} status={READY}
    getRngHealth={(s: string) => engine.getRngHealth(s)} paperMode hasAccount actions={actions}
  />);
  fireEvent.click(screen.getByRole('tab', { name: /Gerados/ }));
  return { updateConfig, actions, engine };
}

describe('aba Gerados', () => {
  it('vazia: sem rodada e sem padrões', () => {
    const e = new PatternLabEngine(clampLabConfig({ labOn: true }), { store: memoryTickStore(), now: () => 0, seed: 1 });
    setup(e);
    expect(screen.getByTestId('gen-empty').textContent).toMatch(/Nenhum padrão gerado/);
    expect(screen.getByTestId('gen-round').textContent).toMatch(/Nenhuma rodada/);
  });

  it('mostra a linha da rodada: N testes, FDR e aprovados pelo BH', async () => {
    const e = await engineWithCandidate();
    setup(e);
    const t = screen.getByTestId('gen-round').textContent!;
    expect(t).toMatch(/Rodada atual: N = [\d.]+ testes · FDR 5% · candidatos aprovados pelo BH: \d+/);
  });

  it('tabela traz o candidato com status, barra SPRT e ações', async () => {
    const e = await engineWithCandidate();
    setup(e);
    const row = screen.getByTestId('gen-row-R_100|over:1|WWWW');
    expect(within(row).getByText('CANDIDATO')).toBeTruthy();
    expect(within(row).getByTestId('sprt-bar').getAttribute('aria-label')).toBe('LLR +0,00 · 0 entradas');
    expect(within(row).getByRole('button', { name: /Fixar/ })).toBeTruthy();
    expect(within(row).queryByRole('button', { name: /Reativar/ })).toBeNull();
  });

  it('barra SPRT mostra limites e o ponto atual depois de entradas', async () => {
    const e = await engineWithCandidate();
    for (let i = 0; i < 5; i++) e.onTick({ sym: 'R_100', epoch: 6000 + i, digit: 5 });
    setup(e);
    const bar = within(screen.getByTestId('gen-row-R_100|over:1|WWWW')).getByTestId('sprt-bar');
    expect(bar.getAttribute('aria-label')).toMatch(/^LLR \+0,\d\d · 1 entradas?$/);
    expect(within(bar).getByText('−1,56')).toBeTruthy();
    expect(within(bar).getByText('+2,77')).toBeTruthy();
  });

  it('avisa quando o worker da descoberta quebrou (rodadas automáticas puladas)', async () => {
    const e = await engineWithCandidate();
    setup(e, (v) => ({ ...v, generated: { ...v.generated, workerBroken: true } }));
    expect(screen.getByTestId('gen-worker-broken').textContent).toMatch(/descoberta automática pausada/i);
  });

  it('sem falha do worker não mostra o aviso', async () => {
    const e = await engineWithCandidate();
    setup(e);
    expect(screen.queryByTestId('gen-worker-broken')).toBeNull();
  });

  it('GERAR AGORA chama a ação', async () => {
    const e = await engineWithCandidate();
    const { actions } = setup(e);
    fireEvent.click(screen.getByRole('button', { name: /Gerar agora/i }));
    expect(actions.spy.generateNow).toHaveBeenCalledTimes(1);
  });

  it('liga a descoberta automática e ajusta FDR e ocorrências mínimas pela config', async () => {
    const e = await engineWithCandidate();
    const { updateConfig } = setup(e);
    fireEvent.click(screen.getByLabelText(/Descoberta automática/));
    expect(updateConfig).toHaveBeenCalledWith({ discoveryOn: true });
    const q = screen.getByLabelText('FDR (%)');
    fireEvent.change(q, { target: { value: '3' } });
    fireEvent.keyDown(q, { key: 'Enter' });
    expect(updateConfig).toHaveBeenCalledWith({ bhQ: 0.03 });
  });

  it('fixar e remover chamam as ações; fixado não pode ser removido', async () => {
    const e = await engineWithCandidate();
    const { actions } = setup(e);
    const id = 'R_100|over:1|WWWW';
    fireEvent.click(within(screen.getByTestId(`gen-row-${id}`)).getByRole('button', { name: /Fixar/ }));
    expect(actions.spy.pinPattern).toHaveBeenCalledWith(id, true);
    cleanup();
    const e2 = await engineWithCandidate();
    e2.pinPattern(id, true);
    setup(e2);
    const rm = within(screen.getByTestId(`gen-row-${id}`)).getByRole('button', { name: /Remover/ }) as HTMLButtonElement;
    expect(rm.disabled).toBe(true);
    expect(within(screen.getByTestId(`gen-row-${id}`)).getByLabelText('Fixado')).toBeTruthy();
  });

  it('Reativar só aparece para SUSPENSO', async () => {
    const e = await engineWithCandidate();
    const id = 'R_100|over:1|WWWW';
    const { actions } = setup(e, (v) => ({ ...v, generated: { ...v.generated, patterns: v.generated.patterns.map(p => (p.id === id ? { ...p, status: 'suspenso' as const } : p)) } }));
    fireEvent.click(within(screen.getByTestId(`gen-row-${id}`)).getByRole('button', { name: /Reativar/ }));
    expect(actions.spy.reactivatePattern).toHaveBeenCalledWith(id);
  });

  it('filtra por status', async () => {
    const e = await engineWithCandidate();
    setup(e);
    expect(screen.getAllByTestId(/^gen-row-/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('Filtrar por status'), { target: { value: 'aprovado' } });
    expect(screen.queryAllByTestId(/^gen-row-/)).toHaveLength(0);
  });

  it('margem validada verde quando positiva e vermelha quando negativa', async () => {
    const e = await engineWithCandidate();
    const id = 'R_100|over:1|WWWW';
    setup(e, (v) => ({ ...v, generated: { ...v.generated, patterns: v.generated.patterns.map(p => (p.id === id ? { ...p, status: 'aprovado' as const, validatedMargin: 0.0123, validatedWilson: 0.85, validatedAccuracy: 0.9, validation: { ...p.validation, entries: 120 } } : p)) } }));
    const cell = screen.getByTestId('gen-margin-R_100|over:1|WWWW');
    expect(cell.textContent).toMatch(/\+1,2 pts/);
    expect(cell.className).toMatch(/green/);
    expect(cell.textContent).toMatch(/validada/);
  });

  it('exporta o JSON e importa mostrando o resultado', async () => {
    const e = await engineWithCandidate();
    const { actions } = setup(e);
    const createUrl = vi.fn(() => 'blob:x');
    (URL as unknown as { createObjectURL: unknown }).createObjectURL = createUrl;
    (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
    fireEvent.click(screen.getByRole('button', { name: /Exportar JSON/ }));
    expect(actions.spy.exportPatterns).toHaveBeenCalled();
    expect(createUrl).toHaveBeenCalled();

    const json = JSON.stringify({ version: 1, patterns: [{ sym: 'R_50', key: 'over:1', pattern: 'WWWL' }, { sym: 'R_50', key: 'over:9', pattern: 'WWWL' }] });
    const file = new File([json], 'p.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('Importar JSON'), { target: { files: [file] } });
    await waitFor(() => expect(actions.spy.importPatterns).toHaveBeenCalledWith(json));
    await waitFor(() => expect(screen.getByTestId('gen-import-result').textContent).toMatch(/Importados: 1 · pulados: 1/));
  });

  it('LIMPAR HISTÓRICO pede confirmação e envia o filtro escolhido', async () => {
    const e = await engineWithCandidate();
    const { actions } = setup(e);
    fireEvent.change(screen.getByLabelText('Escopo da limpeza'), { target: { value: 'sym:R_100' } });
    fireEvent.click(screen.getByRole('button', { name: /Limpar histórico/i }));
    expect(actions.spy.clearData).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar limpeza/i }));
    expect(actions.spy.clearData).toHaveBeenCalledWith({ sym: 'R_100' });
  });

  it('LIMPAR oferece também o contrato de padrões guardados que foi desativado', async () => {
    const e = await engineWithCandidate();
    e.updateConfig({ contracts: [{ id: 'c2', kind: 'under', digit: 7, enabled: true }] });
    setup(e);
    const opts = [...(screen.getByLabelText('Escopo da limpeza') as HTMLSelectElement).options].map(o => o.value);
    expect(opts).toContain('key:over:1');
    expect(opts).toContain('key:under:7');
  });

  it('FDR da rodada com vírgula decimal', async () => {
    const e = await engineWithCandidate({ bhQ: 0.025 });
    setup(e);
    expect(screen.getByText(/FDR 2,5%/)).toBeDefined();
  });

  it('mostra dígitos por volatilidade, reprovações e descartadas sem payout', async () => {
    const e = await engineWithCandidate();
    setup(e);
    expect(screen.getByTestId('gen-digits').textContent).toMatch(/R_100 5\.000/);
    expect(screen.getByTestId('gen-counters').textContent).toMatch(/Reprovações: 0/);
    expect(screen.getByTestId('gen-counters').textContent).toMatch(/Descartadas sem payout: 0/);
  });
});

describe('padrões manuais — validar', () => {
  it('a caixa "validar" do item grava validate na config', () => {
    const e = new PatternLabEngine(clampLabConfig({ labOn: true, manualPatterns: [{ id: 'm1', pattern: 'WWWL', contractKey: 'all', validate: false }] }), { store: memoryTickStore(), now: () => 0, seed: 1 });
    const updateConfig = vi.fn();
    render(<PatternLabPanel config={e.getConfig()} updateConfig={updateConfig} view={e.getView()} status={READY} getRngHealth={() => null} paperMode hasAccount />);
    const box = screen.getByLabelText('Validar WWWL') as HTMLInputElement;
    expect(box.disabled).toBe(false);
    fireEvent.click(box);
    expect(updateConfig).toHaveBeenCalledWith({ manualPatterns: [{ id: 'm1', pattern: 'WWWL', contractKey: 'all', validate: true }] });
  });

  it('adicionar com "validar" marcado grava validate: true', () => {
    const e = new PatternLabEngine(clampLabConfig({ labOn: true }), { store: memoryTickStore(), now: () => 0, seed: 1 });
    const updateConfig = vi.fn();
    render(<PatternLabPanel config={e.getConfig()} updateConfig={updateConfig} view={e.getView()} status={READY} getRngHealth={() => null} paperMode hasAccount />);
    fireEvent.change(screen.getByLabelText('Padrão manual'), { target: { value: 'wwwl' } });
    fireEvent.click(screen.getByLabelText('Validar este padrão'));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }));
    expect(updateConfig.mock.calls[0][0].manualPatterns[0]).toMatchObject({ pattern: 'WWWL', validate: true });
  });
});

describe('faixa Melhores padrões', () => {
  it('mostra o aprovado de maior margem validada; sem aprovado a volatilidade não promove nada', async () => {
    const id = 'R_100|over:1|WWWW';
    const e = await engineWithCandidate();
    const view = e.getView();
    const patched = { ...view, generated: { ...view.generated, patterns: view.generated.patterns.map(p => (p.id === id ? { ...p, status: 'aprovado' as const, validatedMargin: 0.02 } : p)) } };
    render(<PatternLabPanel config={e.getConfig()} updateConfig={vi.fn()} view={patched} status={READY} getRngHealth={() => null} paperMode hasAccount />);
    const best = screen.getByTestId('best-R_100');
    expect(best.textContent).toMatch(/WWWW/);
    expect(best.textContent).toMatch(/Over 1/);
    expect(best.textContent).toMatch(/\+2,0 pts validada/);
    expect(screen.getByTestId('best-R_50').textContent).not.toMatch(/WWWW/);
  });

  it('candidato (não validado) nunca aparece na faixa', async () => {
    const e = await engineWithCandidate();
    render(<PatternLabPanel config={e.getConfig()} updateConfig={vi.fn()} view={e.getView()} status={READY} getRngHealth={() => null} paperMode hasAccount />);
    expect(screen.getByTestId('best-R_100').textContent).toMatch(/Nenhum padrão validado/);
  });
});

describe('Remover REPROVADO (#23)', () => {
  it('o botão fica desabilitado enquanto o padrão está em quarentena', async () => {
    const e = await engineWithCandidate();
    const id = 'R_100|over:1|WWWW';
    setup(e, (v) => ({ ...v, generated: { ...v.generated, patterns: v.generated.patterns.map(p => (p.id === id ? { ...p, status: 'reprovado' as const } : p)) } }));
    expect((within(screen.getByTestId(`gen-row-${id}`)).getByRole('button', { name: /Remover/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
