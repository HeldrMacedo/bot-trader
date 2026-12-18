"use client";

import { useState } from 'react';
import type { LabActions } from '../../../hooks/useBearPatternLab';
import type { LabAccount } from '../../../hooks/useLabMarketFeed';
import { activeContractKeys, contractLabel } from '../../../services/patternLab/contracts';
import type { ExecView } from '../../../services/patternLab/PatternLabEngine';
import type { LabConfig } from '../../../services/patternLab/types';
import HelpTip from '../../components/HelpTip';
import NumField from './NumField';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
  exec: ExecView;
  actions: LabActions;
  account?: LabAccount | null;
  onSwitchAccount?: (virtual: boolean) => Promise<void>;
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const SELECT = 'bg-[#0e131d] border border-[#222c3f] rounded px-1.5 py-1 text-xs text-[#eef2f8]';

/** Modo (papel × real), execução (auto × manual), status, filtros do automático e pausa por volatilidade. */
export default function ExecPanel({ config, updateConfig, exec, actions, account = null, onSwitchAccount }: Props) {
  /** Dinheiro escolhido, esperando a troca de conta ou a confirmação. */
  const [asking, setAsking] = useState<'virtual' | 'real' | null>(null);
  const [switching, setSwitching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Texto do item 12 quando o padrão manual travado não é APROVADO com margem > 0. */
  const [unvalidated, setUnvalidated] = useState<string | null>(null);
  const keys = activeContractKeys(config);

  const applyMode = (mode: 'PAPEL' | 'REAL', confirmUnvalidated = false) => {
    const r = confirmUnvalidated ? actions.requestMode(mode, { confirmUnvalidated: true }) : actions.requestMode(mode);
    setAsking(null);
    if ('needsConfirm' in r && r.needsConfirm) { setUnvalidated(r.reason); setNotice(null); return; }
    setUnvalidated(null);
    setNotice('reason' in r ? r.reason : null);
  };

  const ask = (target: 'virtual' | 'real') => { setNotice(null); setUnvalidated(null); setAsking(target); };
  // sai da conta de agora, e não do clique: se a conta mudar com o aviso aberto, o "Confirmar" some
  const needsSwitch = asking !== null && account !== null && account.virtual !== (asking === 'virtual');
  const switchTo = async (virtual: boolean) => {
    setSwitching(true);
    setNotice(null);
    try { await onSwitchAccount?.(virtual); } catch (e) {
      setAsking(null);
      setNotice(e instanceof Error ? e.message : 'Não foi possível trocar de conta.');
    } finally { setSwitching(false); }
  };

  return (
    <div data-testid="exec-panel" className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#eef2f8]">Execução</h3>
        <HelpTip
          label="Execução"
          hint="Automático escolhe sozinho entre os padrões que dispararam: no REAL só entra APROVADO com margem validada positiva (regra fixa); no papel também aceita EM PROVA. Manual opera o padrão que você travou. O modo REAL nasce desligado a cada carga e só vale no fim do ciclo de gale."
          idPrefix="lab-exec"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span
          data-testid="mode-badge"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-bold tracking-wider ${exec.mode !== 'REAL'
            ? 'bg-indigo-500/10 text-indigo-200 border-indigo-500/50' : account?.virtual ? 'bg-teal-500/10 text-teal-200 border-teal-500/50' : 'bg-red-500/10 text-red-200 border-red-500/50'}`}
        >
          <span aria-hidden="true">●</span>
          {`Modo atual: ${exec.mode}${exec.mode === 'REAL' && account ? ` · dinheiro ${account.virtual ? 'virtual' : 'real'}` : ''}`}
        </span>
        {exec.mode === 'PAPEL' ? (
          <>
            <button type="button" disabled={switching || !account?.hasVirtual} onClick={() => ask('virtual')}
              title={account?.hasVirtual ? 'Envia ordens à Deriv com o saldo da conta demo' : 'Conecte um login que tenha conta virtual'}
              className="text-[11px] px-2.5 py-1 rounded-md border border-teal-500/40 text-teal-300 enabled:hover:border-teal-500/70 disabled:opacity-50">
              Operar com dinheiro virtual
            </button>
            <button type="button" disabled={switching || (account !== null && !account.hasReal)} onClick={() => ask('real')}
              className="text-[11px] px-2.5 py-1 rounded-md border border-red-500/40 text-red-300 enabled:hover:border-red-500/70 disabled:opacity-50">
              Operar no real
            </button>
          </>
        ) : (
          <button type="button" onClick={() => applyMode('PAPEL')} className="text-[11px] px-2.5 py-1 rounded-md border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60">
            Voltar ao papel
          </button>
        )}
      </div>

      {asking && needsSwitch && (
        <div data-testid="confirm-switch" role="alertdialog" className="flex flex-col gap-2 text-[11px] text-yellow-200 bg-yellow-500/10 border border-yellow-500/40 rounded px-3 py-2">
          <span>{`Esta aba está na conta ${account!.virtual ? 'VIRTUAL' : 'REAL'}. Para operar com dinheiro ${asking === 'virtual' ? 'virtual' : 'real'}, troque de conta primeiro.`}</span>
          <span className="flex gap-2">
            <button type="button" disabled={switching} onClick={() => { void switchTo(asking === 'virtual'); }} className="px-2 py-1 rounded border border-yellow-500/60 text-yellow-200 disabled:opacity-50">
              {switching ? 'Trocando…' : `Trocar para a conta ${asking === 'virtual' ? 'VIRTUAL' : 'REAL'}`}
            </button>
            <button type="button" onClick={() => setAsking(null)} className="px-2 py-1 rounded border border-[#2e3a52] text-[#8593aa]">Cancelar</button>
          </span>
        </div>
      )}
      {(asking === 'real' || (asking === 'virtual' && account?.virtual)) && !needsSwitch && (
        <div data-testid="confirm-real" role="alertdialog" className={`flex flex-col gap-2 text-[11px] rounded border px-3 py-2 ${asking === 'virtual'
          ? 'text-teal-200 bg-teal-500/10 border-teal-500/40' : 'text-red-200 bg-red-500/10 border-red-500/40'}`}>
          <span>{asking === 'virtual' ? 'Você vai enviar ordens à Deriv com dinheiro virtual (conta demo). Confirmar?' : 'Você vai operar com dinheiro real. Confirmar?'}</span>
          <span className="flex gap-2">
            <button type="button" onClick={() => applyMode('REAL')} className="px-2 py-1 rounded border border-current">Confirmar</button>
            <button type="button" onClick={() => setAsking(null)} className="px-2 py-1 rounded border border-[#2e3a52] text-[#8593aa]">Cancelar</button>
          </span>
        </div>
      )}
      {unvalidated && (
        <div data-testid="confirm-unvalidated" role="alertdialog" className="flex flex-col gap-2 text-[11px] text-yellow-200 bg-yellow-500/10 border border-yellow-500/40 rounded px-3 py-2">
          <span>{unvalidated}</span>
          <span className="flex gap-2">
            <button type="button" onClick={() => applyMode('REAL', true)} className="px-2 py-1 rounded border border-yellow-500/60 text-yellow-200">Confirmar mesmo assim</button>
            <button type="button" onClick={() => setUnvalidated(null)} className="px-2 py-1 rounded border border-[#2e3a52] text-[#8593aa]">Cancelar</button>
          </span>
        </div>
      )}
      {exec.galeLevel > 0 && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#c3ccdb]">
          <span>{`Ciclo em andamento: gale ${exec.galeLevel}.`}</span>
          <button
            type="button"
            onClick={() => { const r = actions.endCycle(); setNotice('reason' in r ? r.reason : null); }}
            className="px-2 py-0.5 rounded border border-[#2e3a52] text-[#c3ccdb] hover:border-red-500/60"
          >
            Encerrar ciclo
          </button>
        </div>
      )}
      {exec.mode === 'REAL' && (
        <p className="text-[10px] text-[#8593aa]">No REAL valem o stake, o gale e os stops do painel Operação desta página (stops sobre o resultado REAL do dia).</p>
      )}
      {exec.revoked && (
        <p data-testid="exec-revoked" role="alert" className="text-[11px] text-yellow-300 bg-yellow-500/10 border border-yellow-500/30 rounded px-2 py-1">{exec.revoked}</p>
      )}
      {exec.pendingMode && (
        <p data-testid="exec-pending" className="text-[11px] text-yellow-300 bg-yellow-500/10 border border-yellow-500/30 rounded px-2 py-1">
          {`Troca para ${exec.pendingMode} pedida: vale no fim do ciclo de gale.`}
        </p>
      )}
      {notice && (
        <p role="alert" className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">
          <span aria-hidden="true">▲ </span><span>{notice}</span>
        </p>
      )}

      <label className="flex items-center justify-between gap-2 text-[11px] text-[#8593aa]">
        <span>Execução</span>
        <select aria-label="Execução" value={config.exec} onChange={(e) => { const r = actions.requestExec(e.target.value as LabConfig['exec']); setNotice('reason' in r ? r.reason : null); }} className={SELECT}>
          <option value="manual">Manual</option>
          <option value="auto">Automático</option>
        </select>
      </label>

      <p data-testid="exec-status" className="text-[11px] font-mono text-[#c3ccdb]">{exec.status}</p>
      {exec.gateReason && <p data-testid="exec-gate" className="text-[11px] text-yellow-300">{exec.gateReason}</p>}

      {config.exec === 'auto' && (
        <div className="flex flex-col gap-2 border-t border-[#222c3f] pt-2">
          <label className="flex items-center justify-between gap-2 text-[11px] text-[#8593aa]">
            <span>Top por volatilidade</span>
            <select aria-label="Top por volatilidade" value={config.autoTop} onChange={(e) => updateConfig({ autoTop: Number(e.target.value) as LabConfig['autoTop'] })} className={SELECT}>
              <option value={1}>Top 1</option>
              <option value={3}>Top 3</option>
            </select>
          </label>
          <NumField label="Vantagem mínima × teórica (pts)" value={config.autoMinAdvantagePts} step={0.5} onCommit={(n) => updateConfig({ autoMinAdvantagePts: n })} />
          <NumField label="Máx. estouros" value={config.autoMaxBusts} step={1} onCommit={(n) => updateConfig({ autoMaxBusts: n })} />
          <NumField label="Máx. loss seguido" value={config.autoMaxLossStreak} step={1} onCommit={(n) => updateConfig({ autoMaxLossStreak: n })} />
          <label className="flex items-center justify-between gap-2 text-[11px] text-[#8593aa]">
            <span>Só contrato</span>
            <select aria-label="Só contrato" value={config.autoOnlyContract ?? 'all'} onChange={(e) => updateConfig({ autoOnlyContract: e.target.value === 'all' ? null : e.target.value })} className={SELECT}>
              <option value="all">Todos</option>
              {keys.map(k => <option key={k} value={k}>{contractLabel(k)}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-[11px] text-[#c3ccdb]">
            <input type="checkbox" aria-label="Priorizar menor custo" checked={config.preferLowestCost} onChange={(e) => updateConfig({ preferLowestCost: e.target.checked })} />
            Priorizar menor custo
          </label>
          <NumField label="Só os N de menor custo (0 = todos)" value={config.onlyLowestCostN ?? 0} step={1} onCommit={(n) => updateConfig({ onlyLowestCostN: n > 0 ? Math.round(n) : null })} />
        </div>
      )}

      <div data-testid="vl-section" className="flex flex-col gap-2 border-t border-[#222c3f] pt-2">
        <label className="flex items-center gap-2 text-[11px] text-[#c3ccdb]">
          <input type="checkbox" aria-label="Loss virtual" checked={config.vlOn} onChange={(e) => updateConfig({ vlOn: e.target.checked })} />
          Loss virtual
          <HelpTip label="Loss virtual" hint="Antes de abrir um ciclo, o padrão precisa perder N vezes sem entrada (cada vez que ele se forma e o tick seguinte dá loss). Mesmas regras do bot clássico: consecutivo (win zera) ou acumulado (losses nas últimas formações). Cada volatilidade conta os seus. O gale nunca é bloqueado." idPrefix="lab-vl" />
        </label>
        {config.vlOn && (
          <>
            <label className="flex items-center justify-between gap-2 text-[11px] text-[#8593aa]">
              <span>Modo</span>
              <select aria-label="Modo do loss virtual" value={config.vlMode} onChange={(e) => updateConfig({ vlMode: e.target.value as LabConfig['vlMode'] })} className={SELECT}>
                <option value="consec">Consecutivo</option>
                <option value="accum">Acumulado</option>
              </select>
            </label>
            <NumField label="Losses virtuais" value={config.vlQty} step={1} onCommit={(n) => updateConfig({ vlQty: n })} />
            {config.vlMode === 'accum' && <NumField label="Janela (formações)" value={config.vlWindow} step={1} onCommit={(n) => updateConfig({ vlWindow: n })} />}
            <label className="flex items-center justify-between gap-2 text-[11px] text-[#8593aa]">
              <span>Depois de entrar</span>
              <select aria-label="Depois de entrar" value={config.vlAfter} onChange={(e) => updateConfig({ vlAfter: e.target.value as LabConfig['vlAfter'] })} className={SELECT}>
                <option value="analyze">Voltar a analisar</option>
                <option value="recover">Continuar operando</option>
              </select>
            </label>
          </>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-[#222c3f] pt-2">
        <label className="flex items-center gap-2 text-[11px] text-[#c3ccdb]">
          <input type="checkbox" aria-label="Pausar volatilidade" checked={config.pauseOn} onChange={(e) => updateConfig({ pauseOn: e.target.checked })} />
          Pausar volatilidade depois de
          <HelpTip label="Pausa" hint="Depois de um estouro (ou de N losses seguidos) a volatilidade sai da seleção automática, em todos os contratos, pelo tempo escolhido. No manual só avisa." idPrefix="lab-pause" />
        </label>
        {config.pauseOn && (
          <>
            <label className="flex items-center justify-between gap-2 text-[11px] text-[#8593aa]">
              <span>Gatilho</span>
              <select aria-label="Gatilho da pausa" value={config.pauseTrigger} onChange={(e) => updateConfig({ pauseTrigger: e.target.value as LabConfig['pauseTrigger'] })} className={SELECT}>
                <option value="bust">Estouro do gale</option>
                <option value="losses">Losses seguidos</option>
              </select>
            </label>
            {config.pauseTrigger === 'losses' && <NumField label="Losses seguidos" value={config.pauseLosses} step={1} onCommit={(n) => updateConfig({ pauseLosses: n })} />}
            <NumField label="Duração (min)" value={config.pauseMinutes} step={1} onCommit={(n) => updateConfig({ pauseMinutes: n })} />
          </>
        )}
        {exec.pauses.map(p => (
          <div key={p.sym} data-testid={`pause-${p.sym}`} className="flex items-center justify-between gap-2 text-[11px] bg-yellow-500/10 border border-yellow-500/30 rounded px-2 py-1 text-yellow-200">
            <span>{`${p.sym} pausada · volta em ${mmss(p.remainingMs)}`}</span>
            <button type="button" onClick={() => actions.releasePause(p.sym)} className="px-2 py-0.5 rounded border border-yellow-500/50">Liberar</button>
          </div>
        ))}
        {config.exec === 'manual' && exec.pauses.length > 0 && (
          <p className="text-[10px] text-[#8593aa]">No manual a pausa só avisa: a entrada não é bloqueada.</p>
        )}
      </div>
    </div>
  );
}
