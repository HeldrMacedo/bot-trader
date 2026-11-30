"use client";

import { contractLabel } from '../../../../services/patternLab/contracts';
import type { PaperView } from '../../../../services/patternLab/PatternLabEngine';
import type { LabActions } from '../../../../hooks/useBearPatternLab';
import LabPatternText from './LabPatternText';
import { contractTone } from './labFormat';

const daySummary = (d: { entries: number; wins: number; losses: number; pnl: number }) =>
  d.entries ? `${d.entries} · ${d.wins}W/${d.losses}L · ${money(d.pnl)}` : '—';

function ByPatternTable({ testId, title, rows }: { testId: string; title: string; rows: PaperView['byPattern'] }) {
  return (
    <div className="overflow-x-auto bg-[#131925] border border-[#222c3f] rounded-xl">
      <h4 className="px-3 pt-2 text-[10px] font-bold uppercase tracking-wider text-[#8593aa]">{title}</h4>
      <table data-testid={testId} className="w-full text-[11px] border-collapse">
        <thead>
          <tr className="text-[#8593aa] border-b border-[#222c3f] text-[9px] uppercase tracking-wider">
            <th className="px-2 py-1.5 text-left">Volatilidade</th><th className="px-2 py-1.5 text-left">Contrato</th>
            <th className="px-2 py-1.5 text-left">Padrão</th><th className="px-2 py-1.5 text-right">Entradas</th>
            <th className="px-2 py-1.5 text-right">W</th><th className="px-2 py-1.5 text-right">L</th><th className="px-2 py-1.5 text-right">Resultado</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={`${r.sym}-${r.key}-${r.pattern}`} className="border-b border-[#1a2232] text-[#c3ccdb]">
              <td className="px-2 py-1.5 font-bold">{r.sym}</td>
              <td className="px-2 py-1.5">{contractLabel(r.key)}</td>
              <td className="px-2 py-1.5"><LabPatternText pattern={r.pattern} /></td>
              <td className="px-2 py-1.5 text-right font-mono">{r.entries}</td>
              <td className="px-2 py-1.5 text-right font-mono">{r.wins}</td>
              <td className="px-2 py-1.5 text-right font-mono">{r.losses}</td>
              <td className={`px-2 py-1.5 text-right font-mono ${r.pnl > 0 ? 'text-green-400' : r.pnl < 0 ? 'text-red-400' : ''}`}>{money(r.pnl)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const money = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(n).toFixed(2).replace('.', ',')}`;

function download(csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `laboratorio-wl-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Log de operações do laboratório (papel) + resumo por padrão + CSV do item 18. */
export default function LogTab({ paper, actions }: { paper: PaperView; actions: LabActions }) {
  // papel e real num só log, mais novo primeiro (os ids repetem entre as duas listas: a chave leva o modo)
  const records = [...paper.records, ...(paper.realRecords ?? [])].sort((a, b) => Date.parse(b.t) - Date.parse(a.t));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-[#8593aa]">
          Cada entrada guarda o padrão, as métricas do ranking, o payout e o custo daquele momento. O CSV inclui também as entradas do controle.
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => download(actions.exportCsv())}
            className="text-[11px] px-3 py-1.5 rounded-md border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60"
          >
            Baixar CSV
          </button>
          {/* `;` e vírgula decimal: o Excel em português abre o CSV padrão numa coluna só */}
          <button
            type="button"
            onClick={() => download(actions.exportCsv({ excelBr: true }))}
            className="text-[11px] px-3 py-1.5 rounded-md border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60"
          >
            CSV para Excel (pt-BR)
          </button>
        </div>
      </div>

      {paper.byPattern.length > 0 && <ByPatternTable testId="by-pattern" title="Papel por padrão" rows={paper.byPattern} />}
      {paper.real.byPattern.length > 0 && <ByPatternTable testId="real-by-pattern" title="Real por padrão" rows={paper.real.byPattern} />}
      {paper.real.byContract.length > 0 && (
        <div className="overflow-x-auto bg-[#131925] border border-[#222c3f] rounded-xl">
          <h4 className="px-3 pt-2 text-[10px] font-bold uppercase tracking-wider text-[#8593aa]">Real por contrato</h4>
          <table data-testid="real-by-contract" className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="text-[#8593aa] border-b border-[#222c3f] text-[9px] uppercase tracking-wider">
                <th className="px-2 py-1.5 text-left">Volatilidade</th><th className="px-2 py-1.5 text-left">Contrato</th>
                <th className="px-2 py-1.5 text-right">Hoje</th><th className="px-2 py-1.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {paper.real.byContract.map(r => (
                <tr key={`${r.sym}-${r.key}`} data-testid={`real-contract-${r.sym}-${r.key}`} className="border-b border-[#1a2232] text-[#c3ccdb]">
                  <td className="px-2 py-1.5 font-bold">{r.sym}</td>
                  <td className="px-2 py-1.5">{contractLabel(r.key)}</td>
                  <td data-testid="real-contract-today" className={`px-2 py-1.5 text-right font-mono ${r.today.pnl > 0 ? 'text-green-400' : r.today.pnl < 0 ? 'text-red-400' : ''}`}>{daySummary(r.today)}</td>
                  <td data-testid="real-contract-total" className={`px-2 py-1.5 text-right font-mono ${r.total.pnl > 0 ? 'text-green-400' : r.total.pnl < 0 ? 'text-red-400' : ''}`}>{daySummary(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {records.length === 0 ? (
        <p data-testid="log-empty" className="text-xs text-[#8593aa]">Nenhuma entrada ainda.</p>
      ) : (
        <div className="overflow-x-auto bg-[#131925] border border-[#222c3f] rounded-xl">
          <table data-testid="log-table" className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="text-[#8593aa] border-b border-[#222c3f] text-[9px] uppercase tracking-wider">
                <th className="px-2 py-1.5 text-left">Hora</th><th className="px-2 py-1.5 text-left">Modo</th>
                <th className="px-2 py-1.5 text-left">Volatilidade</th><th className="px-2 py-1.5 text-left">Contrato</th>
                <th className="px-2 py-1.5 text-left">Padrão</th><th className="px-2 py-1.5 text-right">Gale</th>
                <th className="px-2 py-1.5 text-right">Stake</th><th className="px-2 py-1.5 text-right">Payout</th>
                <th className="px-2 py-1.5 text-left">Resultado</th><th className="px-2 py-1.5 text-right">Lucro</th>
                <th className="px-2 py-1.5 text-right">Saldo</th>
              </tr>
            </thead>
            <tbody>
              {records.map(r => (
                <tr key={`${r.mode}-${r.id}`} data-testid="log-row" className="border-b border-[#1a2232] text-[#c3ccdb]">
                  <td className="px-2 py-1.5 font-mono">{new Date(r.t).toLocaleTimeString('pt-BR')}</td>
                  <td className="px-2 py-1.5"><span className="rounded border border-[#2e3a52] text-[9px] px-1 text-[#8593aa]">[{r.mode}]</span></td>
                  <td className="px-2 py-1.5 font-bold">{r.sym}</td>
                  <td className="px-2 py-1.5"><span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${contractTone(r.key)}`}>{contractLabel(r.key)}</span></td>
                  <td className="px-2 py-1.5"><LabPatternText pattern={r.pattern} /></td>
                  <td className="px-2 py-1.5 text-right font-mono">{r.galeLevel}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{`$${r.stake.toFixed(2).replace('.', ',')}`}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{r.payout === null ? '—' : r.payout.toFixed(3).replace('.', ',')}</td>
                  <td className={`px-2 py-1.5 font-bold ${r.result === 'WIN' ? 'text-green-400' : 'text-red-400'}`}>{r.result}</td>
                  <td className={`px-2 py-1.5 text-right font-mono ${r.profit >= 0 ? 'text-green-400' : 'text-red-400'}`}>{money(r.profit)}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{r.balance === null ? '—' : `$${r.balance.toFixed(2).replace('.', ',')}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
