"use client";

// Aba "Configuração da IA" do Bear Bot Ultra 2 — Fase 1 (ESPECIFICACAO_IA.md §4,
// ARQUITETURA_IA.md §12/§13). Blocos entregues: 1, 2, 3 (parcial), 5 e 6.
// Bloco 4 (LLM) é Fase 3; radar, triagem pós-loss e assistente de dígito são Fase 2.
//
// O servidor é a autoridade da config (PUT /api/ai/settings valida com zod).
// Chaves BYOK: enviadas uma vez no POST; depois a UI só conhece hasKey/last4.
// Em modo Normal os blocos ficam recolhidos e nenhuma rota de IA é chamada daqui.
import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import {
  aiClient, AiClientError,
  type AiBalanceResponse, type AiCredentialStatus, type AiSettingsResponse,
} from '../../../services/aiClient';
import type { AiExecutionMode, BearBot2AiConfig } from '../../../services/ai/shared/aiConfig.schema';
import type { AiSessionStatus } from '../../../hooks/useBearBotAi';

export const NORMAL_MODE_BADGE = 'IA Desativada — Operando 100% no motor local';
export const ACTIVE_LOCKED_HINT =
  'Liberado após ≥ 300 decisões Shadow com vantagem estatística ou liberação do administrador. O progresso da elegibilidade chega na Fase 2.';

const JEV_PROVIDER = 'typesafe' as const;

const MODE_OPTIONS: { value: AiExecutionMode; label: string }[] = [
  { value: 'normal', label: 'Modo Normal (Atual)' },
  { value: 'shadow', label: 'IA Shadow (Simulação)' },
  { value: 'active', label: 'IA Ativa' },
];

const RISK_OPTIONS = [
  { value: 1, label: '1 (Muito Baixo)' },
  { value: 2, label: '2 (Baixo)' },
  { value: 3, label: '3 (Moderado)' },
  { value: 4, label: '4 (Alto)' },
  { value: 5, label: '5 (Sem filtro)' },
];

const TEST_ERRORS: Record<string, string> = {
  invalid_key: 'Chave Inválida',
  rate_limited: 'Limite de requisições do provedor atingido',
  timeout: 'Tempo esgotado ao contatar o Jev',
  upstream: 'Falha no provedor do Jev',
  no_key: 'Nenhuma chave salva',
  byok_unavailable: 'Chave própria indisponível neste servidor',
};

const fmtNum = (n: number) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(n);
const fmtCredits = (n: number) => `${fmtNum(n)} créditos`;
const milliToCredits = (s: string) => Number(s) / 1000;

const inputCls = 'w-full bg-[#070b14] border border-[#2e3a52] rounded-lg px-2 py-1.5 text-xs font-mono text-[#eef2f8] focus:outline-none focus:border-indigo-500 disabled:opacity-50';
const btnCls = 'px-3 py-1.5 text-xs font-bold rounded-md transition-all disabled:opacity-50';

export interface AiConfigTabProps {
  /** GET /api/ai/settings (carregado uma vez no bearBotUltra2). null = carregando. */
  settings: AiSettingsResponse | null;
  onSettingsSaved: (s: AiSettingsResponse) => void;
  /** Sessão de IA aberta (useBearBotAi), para o consumo da sessão. */
  sessionId?: string | null;
  aiStatus?: AiSessionStatus;
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details open className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 shadow-xl">
      <summary className="text-sm font-bold uppercase tracking-wider text-[#8593aa] cursor-pointer select-none">{title}</summary>
      <div className="flex flex-col gap-3 mt-3">{children}</div>
    </details>
  );
}

function Toggle({ label, checked, onChange, disabled, hint }: {
  label: string; checked: boolean; onChange?: (v: boolean) => void; disabled?: boolean; hint?: string;
}) {
  return (
    <label className={`flex items-center justify-between gap-3 bg-[#0e131d] p-2 border border-[#222c3f] rounded-lg ${disabled ? 'opacity-50' : ''}`}>
      <span className="flex flex-col">
        <span className="text-xs font-bold">{label}</span>
        {hint && <span className="text-[9px] text-[#8593aa]">{hint}</span>}
      </span>
      <input type="checkbox" className="w-4 h-4 accent-indigo-600" checked={checked} disabled={disabled}
        onChange={(e) => onChange?.(e.target.checked)} />
    </label>
  );
}

