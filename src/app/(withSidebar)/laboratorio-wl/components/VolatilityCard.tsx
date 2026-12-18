"use client";

import { useState, type ReactNode } from 'react';
import { contractLabel } from '../../../services/patternLab/contracts';
import { formatPattern } from '../../../services/patternLab/patternMath';
import type { DigitSymView, GeneratedPatternView, PaperView, SymView, VirtualLossItem } from '../../../services/patternLab/PatternLabEngine';
import { buildSymRanking, type RankedRow } from '../../../services/patternLab/ranking';
import type { LabActions } from '../../../hooks/useBearPatternLab';
import type { LabConfig } from '../../../services/patternLab/types';
import HelpTip from '../../components/HelpTip';
import LabPatternText from './LabPatternText';
import DigitPatternTable from './digits/DigitPatternTable';
import { LAB_HINTS, type LabHintKey } from './labHints';
import { WINDOW_BUFFER } from '../../../services/patternLab/types';
import { STATUS, contractTone, fmtCents, fmtEntries, fmtLlr, fmtPct, fmtPts, fmtRatio, fmtUsdSigned } from './labFormat';
import { formatCents } from '../../../services/patternLab/cost';

interface Props {
  sym: string;
  name: string;
  view: SymView;
  config: LabConfig;
  paper: PaperView;
  actions: LabActions;
  mode?: 'PAPEL' | 'REAL';
  /** Padrões do livro (status de cada linha do ranking). */
  generated?: GeneratedPatternView[];
  /** null = todos os contratos. */
  contractFilter: string | null;
  /** Tempo restante da pausa desta volatilidade (item 15); null = não pausada. */
  pauseMs?: number | null;
  /** Loss virtual do padrão travado (ou o mais adiantado no automático) desta volatilidade. */
  virtualLoss?: VirtualLossItem | null;
  /** Modo Dígitos: a tabela de sequências do livro substitui as tabelas W/L. */
  digit?: DigitSymView;
  /** Loss virtual de todos os padrões contados (coluna da tabela de dígitos). */
  vlItems?: VirtualLossItem[];
}

/** Colunas de texto ficam à esquerda; números à direita. */
const LEFT = new Set(['#', 'Contrato', 'Padrão', 'Origem', 'Status', 'Ação']);

const COLUMNS: Array<{ label: string; hint: LabHintKey | null; tipLabel?: string }> = [
  { label: '#', hint: null },
  { label: 'Ação', hint: null },
  { label: 'Contrato', hint: null },
  { label: 'Padrão', hint: 'formando', tipLabel: 'Padrão' },
  { label: 'Tam.', hint: null },
  { label: 'Origem', hint: null },
  { label: 'Status', hint: 'status' },
  { label: 'Ocorr.', hint: 'ocorrencias', tipLabel: 'Ocorrências' },
  { label: 'Bruta', hint: 'bruta' },
  { label: 'Segura', hint: 'segura' },
  { label: 'Vantagem × medida', hint: 'vantagem' },
  { label: 'Margem', hint: 'margem' },
  { label: 'Expectativa/$1', hint: 'expectativa', tipLabel: 'Expectativa por $1' },
  { label: 'Loss máx.', hint: 'lossMax', tipLabel: 'Loss máximo' },
  { label: 'Estouros de gale', hint: 'estouros', tipLabel: 'Estouros' },
  { label: 'Prova (LLR / entradas)', hint: 'prova', tipLabel: 'Prova' },
  { label: 'Entradas p/ provar', hint: 'entradas', tipLabel: 'Entradas necessárias' },
  { label: 'Custo/$1', hint: 'custo', tipLabel: 'Custo por $1 do contrato' },
  { label: 'Resultado papel', hint: 'resultadoPapel', tipLabel: 'Resultado em papel' },
  { label: 'Resultado real', hint: 'resultadoReal', tipLabel: 'Resultado no real' },
];

