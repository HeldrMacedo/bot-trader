"use client";

import { useState } from 'react';
import { MARKETS } from '../../../../services/bearbot2.types';
import type { LabActions } from '../../../../hooks/useBearPatternLab';
import { activeContractKeys, contractLabel } from '../../../../services/patternLab/contracts';
import type { GeneratedPatternView, LabView } from '../../../../services/patternLab/PatternLabEngine';
import type { LabConfig, LabStatus } from '../../../../services/patternLab/types';
import HelpTip from '../HelpTip';
import LabPatternText from './LabPatternText';
import NumField from './NumField';
import SprtBar from './SprtBar';
import { contractTone, fmtInt, fmtPct, fmtPts } from './labFormat';

interface Props {
  view: LabView;
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
  actions: LabActions;
}

const STATUS: Record<LabStatus, { label: string; tone: string }> = {
  candidato: { label: 'CANDIDATO', tone: 'bg-slate-500/15 text-slate-300 border-slate-500/40' },
  em_prova: { label: 'EM PROVA', tone: 'bg-blue-500/15 text-blue-300 border-blue-500/40' },
  aprovado: { label: 'APROVADO', tone: 'bg-green-500/15 text-green-300 border-green-500/40' },
  em_queda: { label: 'EM QUEDA', tone: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/40' },
  suspenso: { label: 'SUSPENSO', tone: 'bg-red-500/15 text-red-300 border-red-500/40' },
  reprovado: { label: 'REPROVADO', tone: 'bg-red-900/30 text-red-400 border-red-800/60' },
};
const STATUS_ORDER: LabStatus[] = ['aprovado', 'em_queda', 'em_prova', 'candidato', 'suspenso', 'reprovado'];

function download(name: string, text: string, type: string): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

function MarginCell({ p }: { p: GeneratedPatternView }) {
  if (p.validatedMargin === null) return <span data-testid={`gen-margin-${p.id}`} className="text-[#8593aa]">—</span>;
  const validated = p.status === 'aprovado' || p.status === 'em_queda';
  return (
    <span data-testid={`gen-margin-${p.id}`} className={`font-mono ${p.validatedMargin > 0 ? 'text-green-400' : 'text-red-400'}`}>
      {fmtPts(p.validatedMargin * 100)}
      <span className="ml-1 text-[9px] font-normal text-[#8593aa]">{validated ? 'margem validada' : 'em prova'}</span>
    </span>
  );
}

/** Padrões gerados pela descoberta (BH) e validados fora da amostra (SPRT), mais manuais com "validar". */
export default function GeneratedTab({ view, config, updateConfig, actions }: Props) {
  const g = view.generated;
  const [statusFilter, setStatusFilter] = useState<'all' | LabStatus>('all');
  const [scope, setScope] = useState('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  // ativos + os de padrões guardados (contrato desativado continua limpável)
  const keys = [...new Set([...activeContractKeys(config), ...g.patterns.map(p => p.key)])];

  const rows = g.patterns
    .filter(p => statusFilter === 'all' || p.status === statusFilter)
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)
      || (b.validatedMargin ?? -Infinity) - (a.validatedMargin ?? -Infinity)
      || a.sym.localeCompare(b.sym) || a.pattern.localeCompare(b.pattern));

  const doClear = () => {
    const [kind, ...rest] = scope.split(':');
    const value = rest.join(':');
    void actions.clearData(kind === 'sym' ? { sym: value } : kind === 'key' ? { key: value } : {});
    setConfirmClear(false);
  };

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await readFile(file);
      const r = actions.importPatterns(text);
      setImportMsg(`Importados: ${r.imported} · pulados: ${r.skipped}`);
    } catch {
      setImportMsg('Importados: 0 · pulados: 0 (não foi possível ler o arquivo)');
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
        <p data-testid="gen-round" className="text-xs font-mono text-[#eef2f8]">
          {g.round
            ? `Rodada atual: N = ${fmtInt(g.round.N)} testes · FDR ${String(Math.round(g.round.q * 1000) / 10).replace('.', ',')}% · candidatos aprovados pelo BH: ${g.round.approved}`
            : 'Nenhuma rodada de descoberta ainda.'}
          {g.running && <span className="ml-2 text-[#8593aa]">rodando…</span>}
        </p>
        <p className="text-[11px] text-[#8593aa]">
          O BH só decide quem entra na prova. Quem decide se um padrão vai para o dinheiro real é o SPRT, em ticks que chegaram depois da criação.
          Com um gerador justo, quase nada deve ser aprovado.
        </p>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
          <label className="flex items-center gap-2 text-[11px] text-[#c3ccdb]">
            <input
              type="checkbox"
              aria-label="Descoberta automática"
              checked={config.discoveryOn}
              onChange={(e) => updateConfig({ discoveryOn: e.target.checked })}
            />
            Descoberta automática
          </label>
          <NumField label="A cada (ticks)" value={config.discoverEvery} step={10} onCommit={(n) => updateConfig({ discoverEvery: n })} />
          <NumField label="FDR (%)" value={Math.round(config.bhQ * 1000) / 10} step={1} onCommit={(n) => updateConfig({ bhQ: n / 100 })} />
          <NumField label="Ocorrências mínimas" value={config.bhMinOcc} step={1} onCommit={(n) => updateConfig({ bhMinOcc: n })} />
          <button
            type="button"
            disabled={g.running}
            onClick={() => { void actions.generateNow(); }}
            className="text-[11px] font-bold px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
          >
            Gerar agora
          </button>
          <HelpTip label="Descoberta" hint="Testa os padrões de 4 a 8 resultados no histórico de cada volatilidade e contrato, com Benjamini-Hochberg (controla a taxa de falsos positivos). Os aprovados viram CANDIDATO e só são provados com ticks novos." idPrefix="lab-discovery" />
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8593aa]">
        <label className="flex items-center gap-2">
          Status
          <select
            aria-label="Filtrar por status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | LabStatus)}
            className="bg-[#0e131d] border border-[#222c3f] rounded-md px-2 py-1 text-xs font-semibold text-[#eef2f8]"
          >
            <option value="all">Todos</option>
            {STATUS_ORDER.map(s => <option key={s} value={s}>{`${STATUS[s].label} (${g.counts[s]})`}</option>)}
          </select>
        </label>
        <span data-testid="gen-counters">
          {`Reprovações: ${g.rejectionsTotal} · Descartadas sem payout: ${g.discardedNoPayout}`}
        </span>
        <span data-testid="gen-digits" className="font-mono">
          {`Dígitos: ${MARKETS.map(m => `${m.sym} ${fmtInt(g.digits[m.sym] ?? 0)}`).join(' · ')}`}
        </span>
      </div>

      {rows.length === 0 ? (
        <p data-testid="gen-empty" className="text-xs text-[#8593aa]">
          Nenhum padrão gerado ainda. Ligue a descoberta automática ou use GERAR AGORA (precisa de pelo menos 500 dígitos por volatilidade).
        </p>
      ) : (
        <div className="overflow-x-auto bg-[#131925] border border-[#222c3f] rounded-xl">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="text-[#8593aa] border-b border-[#222c3f] text-[9px] uppercase tracking-wider">
                <th className="px-2 py-1.5 text-left">Volatilidade</th><th className="px-2 py-1.5 text-left">Contrato</th>
                <th className="px-2 py-1.5 text-left">Padrão</th><th className="px-2 py-1.5 text-left">Origem</th>
                <th className="px-2 py-1.5 text-left">Status</th><th className="px-2 py-1.5 text-left">SPRT</th>
                <th className="px-2 py-1.5 text-right">Acerto validado</th><th className="px-2 py-1.5 text-right">Margem</th>
                <th className="px-2 py-1.5 text-right">p-valor</th><th className="px-2 py-1.5 text-right">Estouros</th>
                <th className="px-2 py-1.5 text-left">Ações</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(p => {
                const st = STATUS[p.status];
                return (
                  <tr key={p.id} data-testid={`gen-row-${p.id}`} className="border-b border-[#1a2232] text-[#c3ccdb] align-middle" title={p.log.slice(-3).map(l => l.text).join('\n')}>
                    <td className="px-2 py-1.5 font-bold">{p.sym}</td>
                    <td className="px-2 py-1.5"><span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${contractTone(p.key)}`}>{contractLabel(p.key)}</span></td>
                    <td className="px-2 py-1.5"><LabPatternText pattern={p.pattern} /></td>
                    <td className="px-2 py-1.5 text-[10px]">{p.origin}</td>
                    <td className="px-2 py-1.5">
                      <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${st.tone}`}>{st.label}</span>
                      {p.pinned && <span aria-label="Fixado" title="Fixado: não é removido" className="ml-1">🔒</span>}
                      {p.rejections > 0 && <span className="ml-1 text-[9px] text-[#8593aa]" title="Reprovações deste padrão">{`↺${p.rejections}`}</span>}
                    </td>
                    <td className="px-2 py-1.5"><SprtBar {...p.sprt} /></td>
                    <td className="px-2 py-1.5 text-right font-mono">{`${fmtPct(p.validatedAccuracy)} · ${p.validation.entries}`}</td>
                    <td className="px-2 py-1.5 text-right"><MarginCell p={p} /></td>
                    <td className="px-2 py-1.5 text-right font-mono">{p.pValue === null ? '—' : p.pValue.toExponential(1).replace('.', ',')}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{p.validation.busts}</td>
                    <td className="px-2 py-1.5">
                      <span className="flex items-center gap-1">
                        <button type="button" onClick={() => actions.pinPattern(p.id, !p.pinned)} className="px-1.5 py-0.5 rounded border border-[#2e3a52] hover:border-indigo-500/60">
                          {p.pinned ? 'Desafixar' : 'Fixar'}
                        </button>
                        <button
                          type="button"
                          disabled={p.pinned}
                          onClick={() => actions.removePattern(p.id)}
                          className="px-1.5 py-0.5 rounded border border-[#2e3a52] hover:border-red-500/60 disabled:opacity-40"
                        >
                          Remover
                        </button>
                        {p.status === 'suspenso' && (
                          <button type="button" onClick={() => actions.reactivatePattern(p.id)} className="px-1.5 py-0.5 rounded border border-yellow-500/50 text-yellow-300">
                            Reativar
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <section className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-wrap items-center gap-3 text-[11px]">
        <button type="button" onClick={() => download(`laboratorio-padroes-${stamp()}.json`, actions.exportPatterns(), 'application/json')} className="px-3 py-1.5 rounded-md border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60">
          Exportar JSON
        </button>
        <label className="px-3 py-1.5 rounded-md border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60 cursor-pointer">
          Importar JSON
          <input
            type="file"
            accept="application/json,.json"
            aria-label="Importar JSON"
            className="sr-only"
            onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = ''; }}
          />
        </label>
        {importMsg && <span data-testid="gen-import-result" className="text-[#c3ccdb]">{importMsg}</span>}
        <span className="text-[#8593aa]">Todo padrão importado entra como CANDIDATO, com corte novo e validação zerada.</span>

        <span className="ml-auto flex items-center gap-2">
          <select
            aria-label="Escopo da limpeza"
            value={scope}
            onChange={(e) => { setScope(e.target.value); setConfirmClear(false); }}
            className="bg-[#0e131d] border border-[#222c3f] rounded-md px-2 py-1 text-xs text-[#eef2f8]"
          >
            <option value="all">Tudo</option>
            {MARKETS.map(m => <option key={m.sym} value={`sym:${m.sym}`}>{`Volatilidade ${m.sym}`}</option>)}
            {keys.map(k => <option key={k} value={`key:${k}`}>{`Contrato ${contractLabel(k)}`}</option>)}
          </select>
          {confirmClear ? (
            <>
              <button type="button" onClick={doClear} className="px-2 py-1 rounded border border-red-500/60 text-red-300">Confirmar limpeza</button>
              <button type="button" onClick={() => setConfirmClear(false)} className="px-2 py-1 rounded border border-[#2e3a52] text-[#8593aa]">Cancelar</button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmClear(true)} className="px-3 py-1.5 rounded-md border border-red-500/40 text-red-300 hover:border-red-500/70">
              Limpar histórico
            </button>
          )}
        </span>
      </section>
    </div>
  );
}