function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: React.ReactNode; hint?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="text-[10px] text-[#8593aa] uppercase tracking-wider block mb-1">{label}</label>
      {children}
      {hint && <p className="text-[9px] text-[#8593aa] mt-1">{hint}</p>}
    </div>
  );
}

export default function AiConfigTab({ settings, onSettingsSaved, sessionId = null, aiStatus }: AiConfigTabProps) {
  const [draft, setDraft] = useState<BearBot2AiConfig | null>(settings?.config ?? null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const [byokAvailable, setByokAvailable] = useState(true);
  const [jevCred, setJevCred] = useState<AiCredentialStatus | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [credBusy, setCredBusy] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [balance, setBalance] = useState<AiBalanceResponse | null>(null);

  useEffect(() => {
    if (settings) setDraft(settings.config);
  }, [settings]);

  const activeUnlocked = !!settings?.activeUnlocked;
  const isNormal = !draft || draft.mode === 'normal';

  // Créditos e credenciais só quando os blocos estão abertos (modo != normal).
  useEffect(() => {
    if (isNormal) return;
    let alive = true;
    aiClient.getCredentials()
      .then((r) => {
        if (!alive) return;
        setByokAvailable(r.byokAvailable);
        setJevCred(r.credentials.find((c) => c.provider === JEV_PROVIDER) ?? null);
      })
      .catch(() => {});
    aiClient.getBalance(sessionId ?? undefined)
      .then((b) => { if (alive) setBalance(b); })
      .catch(() => {});
    return () => { alive = false; };
  }, [isNormal, sessionId]);

  if (!draft) {
    return <div className="text-center text-gray-500 py-8">Carregando configuração da IA...</div>;
  }

  const set = (patch: Partial<BearBot2AiConfig>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const num = (v: string) => (v === '' ? NaN : Number(v));

  const handleSave = async () => {
    setSaving(true);
    setErrors([]);
    try {
      const saved = await aiClient.saveSettings(draft);
      onSettingsSaved(saved);
      toast.success('Configuração da IA salva');
    } catch (e) {
      const body: any = e instanceof AiClientError ? e.body : null;
      let msgs: string[];
      if (e instanceof AiClientError && e.status === 403 && body?.error === 'active_not_unlocked') {
        msgs = [`Modo Ativo ainda não liberado. ${ACTIVE_LOCKED_HINT}`];
      } else if (body?.error === 'invalid_config' && Array.isArray(body.issues)) {
        msgs = body.issues.map((i: any) => `${Array.isArray(i.path) ? i.path.join('.') : ''}: ${i.message}`);
      } else {
        msgs = [`Falha ao salvar a configuração (${body?.error ?? (e instanceof AiClientError ? e.status : 'rede')})`];
      }
      setErrors(msgs);
      toast.error(msgs[0]);
    } finally {
      setSaving(false);
    }
  };

  const credError = (e: unknown) => {
    const code = e instanceof AiClientError ? (e.body as any)?.error : null;
    return TEST_ERRORS[code] ?? `Falha na operação da chave (${code ?? 'rede'})`;
  };

  const handleSaveKey = async () => {
    const key = keyInput.trim();
    if (!key) return;
    setCredBusy(true);
    setTestMsg(null);
    try {
      const r = await aiClient.saveCredential(JEV_PROVIDER, key);
      setJevCred(r);
      toast.success('Chave salva');
    } catch (e) {
      setTestMsg({ ok: false, text: credError(e) });
    } finally {
      setKeyInput('');
      setCredBusy(false);
    }
  };

  const handleTestKey = async () => {
    setCredBusy(true);
    setTestMsg(null);
    try {
      const r = await aiClient.testCredential(JEV_PROVIDER);
      // strict está desligado no tsconfig: sem narrowing pela união discriminada.
      const { latencyMs, error } = r as { latencyMs?: number; error?: string };
      setTestMsg(r.ok
        ? { ok: true, text: `Conexão OK (${Math.round(latencyMs ?? 0)} ms)` }
        : { ok: false, text: TEST_ERRORS[error ?? ''] ?? `Falha (${error})` });
    } catch (e) {
      setTestMsg({ ok: false, text: credError(e) });
    } finally {
      setCredBusy(false);
    }
  };

  const handleRemoveKey = async () => {
    setCredBusy(true);
    setTestMsg(null);
    try {
      setJevCred(await aiClient.deleteCredential(JEV_PROVIDER));
    } catch (e) {
      setTestMsg({ ok: false, text: credError(e) });
    } finally {
      setCredBusy(false);
    }
  };

  const credBadge = draft.accessSource === 'own_api_key'
    ? (testMsg && !testMsg.ok && testMsg.text === TEST_ERRORS.invalid_key ? 'Chave Inválida'
      : jevCred?.hasKey ? 'Conectado (Chave Própria)' : 'Sem chave salva')
    : (balance?.blocked || (balance && balance.credits <= 0) ? 'Sem Saldo' : 'Créditos Ativos');

  return (
    <div className="flex flex-col gap-4">
      {/* Bloco 1 */}
      <Block title="Modo Geral e Motores">
        <div>
          <span className="text-[10px] text-[#8593aa] uppercase tracking-wider block mb-1">Modo de Operação</span>
          <div className="grid grid-cols-3 gap-2 bg-[#070b14] p-1 border border-[#2e3a52] rounded-lg">
            {MODE_OPTIONS.map((o) => {
              const locked = o.value === 'active' && !activeUnlocked;
              return (
                <button key={o.value} type="button" disabled={locked}
                  title={locked ? ACTIVE_LOCKED_HINT : undefined}
                  onClick={() => set({ mode: o.value })}
                  className={`py-2 text-xs font-bold rounded-md transition-all disabled:opacity-40 disabled:cursor-not-allowed ${draft.mode === o.value ? 'bg-indigo-600 text-white' : 'text-[#8593aa] hover:text-[#eef2f8]'}`}>
                  {o.label}
                </button>
              );
            })}
          </div>
          {!activeUnlocked && <p className="text-[9px] text-[#8593aa] mt-1">🔒 IA Ativa: {ACTIVE_LOCKED_HINT}</p>}
        </div>

        {isNormal ? (
          <div className="p-3 rounded-lg border border-[#2e3a52] bg-[#0e131d] text-center">
            <span className="text-xs font-bold text-gray-300">{NORMAL_MODE_BADGE}</span>
          </div>
        ) : (
          <>
            <Toggle label="Jev (Tempo Real)" checked={draft.jevEnabled} onChange={(v) => set({ jevEnabled: v })} />
            <Toggle label="LLM (Análise & Relatórios)" checked={draft.llmEnabled} onChange={(v) => set({ llmEnabled: v })}
              hint="Guardado agora; os recursos de LLM chegam na Fase 3." />
            <div className="flex justify-between text-[10px] font-mono text-[#8593aa]">
              <span>Versão fixa do Jev: <span className="text-cyan-400">{draft.jevModelVersion}</span></span>
              <span>Provedor LLM: <span className="text-cyan-400">Gemini</span></span>
            </div>
            {aiStatus && <p className="text-[10px] font-mono text-[#8593aa]">Sessão de IA: {aiStatus}</p>}
          </>
        )}
      </Block>

      {!isNormal && (
        <>
          {/* Bloco 2 */}
          <Block title="Fonte de Acesso e Faturamento">
            <div className="flex items-center justify-between">
              <span className="text-[10px] text-[#8593aa] uppercase tracking-wider">Origem da API</span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-indigo-500/40 text-indigo-300 bg-indigo-500/10">{credBadge}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 bg-[#070b14] p-1 border border-[#2e3a52] rounded-lg">
              {([['system_credits', 'Créditos do Sistema'], ['own_api_key', 'Minha Chave de API (BYOK)']] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => set({ accessSource: v })}
                  className={`py-2 text-xs font-bold rounded-md transition-all ${draft.accessSource === v ? 'bg-indigo-600 text-white' : 'text-[#8593aa] hover:text-[#eef2f8]'}`}>
                  {l}
                </button>
              ))}
            </div>

            {draft.accessSource === 'system_credits' ? (
              <>
                <p className="text-[9px] text-[#8593aa]">Consumo: 1 crédito ≈ 1 chamada Jev (tabela de preços no servidor).</p>
                <Field label="Ação ao Zerar Créditos" htmlFor="ai-zero-credits">
                  <select id="ai-zero-credits" className={inputCls} value={draft.onZeroCredits}
                    onChange={(e) => set({ onZeroCredits: e.target.value as BearBot2AiConfig['onZeroCredits'] })}>
                    <option value="fallback_normal">Voltar automaticamente ao Modo Normal</option>
                    <option value="pause_session">Pausar bot e notificar</option>
                  </select>
                </Field>
                <Field label="Alerta de Saldo Baixo (créditos)" htmlFor="ai-low-credits">
                  <input id="ai-low-credits" type="number" min={0} className={inputCls} value={draft.lowCreditsAlertThreshold}
                    onChange={(e) => set({ lowCreditsAlertThreshold: num(e.target.value) })} />
                </Field>
              </>
            ) : !byokAvailable ? (
              <p className="text-[10px] text-yellow-400">Chave própria indisponível neste servidor.</p>
            ) : jevCred?.hasKey ? (
              <div className="flex flex-col gap-2 bg-[#0e131d] p-2 border border-[#222c3f] rounded-lg">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-[#8593aa] uppercase tracking-wider">Chave API Jev salva</span>
                  <span className="font-mono text-xs text-cyan-400">••••{jevCred.last4}</span>
                </div>
                <div className="flex gap-2">
                  <button type="button" disabled={credBusy} onClick={handleTestKey} className={`${btnCls} bg-[#18202f] border border-[#2e3a52] hover:bg-[#222c3f]`}>Testar Conexão</button>
                  <button type="button" disabled={credBusy} onClick={handleRemoveKey} className={`${btnCls} bg-red-600/20 border border-red-500/40 text-red-300 hover:bg-red-600/30`}>Remover</button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <Field label="Chave API Jev" htmlFor="ai-jev-key" hint="Enviada uma vez ao servidor (criptografada); depois só os 4 últimos caracteres aparecem.">
                  <input id="ai-jev-key" type="password" autoComplete="off" placeholder="sk-..." className={inputCls}
                    value={keyInput} onChange={(e) => setKeyInput(e.target.value)} />
                </Field>
                <button type="button" disabled={credBusy || !keyInput.trim()} onClick={handleSaveKey} className={`${btnCls} bg-indigo-600 hover:bg-indigo-500 text-white self-start`}>Salvar chave</button>
              </div>
            )}
            {testMsg && <p className={`text-[10px] font-bold ${testMsg.ok ? 'text-green-400' : 'text-red-400'}`}>{testMsg.text}</p>}
          </Block>

          {/* Bloco 3 (parcial) */}
          <Block title="Execução em Tempo Real (Jev)">
            <Toggle label="Pre-Trade Gate (Por Oportunidade)" checked={draft.preTradeGateEnabled}
              onChange={(v) => set({ preTradeGateEnabled: v })} hint="Na Fase 1 o Jev só observa (Shadow): nenhuma entrada é bloqueada." />
            <Field label={`Confiança Mínima para Comprar: ${draft.minApprovalProbability.toFixed(2)}`} htmlFor="ai-min-prob">
              <input id="ai-min-prob" type="range" min={0.5} max={0.95} step={0.05} className="w-full accent-indigo-600"
                value={draft.minApprovalProbability}
                onChange={(e) => set({ minApprovalProbability: Math.round(Number(e.target.value) * 100) / 100 })} />
            </Field>
            <Field label="Risco Máximo Aceito" htmlFor="ai-max-risk">
              <select id="ai-max-risk" className={inputCls} value={draft.maxRiskScore}
                onChange={(e) => set({ maxRiskScore: Number(e.target.value) })}>
                {RISK_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </Field>
            <Field label="Fallback em Timeout ou Erro de API" htmlFor="ai-fallback">
              <select id="ai-fallback" className={inputCls} value={draft.fallbackPolicy}
                onChange={(e) => set({ fallbackPolicy: e.target.value as BearBot2AiConfig['fallbackPolicy'] })}>
                <option value="fallback_local">Seguir motor local (BearBot2Engine)</option>
                <option value="skip_entry">Cancelar entrada (Conservador)</option>
              </select>
            </Field>
            <Field label={`Timeout Máximo do Jev: ${draft.jevTimeoutMs} ms`} htmlFor="ai-timeout">
              <input id="ai-timeout" type="range" min={200} max={1000} step={50} className="w-full accent-indigo-600"
                value={draft.jevTimeoutMs} onChange={(e) => set({ jevTimeoutMs: Number(e.target.value) })} />
            </Field>
            <Toggle label="Permitir Jev escolher Single vs Combo" checked={draft.allowComboRouting}
              onChange={(v) => set({ allowComboRouting: v })} />
            <Toggle label="Radar Periódico no MarketGrid" checked={false} disabled hint="Fase 2" />
            <Toggle label="Triagem Pós-Loss" checked={false} disabled hint="Fase 2" />
            <Toggle label="Assistente de Dígito Dinâmico" checked={false} disabled hint="Fase 2" />
          </Block>

          {/* Bloco 4 */}
          <Block title="Análise, Relatórios e Calibração (LLM)">
            <p className="text-[10px] text-[#8593aa]">Disponível na Fase 3 (relatório de sessão, calibrador e explicação no IntelPanel).</p>
          </Block>

          {/* Bloco 5 */}
          <Block title="Proteção, Latência e Controle de Custos">
            <Field label="Circuit Breaker da API (falhas consecutivas, 2–10)" htmlFor="ai-circuit"
              hint="Volta ao Modo Normal após N falhas consecutivas da API.">
              <input id="ai-circuit" type="number" min={2} max={10} className={inputCls} value={draft.maxConsecutiveApiErrors}
                onChange={(e) => set({ maxConsecutiveApiErrors: num(e.target.value) })} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Máx. chamadas Jev / sessão" htmlFor="ai-max-jev">
                <input id="ai-max-jev" type="number" min={0} className={inputCls} value={draft.maxJevCallsPerSession}
                  onChange={(e) => set({ maxJevCallsPerSession: num(e.target.value) })} />
              </Field>
              <Field label="Máx. chamadas LLM / sessão" htmlFor="ai-max-llm">
                <input id="ai-max-llm" type="number" min={0} className={inputCls} value={draft.maxLlmCallsPerSession}
                  onChange={(e) => set({ maxLlmCallsPerSession: num(e.target.value) })} />
              </Field>
            </div>
          </Block>

          {/* Bloco 6 */}
          <Block title="Telemetria, Saldo e Consumo">
            <div className="flex items-center justify-between bg-[#0e131d] p-3 border border-[#222c3f] rounded-lg">
              <span className="text-[10px] text-[#8593aa] uppercase tracking-wider">Saldo</span>
              <span className="font-bold font-mono text-sm text-yellow-500">{balance ? fmtCredits(balance.credits) : '—'}</span>
            </div>
            {balance?.session && (
              <p className="text-[10px] font-mono text-[#8593aa]">
                {`${balance.session.jevCalls} chamadas Jev · ${balance.session.llmCalls} LLM · ${fmtNum(milliToCredits(balance.session.spentMilli))} créditos gastos`}
              </p>
            )}
            <Toggle label="Persistir Decisões da IA no Histórico" checked={draft.persistAiMetadata}
              onChange={(v) => set({ persistAiMetadata: v })} />
            <Toggle label="Registrar Entradas Vetadas (Shadow/Ativo)" checked={false} disabled hint="Fase 2" />
          </Block>
        </>
      )}

      {errors.length > 0 && (
        <div role="alert" className="p-3 rounded-lg border border-red-800 bg-[#1f0d0f] text-[10px] font-mono text-red-300 flex flex-col gap-1">
          {errors.map((m) => <span key={m}>{m}</span>)}
        </div>
      )}

      <button type="button" disabled={saving} onClick={handleSave}
        className="py-3 rounded-lg font-bold text-xs bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50">
        Salvar configuração
      </button>
    </div>
  );
}
