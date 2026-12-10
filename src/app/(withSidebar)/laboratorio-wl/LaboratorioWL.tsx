"use client";

import { useBearPatternLab } from '../../hooks/useBearPatternLab';
import { useLabMarketFeed } from '../../hooks/useLabMarketFeed';
import { useLabRealExecution } from '../../hooks/useLabRealExecution';
import PatternLabPanel from './components/PatternLabPanel';

/**
 * Laboratório W/L na rota própria, sem o bot clássico (exec-plan 2026-12-10, módulo próprio).
 * O REAL passa pelo executor próprio (`useLabRealExecution`): stake, gale e stops do laboratório.
 */
export default function LaboratorioWL() {
  const { hasAccount, accountInfo } = useLabMarketFeed();
  const lab = useBearPatternLab({ hasAccount });
  useLabRealExecution({
    enabled: lab.config.labOn,
    accountInfo,
    actions: lab.actions,
    mode: lab.view?.exec.mode ?? 'PAPEL',
    limits: { stopWin: lab.config.stopWin, stopLoss: lab.config.stopLoss, pnlToday: lab.view?.paper.real.today.pnl ?? 0 },
  });

  return (
    <div className="min-h-screen bg-[#0d0a18] text-[#eef2f8]">
      <div className="px-6 pt-4">
        <h1 className="text-lg font-bold">Laboratório W/L</h1>
      </div>
      <PatternLabPanel
        config={lab.config}
        updateConfig={lab.updateConfig}
        view={lab.view}
        status={lab.status}
        getRngHealth={lab.getRngHealth}
        getDigitView={lab.getDigitView}
        paperMode
        hasAccount={hasAccount}
        actions={lab.actions}
        realVia="proprio"
      />
    </div>
  );
}
