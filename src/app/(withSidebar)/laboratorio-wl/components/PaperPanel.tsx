"use client";

import { useState } from 'react';
import { contractLabel } from '../../../services/patternLab/contracts';
import type { PaperView } from '../../../services/patternLab/PatternLabEngine';
import type { LabConfig } from '../../../services/patternLab/types';
import type { LabActions } from '../../../hooks/useBearPatternLab';
import HelpTip from '../../components/HelpTip';
import LabPatternText from './LabPatternText';
import NumField from './NumField';
import type { RealVia } from './labFormat';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
  paper: PaperView;
  actions: LabActions;
  /** Quem executa o REAL: no executor próprio estes campos valem também para o REAL. */
  realVia?: RealVia;
}

const money = (n: number) => `$${n.toFixed(2).replace('.', ',')}`;
const signed = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(n).toFixed(2).replace('.', ',')}`;

function phaseText(p: PaperView): string {
  switch (p.phase) {
    case 'idle': return 'Nenhum padrão travado. Escolha uma linha do ranking e use "Operar em papel".';
    case 'pending': return 'Entrada aberta: liquida no próximo tick.';
    case 'stopped': return p.stopReason ?? 'Parado.';
    default: return p.galeLevel > 0
      ? `Gale ${p.galeLevel}: esperando o padrão se formar de novo (stake ${money(p.curStake)}).`
      : 'Esperando o padrão se formar.';
  }
}

/** Papel operacional (D4, D14): saldo próprio, uma operação por vez. Na página própria os campos valem também para o REAL. */
export default function PaperPanel({ config, updateConfig, paper, actions, realVia = 'classico' }: Props) {
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const release = () => {
    const r = actions.clearManual();
    setNotice('reason' in r ? r.reason : null);
  };

  return (
    <div data-testid="paper-panel" className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#eef2f8]">{realVia === 'proprio' ? 'Operação (papel e REAL)' : 'Papel operacional'}</h3>
        <HelpTip
          label={realVia === 'proprio' ? 'Operação' : 'Papel operacional'}
          hint={realVia === 'proprio'
            ? 'O papel simula entradas com dinheiro de mentira, usando o payout real da Deriv e liquidando no tick seguinte, com saldo próprio. Stake, gales, multiplicador e stops valem para o papel e para o REAL desta página; no REAL os stops olham o resultado REAL do dia.'
            : 'Simula entradas com dinheiro de mentira, usando o payout real da Deriv e liquidando no tick seguinte, como o contrato real. Tem saldo próprio, separado do bot clássico. Estes campos valem só para o papel: no REAL valem stake, gale e stops do bot clássico.'}
          idPrefix="lab-paper"
        />
      </div>

      <div className="flex items-end justify-between gap-2">
        <div>
          <div data-testid="paper-balance" className="font-mono text-xl font-bold text-[#eef2f8] tabular-nums">{money(paper.balance)}</div>
          <div className="text-[10px] text-[#8593aa]">{`saldo de papel · início ${money(paper.start)}`}</div>
        </div>
        <div className="text-right">
          <div data-testid="paper-pnl" className={`font-mono text-sm font-bold tabular-nums ${paper.pnl > 0 ? 'text-green-400' : paper.pnl < 0 ? 'text-red-400' : 'text-[#c3ccdb]'}`}>{signed(paper.pnl)}</div>
          <div data-testid="paper-today" className="text-[10px] text-[#8593aa]">
            {`hoje: ${paper.today.entries} entradas · ${paper.today.wins}W/${paper.today.losses}L · ${signed(paper.today.pnl)}`}
          </div>
          {paper.real.totals.entries > 0 && (
            <div data-testid="paper-real-total" className={`text-[10px] ${paper.real.pnl >= 0 ? 'text-green-400/80' : 'text-red-400/80'}`}>
              {`real total: ${paper.real.totals.entries} ${paper.real.totals.entries === 1 ? 'entrada' : 'entradas'} · ${signed(paper.real.pnl)}`}
            </div>
          )}
          {paper.real.today.entries > 0 && (
            <div data-testid="paper-real-today" className="text-[10px] text-[#8593aa]">
              {`real hoje: ${paper.real.today.entries} ${paper.real.today.entries === 1 ? 'entrada' : 'entradas'} · ${paper.real.today.wins}W/${paper.real.today.losses}L · ${signed(paper.real.today.pnl)}`}
            </div>
          )}
        </div>
      </div>

      <div data-testid="paper-selection" className="bg-[#0e131d] border border-[#222c3f] rounded-lg px-3 py-2 flex flex-col gap-1">
        {paper.selection ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#c3ccdb]">
            <span className="font-bold">{paper.selection.sym}</span>
            <span>{contractLabel(paper.selection.key)}</span>
            <LabPatternText pattern={paper.selection.pattern} />
            {paper.locked && <span className="text-[10px] text-amber-300 border border-amber-500/40 rounded px-1">🔒 ciclo em andamento</span>}
          </div>
        ) : null}
        <p data-testid="paper-phase" className="text-[11px] text-[#8593aa]">{phaseText(paper)}</p>
        {paper.skippedNoPayout > 0 && (
          <p className="text-[10px] text-yellow-400">{`${paper.skippedNoPayout} entrada(s) ignorada(s) por falta de payout (precisa de conta conectada).`}</p>
        )}
        {paper.busts > 0 && <p className="text-[10px] text-red-300">{`${paper.busts} estouro(s) de gale.`}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <NumField label="Stake" value={config.stake} suffix="$" onCommit={(n) => updateConfig({ stake: n })} />
        <NumField label="Multiplicador do gale" value={config.galeMult} suffix="×" onCommit={(n) => updateConfig({ galeMult: n })} />
        <NumField label="Gales" value={config.maxGales} step={1} onCommit={(n) => updateConfig({ maxGales: n })} />
        <NumField label="Stop win" value={config.stopWin} suffix="$" onCommit={(n) => updateConfig({ stopWin: n })} />
        <NumField label="Stop loss" value={config.stopLoss} suffix="$" onCommit={(n) => updateConfig({ stopLoss: n })} />
        <NumField label="Saldo inicial de papel" value={config.paperBalanceStart} suffix="$" onCommit={(n) => updateConfig({ paperBalanceStart: n })} />
      </div>

      {notice && (
        <p role="alert" className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">
          <span aria-hidden="true">▲ </span><span>{notice}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!paper.selection}
          onClick={release}
          className="text-[11px] px-2.5 py-1 rounded-md border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60 disabled:opacity-40"
        >
          Destravar padrão
        </button>
        {confirmReset ? (
          <span className="flex items-center gap-1.5 text-[11px]">
            <span className="text-amber-300">Zerar saldo e log de papel?</span>
            <button type="button" onClick={() => { actions.resetPaper(); setConfirmReset(false); setNotice(null); }} className="px-2 py-1 rounded border border-red-500/60 text-red-300">Confirmar</button>
            <button type="button" onClick={() => setConfirmReset(false)} className="px-2 py-1 rounded border border-[#2e3a52] text-[#8593aa]">Cancelar</button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirmReset(true)} className="text-[11px] px-2.5 py-1 rounded-md border border-red-500/40 text-red-300 hover:bg-red-500/10">
            ZERAR PAPEL
          </button>
        )}
      </div>
    </div>
  );
}