/** Tabela dos validados: a vantagem fora da amostra é contra a taxa teórica. */
const VALIDATED_COLUMNS = COLUMNS.map((c): typeof c => (c.hint === 'vantagem' ? { label: 'Vantagem × teórica', hint: 'vantagemTeorica' } : c));

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export default function VolatilityCard({ sym, name, view, config, paper, actions, contractFilter, mode = 'PAPEL', generated, pauseMs = null, virtualLoss = null, digit, vlItems = [] }: Props) {
  const [error, setError] = useState<string | null>(null);
  const ranking = buildSymRanking(view, {
    topN: config.topN, contractFilter, maxGales: config.maxGales, galeMult: config.galeMult,
  }, generated ?? []);
  const rows = ranking.exploratory;
  const validated = ranking.validated;
  const sel = paper.selection;
  /** Bolinha verde: entrada aberta (aguardando resultado) neste padrão, papel ou real. */
  const entering = (key: string, pattern: string) =>
    paper.phase === 'pending' && !!sel && sel.sym === sym && sel.key === key && sel.pattern === pattern;
  const realBy = new Map(paper.real.byPattern.filter(p => p.sym === sym).map(p => [`${p.key}|${p.pattern}`, p]));
  const paperBy = new Map(paper.byPattern.filter(p => p.sym === sym).map(p => [`${p.key}|${p.pattern}`, p]));
  const real = mode === 'REAL';
  /** Aprovados com margem validada > 0: os únicos que a sequência de dígito pode operar no REAL. */
  const approvedIds = new Set((generated ?? []).filter(g => g.status === 'aprovado' && (g.validatedMargin ?? 0) > 0).map(g => g.id));
  /** Padrão não validado no REAL: espera a confirmação do usuário (Fase 4). */
  const [confirm, setConfirm] = useState<{ key: string; pattern: string; reason: string } | null>(null);
  const operate = (key: string, pattern: string, confirmUnvalidated = false) => {
    // `mode` é o que o botão dizia: se o modo mudou desde o último desenho, o engine recusa
    const r = actions.selectManual({ sym, key, pattern }, { mode, ...(confirmUnvalidated ? { confirmUnvalidated: true } : {}) });
    if (!r.ok && 'needsConfirm' in r && r.needsConfirm) { setConfirm({ key, pattern, reason: r.reason }); setError(null); return; }
    setConfirm(null);
    setError('reason' in r ? r.reason : null);
  };
  // Só olha as linhas exibidas: entre dezenas de padrões da janela quase sempre algum "forma".
  // Validado formando vem antes: é o único que o automático REAL pode operar.
  const formingVal = validated.findIndex(r => r.forming);
  const formingIdx = formingVal >= 0 ? formingVal : rows.findIndex(r => r.forming);
  const formingRow = formingVal >= 0 ? validated[formingVal] : formingIdx >= 0 ? rows[formingIdx] : null;
  const formingLabel = formingVal >= 0 ? `VALIDADO ${formingIdx + 1}` : `TOP ${formingIdx + 1}`;
  const tip = (label: string, key: LabHintKey) => (
    <HelpTip label={label} hint={LAB_HINTS[key]} idPrefix={`lab-${sym}`} />
  );

  return (
    <section data-testid={`vol-card-${sym}`} className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3 min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-[#eef2f8]">{`${sym} · ${name}`}</h3>
        {virtualLoss && (
          <span data-testid={`card-vl-${sym}`} className={`text-[11px] rounded px-2 py-0.5 border ${virtualLoss.open
            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200' : 'bg-[#0e131d] border-[#222c3f] text-[#c3ccdb]'}`}>
            {`Loss virtual ${virtualLoss.count}/${virtualLoss.need} · ${formatPattern(virtualLoss.pattern)}${virtualLoss.open ? ' · liberado' : ''}`}
          </span>
        )}
        {pauseMs !== null && (
          <span data-testid={`card-pause-${sym}`} className="flex items-center gap-2 text-[11px] bg-yellow-500/10 border border-yellow-500/30 rounded px-2 py-0.5 text-yellow-200">
            {`⏸ Pausada · volta em ${mmss(pauseMs)}`}
            <button type="button" onClick={() => actions.releasePause(sym)} className="px-2 py-0.5 rounded border border-yellow-500/50">Liberar</button>
          </span>
        )}
        <span className="text-[11px] text-[#8593aa]">
          {`${Math.min(view.historyCount, WINDOW_BUFFER)} dígitos no buffer · histórico ${view.historyCount}`}
        </span>
      </header>

      {view.collecting && !digit ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-[#8593aa]">{`Coletando ${view.collecting.have}/${view.collecting.need}`}</p>
          <div className="h-1.5 rounded bg-[#0e131d] overflow-hidden">
            <div className="h-full bg-indigo-500" style={{ width: `${Math.min(100, (view.collecting.have / view.collecting.need) * 100)}%` }} />
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            {view.contracts.map(c => (
              <div key={c.key} data-testid={`contract-line-${c.key}`} className="bg-[#0e131d] border border-[#222c3f] rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 min-w-0">
                <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold whitespace-nowrap ${contractTone(c.key)}`}>{contractLabel(c.key)}</span>
                <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
                  <Metric value={fmtPct(c.naturalRate)} label="taxa natural" tip={tip('Taxa natural', 'taxaNatural')} />
                  <Metric
                    value={fmtRatio(c.payout)}
                    label={c.payout === null ? 'payout indisponível' : 'payout'}
                    warn={c.payout === null}
                    tip={tip('Payout', 'payout')}
                  />
                  <Metric value={fmtPct(c.breakEven)} label="empate" tip={tip('Empate', 'empate')} />
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-1">
            {view.contracts.map(c => (
              <div key={c.key} className="flex items-center gap-3 min-w-0">
                <span className={`w-16 shrink-0 text-center text-[10px] px-1.5 py-0.5 rounded border font-bold ${contractTone(c.key)}`}>{contractLabel(c.key)}</span>
                <span data-testid={`tape-${c.key}`} className="font-mono text-[11px] tracking-[0.35em] whitespace-nowrap overflow-hidden">
                  {c.tape.split('').map((ch, i) => (
                    <span key={i} className={ch === 'W' ? 'text-green-400' : 'text-red-400'}>{ch}</span>
                  ))}
                </span>
              </div>
            ))}
            <span className="self-start">{tip('Fita W/L', 'fita')}</span>
          </div>

          {confirm && (
            <div data-testid="confirm-unvalidated" role="alertdialog" className="flex flex-col gap-2 text-[11px] text-red-200 bg-red-500/10 border border-red-500/40 rounded px-3 py-2">
              <span>{confirm.reason}</span>
              <span className="flex gap-2">
                <button type="button" onClick={() => operate(confirm.key, confirm.pattern, true)} className="px-2 py-1 rounded border border-red-500/60 text-red-200">Confirmar</button>
                <button type="button" onClick={() => setConfirm(null)} className="px-2 py-1 rounded border border-[#2e3a52] text-[#8593aa]">Cancelar</button>
              </span>
            </div>
          )}
          {error && (
            <p role="alert" className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">
              <span aria-hidden="true">▲ </span><span>{error}</span>
            </p>
          )}

          {digit ? (
            <DigitPatternTable sym={sym} digit={digit} paper={paper} mode={mode} approved={approvedIds} vlItems={vlItems} vlOn={config.vlOn} onOperate={(key, pattern) => operate(key, pattern)} />
          ) : (<>
            {formingRow && (
              <div data-testid="forming-banner" className="border border-dashed border-amber-500/50 bg-amber-500/5 rounded-lg px-3 py-2 text-xs text-amber-200 flex flex-wrap items-center gap-2">
                <span className="font-bold">⚡ PADRÃO FORMANDO:</span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${contractTone(formingRow.key)}`}>{contractLabel(formingRow.key)}</span>
                <span className="font-mono font-bold tracking-wider">
                  <LabPatternText pattern={formingRow.pattern.slice(0, -1)} /> <span className="text-[#8593aa]">_</span>
                </span>
                <span>
                  {'· falta '}
                  <span className={formingRow.pattern.endsWith('W') ? 'text-green-400 font-bold' : 'text-red-400 font-bold'}>{formingRow.pattern.slice(-1)}</span>
                  {` para disparar o ${formingLabel}`}
                </span>
                {tip('Padrão formando', 'formando')}
              </div>
            )}

            <div data-testid={`validated-${sym}`} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8593aa]">
                <span className="px-1.5 py-0.5 rounded border border-green-500/40 bg-green-500/5 text-green-300">
                  Validados · margem validada (fora da amostra)
                </span>
              </div>
              {validated.length === 0
                ? <p className="text-xs text-[#8593aa]">Nenhum padrão validado nesta volatilidade.</p>
                : renderTable(validated, 'validated-row')}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8593aa]">
              <span className="px-1.5 py-0.5 rounded border border-[#2e3a52] bg-[#0e131d]">
                {`Exploratório · janela de ${config.windowSize} dígitos — margem estimada (não validada)`}
              </span>
              <HelpTip label="Dentro × fora da amostra" hint={LAB_HINTS.amostra} idPrefix={`lab-${sym}`} wide />
            </div>

            {rows.length === 0 ? (
              <p className="text-xs text-[#8593aa]">Nenhum padrão com ocorrências suficientes na janela.</p>
            ) : renderTable(rows, 'pattern-row')}

            <p className="text-[10px] text-[#8593aa]">
              {'Ordem: margem (validada nos Validados, estimada no Exploratório), vantagem, estouros, loss máx., tamanho, custo. Maior sequência crua de L na janela: '}
              {view.contracts.map(c => `${contractLabel(c.key)} = ${c.maxRawLossRun}`).join(' · ')}
              {'.'}
            </p>
          </>)}
        </>
      )}
    </section>
  );

  function renderTable(list: RankedRow[], rowTestId: string) {
    const validatedTable = rowTestId === 'validated-row';
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-[11px] border-collapse">
          <thead>
            <tr className="text-[#8593aa] border-b border-[#222c3f]">
              {(validatedTable ? VALIDATED_COLUMNS : COLUMNS).map(col => (
                <th key={col.label} className={`px-2 py-1.5 text-[9px] uppercase tracking-wider font-semibold whitespace-nowrap ${LEFT.has(col.label) ? 'text-left' : 'text-right'}`}>
                  <span className="inline-flex items-center gap-1">
                    {col.label}
                    {col.hint && <HelpTip label={col.tipLabel ?? col.label} hint={LAB_HINTS[col.hint]} idPrefix={`lab-${sym}-col`} />}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((r, i) => (
              <tr
                key={`${r.key}-${r.pattern}`}
                data-testid={rowTestId}
                className={`border-b border-[#1a2232] text-[#c3ccdb] ${i === 0 ? 'border-l-2 border-l-indigo-500 bg-indigo-500/5' : ''}`}
              >

                <td className="px-2 py-1.5 text-left text-[#8593aa] font-bold">{i + 1}</td>
                <td className="px-2 py-1.5 text-left whitespace-nowrap">
                  {sel && sel.sym === sym && sel.key === r.key && sel.pattern === r.pattern ? (
                    <span data-testid="row-operating" className="text-[10px] font-bold text-green-300">● operando</span>
                  ) : (
                    <button
                      type="button"
                      data-testid="row-operate"
                      aria-label={`${real ? 'Operar em real' : 'Operar em papel'} ${contractLabel(r.key)} ${r.pattern}`}
                      onClick={() => operate(r.key, r.pattern)}
                      className="text-[10px] px-2 py-0.5 rounded border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60 hover:text-[#eef2f8]"
                    >
                      {real ? 'Operar em real' : 'Operar em papel'}
                    </button>
                  )}
                </td>
                <td className="px-2 py-1.5 text-left"><span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${contractTone(r.key)}`}>{contractLabel(r.key)}</span></td>
                <td className="px-2 py-1.5 text-left whitespace-nowrap" title={formatPattern(r.pattern)}>
                  <LabPatternText pattern={r.pattern} />{entering(r.key, r.pattern)
                    ? <span data-testid="entry-dot" title="Entrada aberta neste padrão" className="ml-1 text-green-400">●</span>
                    : r.forming && <span data-testid="forming-dot" title="Padrão formando: falta 1 resultado" className="ml-1 text-amber-300">●</span>}
                </td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.pattern.length}</td>
                <td data-testid="cell-origin" className="px-2 py-1.5 text-left whitespace-nowrap">
                  {r.origins.map(o => (
                    <span key={o} className={`mr-1 rounded text-[9px] px-1.5 py-0.5 ${o === 'manual' ? 'bg-indigo-500/20 text-indigo-300' : 'bg-[#1f2738] text-[#8593aa]'}`}>{o}</span>
                  ))}
                </td>
                <td data-testid="cell-status" className="px-2 py-1.5 text-left text-[#8593aa] whitespace-nowrap">
                  {r.status ? <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span> : '—'}
                </td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.stats.occurrences}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.stats.occurrences ? fmtPct(r.stats.rawAccuracy) : '—'}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.stats.occurrences ? fmtPct(r.stats.wilson) : '—'}</td>
                <td className={`px-2 py-1.5 text-right font-mono tabular-nums ${r.stats.advantagePts > 0 ? 'text-green-400' : r.stats.advantagePts < 0 ? 'text-red-400' : ''}`}>{r.stats.occurrences ? fmtPts(r.stats.advantagePts) : '—'}</td>
                <td data-testid="cell-margin" className="px-2 py-1.5 text-right font-mono tabular-nums text-[#8593aa]">{r.stats.margin === null ? '—' : fmtPts(r.stats.margin * 100)}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums text-[#8593aa] whitespace-nowrap">{fmtCents(r.stats.expectationPer1)}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.stats.maxLossStreak}</td>
                <td data-testid="cell-busts" className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${r.stats.galeBusts > 0 ? 'text-red-400' : ''}`}>
                  {`Gale ${config.maxGales} → ${r.stats.galeBusts}x em ${validatedTable ? `${r.validationEntries} entradas` : config.windowSize}`}
                </td>
                <td data-testid="cell-proof" className="px-2 py-1.5 text-right font-mono tabular-nums text-[#8593aa] whitespace-nowrap">
                  {r.proof ? `${fmtLlr(r.proof.llr)} / ${r.proof.entries}` : '—'}
                </td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums text-[#8593aa] whitespace-nowrap">{fmtEntries(r.stats.requiredEntries)}</td>
                <td data-testid="cell-cost" className="px-2 py-1.5 text-right font-mono tabular-nums text-[#8593aa] whitespace-nowrap">{formatCents(r.costPer1)}</td>
                {(() => {
                  const p = paperBy.get(`${r.key}|${r.pattern}`);
                  return (
                    <td data-testid="cell-paper" className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${!p ? 'text-[#8593aa]' : p.pnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {p ? `${p.entries} · ${fmtUsdSigned(p.pnl)}` : '—'}
                    </td>
                  );
                })()}
                {(() => {
                  const p = realBy.get(`${r.key}|${r.pattern}`);
                  return (
                    <td data-testid="cell-real" className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${!p ? 'text-[#8593aa]' : p.pnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {p ? `${p.entries} · ${fmtUsdSigned(p.pnl)}` : '—'}
                    </td>
                  );
                })()}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
}

function Metric({ value, label, tip, warn = false }: { value: string; label: string; tip: ReactNode; warn?: boolean }) {
  return (
    <div className="text-right whitespace-nowrap">
      <div className="font-mono text-sm font-bold text-[#eef2f8] tabular-nums">{value}</div>
      <div className={`text-[9px] flex items-center justify-end gap-0.5 ${warn ? 'text-yellow-400' : 'text-[#8593aa]'}`}>{label}{tip}</div>
    </div>
  );
}
