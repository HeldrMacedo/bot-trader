"use client";

import { useBearPatternLab } from '../../hooks/useBearPatternLab';
import { activeAccountId, labAccount, switchLabAccount, useLabMarketFeed, useLabTicks } from '../../hooks/useLabMarketFeed';
import { useLabRealExecution } from '../../hooks/useLabRealExecution';
import { useLabResultSound } from '../../hooks/useLabResultSound';
import PatternLabPanel from './components/PatternLabPanel';

/**
 * Laboratório W/L na rota própria, sem o bot clássico (exec-plan 2026-12-10, módulo próprio).
 * O REAL passa pelo executor próprio (`useLabRealExecution`): stake, gale e stops do laboratório.
 */
export default function LaboratorioWL() {
  const { connected, hasAccount, accountInfo } = useLabMarketFeed();
  const lab = useBearPatternLab({ hasAccount, accountId: activeAccountId(accountInfo) });
  useLabTicks(connected && lab.config.labOn);
  // Som de resultado igual ao do Bear Bot Ultra 2, no papel e no REAL próprio.
  useLabResultSound(lab.view?.paper);
  useLabRealExecution({
    enabled: lab.config.labOn,
    ready: lab.view !== null,
    accountInfo,
    actions: lab.actions,
    mode: lab.view?.exec.mode ?? 'PAPEL',
  });

  return (
    // overflow-x-clip: os balões de ajuda, invisíveis, passam da borda e criavam rolagem horizontal na página
    <div className="min-h-screen overflow-x-clip bg-[#0d0a18] text-[#eef2f8]">
      <div className="px-6 pt-4">
        <h1 className="text-lg font-bold">Laboratório W/L</h1>
      </div>
      <PatternLabPanel
        config={lab.config}
        updateConfig={lab.updateConfig}
        view={lab.view}
        status={lab.status}
        getRngHealth={lab.getRngHealth}
        hasAccount={hasAccount}
        account={labAccount(accountInfo)}
        onSwitchAccount={(virtual) => switchLabAccount(accountInfo, virtual)}
        actions={lab.actions}
      />
    </div>
  );
}
