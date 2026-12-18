"use client";

import { useState } from 'react';
import { MARKETS } from '../../../services/bearbot2.types';
import type { LabActions } from '../../../hooks/useBearPatternLab';
import type { LabAccount } from '../../../hooks/useLabMarketFeed';
import { activeContractKeys, contractLabel } from '../../../services/patternLab/contracts';
import type { LabRuntimeStatus } from '../../../services/patternLab/labRuntime';
import type { LabView } from '../../../services/patternLab/PatternLabEngine';
import type { RngHealth } from '../../../services/patternLab/rngHealth';
import type { LabConfig } from '../../../services/patternLab/types';
import BestStrip from './BestStrip';
import ContractsPanel from './ContractsPanel';
import ControlTab from './ControlTab';
import ExecPanel from './ExecPanel';
import CostTab from './CostTab';
import GeneratedTab from './GeneratedTab';
import LogTab from './LogTab';
import ManualPatternsPanel from './ManualPatternsPanel';
import PaperPanel from './PaperPanel';
import LabHeader from './LabHeader';
import LabSettings from './LabSettings';
import RngHealthTab from './RngHealthTab';
import VolatilityCard from './VolatilityCard';
import DigitToolbar from './digits/DigitToolbar';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
  view: LabView | null;
  status: LabRuntimeStatus;
  getRngHealth: (sym: string) => RngHealth | null;
  hasAccount: boolean;
  account?: LabAccount | null;
  onSwitchAccount?: (virtual: boolean) => Promise<void>;
  actions?: LabActions;
}

type Tab = 'ranking' | 'generated' | 'cost' | 'control' | 'log' | 'rng';

const NO_ACTIONS: LabActions = {
  selectManual: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
  clearManual: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
  resetPaper: () => {},
  exportCsv: () => '',
  generateNow: async () => {},
  requestAnalysisMode: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
  requestExec: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
  analyzeDigitsNow: () => {},
  pinPattern: () => {},
  removePattern: () => false,
  reactivatePattern: () => false,
  exportPatterns: () => '',
  importPatterns: () => ({ imported: 0, skipped: 0 }),
  clearData: async () => {},
  setRealBridge: () => {},
  recordRealResult: () => {},
  realAborted: () => {},
  recordLateRealResult: () => {},
  requestMode: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
  revokeReal: () => {},
  realEntryBlock: () => null,
  realLimits: () => null,
  legacyRealTrades: () => [],
  loadRealTrades: () => {},
  endCycle: () => ({ ok: false, reason: 'O laboratório ainda está carregando.' }),
  releasePause: () => {},
};

/** Contador do card: o do padrão em ciclo na volatilidade; sem ciclo, o mais adiantado (no manual só vem o selecionado). */
function cardVirtualLoss(view: LabView, sym: string) {
  const sel = view.paper.selection;
  const items = view.exec.virtualLoss.filter(v => v.sym === sym);
  const inCycle = view.exec.galeLevel > 0 || view.paper.phase === 'pending';
  if (inCycle && sel?.sym === sym) return items.find(v => v.key === sel.key && v.pattern === sel.pattern) ?? null;
  return items.sort((a, b) => b.count - a.count)[0] ?? null;
}

