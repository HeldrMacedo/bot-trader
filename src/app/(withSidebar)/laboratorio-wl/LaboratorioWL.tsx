"use client";

import { useBearPatternLab } from '../../hooks/useBearPatternLab';
import { useLabMarketFeed } from '../../hooks/useLabMarketFeed';
import PatternLabPanel from './components/PatternLabPanel';

/** Fase 2 do módulo próprio: aqui não há ponte com o engine real, então o laboratório só opera em papel. */
export const REAL_BLOCKED_REASON =
  'O REAL do laboratório ainda funciona só na aba Laboratório W/L do Bear Bot Ultra 2. Aqui ele opera em papel.';

/** Laboratório W/L na rota própria, sem o bot clássico (exec-plan 2026-12-10, módulo próprio). */
export default function LaboratorioWL() {
  const { hasAccount } = useLabMarketFeed();
  const lab = useBearPatternLab({ hasAccount });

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
        realBlockedReason={REAL_BLOCKED_REASON}
      />
    </div>
  );
}