export default function PatternLabPanel({ config, updateConfig, view, status, getRngHealth, hasAccount, account = null, onSwitchAccount, actions = NO_ACTIONS }: Props) {
  const [tab, setTab] = useState<Tab>('ranking');
  const [contractFilter, setContractFilter] = useState<string | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);
  const [asideHidden, setAsideHidden] = useState(false);
  const keys = activeContractKeys(config);
  const filter = contractFilter !== null && keys.includes(contractFilter) ? contractFilter : null;

  if (!config.labOn) {
    return (
      <div className="w-full p-4">
        <div className="bg-[#131925] border border-[#222c3f] rounded-xl p-6 max-w-2xl flex flex-col gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#8593aa]">Laboratório de Padrões W/L por Volatilidade</h2>
          <p className="text-sm text-[#c3ccdb]">
            Converte os dígitos de cada volatilidade em W/L por contrato, mede padrões de 4 a 8 resultados e mostra a saúde do gerador de números.
            Um padrão só será considerado bom depois de provar resultado em ticks que o bot nunca viu.
          </p>
          <p className="text-[11px] text-[#8593aa]">
            Ao ativar, o laboratório baixa o histórico das volatilidades e guarda os ticks neste navegador (IndexedDB). Desativado, nada disso acontece.
            O laboratório nasce em papel (dinheiro de mentira, saldo próprio, payout real da Deriv); o REAL só liga com confirmação.
          </p>
          <div>
            <button
              type="button"
              onClick={() => updateConfig({ labOn: true })}
              className="text-xs font-bold px-4 py-2 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Ativar laboratório
            </button>
          </div>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'ranking', label: 'Ranking' },
    { id: 'generated', label: 'Gerados' },
    { id: 'cost', label: 'Menor custo' },
    { id: 'control', label: 'Controle' },
    { id: 'log', label: 'Log' },
    { id: 'rng', label: 'Saúde do RNG' },
  ];

  return (
    <div className="w-full p-4 flex flex-col gap-4">
      <LabHeader config={config} updateConfig={updateConfig} status={status} hasAccount={hasAccount} account={account} mode={view?.exec.mode ?? 'PAPEL'} />
      {view && <BestStrip view={view} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* hidden em vez de desmontar: os painéis mantêm rascunhos e estado local */}
        <aside id="lab-aside" data-testid="lab-aside" hidden={asideHidden} className={`lg:col-span-3 ${asideHidden ? 'hidden' : 'flex'} flex-col gap-4`}>
          <ContractsPanel config={config} updateConfig={updateConfig} />
          <ManualPatternsPanel config={config} updateConfig={updateConfig} />
          {view && <ExecPanel config={config} updateConfig={updateConfig} exec={view.exec} actions={actions} account={account} onSwitchAccount={onSwitchAccount} />}
          {view && <PaperPanel config={config} updateConfig={updateConfig} paper={view.paper} actions={actions} />}
          <LabSettings config={config} updateConfig={updateConfig} />
        </aside>

        <main data-testid="lab-main" className={`${asideHidden ? 'lg:col-span-12' : 'lg:col-span-9'} flex flex-col gap-4 min-w-0`}>
          <div className="flex items-center gap-2">
          <button
            type="button"
            aria-controls="lab-aside"
            aria-expanded={!asideHidden}
            aria-label={asideHidden ? 'Mostrar painel lateral' : 'Esconder painel lateral'}
            title={asideHidden ? 'Mostrar painel lateral' : 'Esconder painel lateral'}
            onClick={() => setAsideHidden(h => !h)}
            className="px-2 py-1.5 rounded-md border border-[#222c3f] text-xs font-bold text-[#8593aa] hover:text-[#eef2f8]"
          >
            <span aria-hidden="true">{asideHidden ? '»' : '«'}</span>
          </button>
          <div role="tablist" aria-label="Modo de análise" className="flex gap-2">
            {([['wl', 'W/L'], ['digits', 'Dígitos']] as const).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={config.analysisMode === id}
                onClick={() => {
                  if (config.analysisMode === id) return;
                  const r = actions.requestAnalysisMode(id);
                  setModeError('reason' in r ? r.reason : null);
                }}
                className={`px-3 py-1.5 rounded-md border text-xs font-bold ${config.analysisMode === id
                  ? 'border-teal-500/60 bg-teal-500/10 text-[#eef2f8]'
                  : 'border-[#222c3f] text-[#8593aa] hover:text-[#eef2f8]'}`}
              >
                {label}
              </button>
            ))}
          </div>
          </div>
          {modeError && (
            <p role="alert" className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">
              <span aria-hidden="true">▲ </span><span>{modeError}</span>
            </p>
          )}
          {config.analysisMode === 'digits' ? (
            !view ? (
              <p className="text-sm text-[#8593aa]">{status.phase === 'loading' ? 'Inicializando o laboratório e carregando o histórico…' : 'Inicializando…'}</p>
            ) : (
              <div className="flex flex-col gap-4">
                <DigitToolbar config={config} updateConfig={updateConfig} digits={view.digits} actions={actions} />
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
                  {MARKETS.map(m => (
                    <VolatilityCard key={m.sym} sym={m.sym} name={m.nm} view={view.syms[m.sym]} config={config} paper={view.paper} actions={actions} contractFilter={null} mode={view.exec.mode} generated={view.generated.patterns} pauseMs={view.exec.pauses.find(p => p.sym === m.sym)?.remainingMs ?? null}
                      virtualLoss={cardVirtualLoss(view, m.sym)}
                      digit={view.digits[m.sym]} vlItems={view.exec.virtualLoss} />
                  ))}
                </div>
              </div>
            )
          ) : (<>
          <div className="flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="Laboratório" className="flex gap-2">
              {tabs.map(t => (
                <button
                  key={t.id}
                  role="tab"
                  type="button"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`px-3 py-1.5 rounded-md border text-xs font-semibold ${tab === t.id
                    ? 'border-indigo-500/60 bg-indigo-500/10 text-[#eef2f8]'
                    : 'border-[#222c3f] text-[#8593aa] hover:text-[#eef2f8]'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {tab === 'ranking' && (
              <label className="ml-auto flex items-center gap-2 text-xs text-[#8593aa]">
                Contrato
                <select
                  aria-label="Contrato"
                  value={filter ?? 'all'}
                  onChange={(e) => setContractFilter(e.target.value === 'all' ? null : e.target.value)}
                  className="bg-[#0e131d] border border-[#222c3f] rounded-md px-2 py-1 text-xs font-semibold text-[#eef2f8]"
                >
                  <option value="all">Todos</option>
                  {keys.map(k => <option key={k} value={k}>{contractLabel(k)}</option>)}
                </select>
              </label>
            )}
            <label className={`${tab === 'ranking' ? '' : 'ml-auto'} flex items-center gap-2 text-xs text-[#8593aa]`}>
              Mostrar
              <select
                aria-label="Mostrar"
                value={config.topN}
                onChange={(e) => updateConfig({ topN: Number(e.target.value) as LabConfig['topN'] })}
                className="bg-[#0e131d] border border-[#222c3f] rounded-md px-2 py-1 text-xs font-semibold text-[#eef2f8]"
              >
                <option value={5}>TOP 5</option>
                <option value={10}>TOP 10</option>
              </select>
            </label>
          </div>

          {!view ? (
            <p className="text-sm text-[#8593aa]">{status.phase === 'loading' ? 'Inicializando o laboratório e carregando o histórico…' : 'Inicializando…'}</p>
          ) : tab === 'ranking' ? (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
              {MARKETS.map(m => (
                <VolatilityCard key={m.sym} sym={m.sym} name={m.nm} view={view.syms[m.sym]} config={config} paper={view.paper} actions={actions} contractFilter={filter} mode={view.exec.mode} generated={view.generated.patterns} pauseMs={view.exec.pauses.find(p => p.sym === m.sym)?.remainingMs ?? null}
                  virtualLoss={cardVirtualLoss(view, m.sym)} />
              ))}
            </div>
          ) : tab === 'generated' ? (
            <GeneratedTab view={view} config={config} updateConfig={updateConfig} actions={actions} />
          ) : tab === 'cost' ? (
            <CostTab view={view} maxGales={config.maxGales} />
          ) : tab === 'control' ? (
            <ControlTab paper={view.paper} />
          ) : tab === 'log' ? (
            <LogTab paper={view.paper} actions={actions} />
          ) : (
            <RngHealthTab getRngHealth={getRngHealth} version={view} />
          )}
          </>)}
        </main>
      </div>
    </div>
  );
}
