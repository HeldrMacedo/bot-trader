# Especificação de Funcionalidades: IA Híbrida (Jev + LLM API) — Bear Bot Ultra 2

Este documento especifica a arquitetura, as funcionalidades, os controles da nova **Aba de Configuração da IA**, o fluxo de venda de créditos via **InfinitePay Checkout (Pix e Cartão de Crédito)** e os contratos técnicos para integrar inteligência artificial externa ao módulo `bear-bot-ultra-2` (Deriv), preservando a velocidade e a segurança do motor determinístico atual (`BearBot2Engine.ts`).

---

## 1. Visão Geral e Arquitetura em 3 Camadas

Em operações baseadas em ticks na Deriv, chamadas lentas de texto não podem bloquear o envio de ordens. Por isso, o sistema opera em **3 camadas desacopladas**:

1. **Camada 0 — Motor Determinístico Local (`BearBot2Engine.ts`):**
   * Executa em `0 ms` a cada tick recebido via WebSocket.
   * Responsável por leitura de ticks, cálculo de `bearbot2.score.ts`, janelas de *Virtual Loss (VL)*, contagem sob foco, gerenciamento de stake, Stop Win / Stop Loss e envio da ordem para a Deriv.
   * **Nunca é substituído pela IA** — ele mantém a palavra final sobre limites financeiros e travas de risco.

2. **Camada 1 — Julgamento Rápido em Tempo Real (Jev API — System 1):**
   * Latência típica: `70–500 ms`.
   * Não gera texto livre; recebe um estado numérico compacto e retorna decisões tipadas com probabilidade e confiança usando os primitivos `Noul` (sim/não probabilístico), `Score` (nota em escala) e `Choice` (seleção entre opções fechadas).
   * Atua **por oportunidade** (Pre-Trade Gate), **periodicamente** (10–30s no `MarketGrid`) e **imediatamente após um loss**.

3. **Camada 2 — Raciocínio, Explicabilidade e Estratégia (LLM API — System 2):**
   * Latência típica: `2–10 s` (100% assíncrona, fora do caminho crítico de compra).
   * Atua em relatórios de sessão, explicação em linguagem natural no `IntelPanel`, calibração periódica de pesos (`AiCustomWeights` / `AiMinScore`) e configuração via texto (*Text-to-BotConfig*).

---

## 2. Modos de Operação Global

O usuário terá controle explícito sobre o nível de atuação da IA na sessão:

| Modo | Comportamento | Chamadas Externas |
| :--- | :--- | :--- |
| **Modo Normal (Atual)** | Execução 100% idêntica à versão atual do `BearBot2Engine.ts` (regras locais, pesos e scores heurísticos). | Nenhuma (custo zero) |
| **Modo IA — Shadow / Sugestão** | A IA analisa o mercado e as oportunidades em paralelo, registra o que teria feito e exibe sugestões na UI, mas **não bloqueia nem altera** compras reais. Ideal para validação e calibração. | Jev e/ou LLM (conforme habilitado) |
| **Modo IA — Ativo (Com Travas)** | O Jev pode aprovar/vetar entradas, priorizar mercados ou acionar pausas pós-loss dentro dos limites configurados pelo usuário. A LLM gera relatórios e sugestões de calibração. | Jev e/ou LLM (conforme habilitado) |

---

## 3. Catálogo de Funcionalidades

### 3.1 Funcionalidades com Jev (System 1 — Alta Frequência / Baixa Latência)

#### F1. Pre-Trade Decision Gate (*Por Oportunidade*)
* **Gatilho:** Disparado exatamente quando o `BearBot2Engine.ts` encontra um sinal válido (atingiu `AiMinScore`, critérios de VL e sincronia) imediatamente antes de enviar a ordem para a Deriv.
* **Payload enviado:** Snapshot compacto (<350 tokens) contendo: ativo, score calculado, janela de VL atual, últimos 15–20 dígitos, métrica de sincronia, acurácia recente do `IntelPanel`, drawdown atual da sessão e modo de entrada candidato (`single` ou `combo`).
* **Avaliação paralela (1 chamada fan-out):**
  * `approve_entry` (`Noul`): Probabilidade de o contexto favorecer a entrada.
  * `market_risk` (`Score` 1–5): Nível de risco estrutural no momento.
  * `recommended_mode` (`Choice`: `single | combo | skip`): Recomenda entrada simples, combo multi-leg ou pular.
* **Regra de decisão:** O motor só executa a ordem se `approve_entry >= limiarConfigurado` e `market_risk <= riscoMaximo`.

#### F2. Radar Periódico de Mercados (*A cada 10s, 15s, 20s ou 30s*)
* **Gatilho:** Timer assíncrono em background enquanto o bot estiver monitorando o `MarketGrid.tsx`.
* **Payload enviado:** Resumo estatístico de cada ativo ativo no grid (entropia de dígitos, taxa de acerto virtual recente, estabilidade de score).
* **Avaliação:**
  * `best_market` (`Choice`): Melhor ativo líder para focar no ciclo atual.
  * `market_status` (`Score` por ativo): Classifica cada card em **Favorável**, **Neutro** ou **Hostil**.
* **Ação na UI/Motor:** Atualiza badges visuais no `MarketGrid.tsx` e, se autorizado pelo usuário, ativa/desativa automaticamente a elegibilidade dos ativos ou troca o ativo líder.

#### F3. Triagem Instantânea Pós-Loss (`bearBot2EnginePostLoss`)
* **Gatilho:** Disparado imediatamente após o encerramento de uma operação com perda (ou após *X* perdas consecutivas).
* **Avaliação (`Choice`):** Classifica o evento em:
  * `normal_variance`: Ruído estatístico normal → mantém fluxo padrão de recuperação.
  * `regime_shift`: Mudança de padrão no ativo → aplica cooldown configurável ou eleva exigência de VL.
  * `sync_broken`: Quebra de sincronia entre mercados → sugere/executa troca de ativo no `MarketGrid`.
  * `halt_session`: Cenário hostil crítico → pausa o bot preventivamente e notifica o usuário.

#### F4. Assistente de Seleção de Dígito (`DynamicDigitPanel`)
* **Gatilho:** Quando o modo de dígito dinâmico/automático tem 2 ou mais dígitos candidatos empatados ou próximos no motor matemático.
* **Avaliação (`Choice`):** Escolhe entre os dígitos candidatos ou `hold` (aguardar mais ticks).

---

### 3.2 Funcionalidades com LLM API (System 2 — Análise e Gestão)

#### F5. Relatório Estratégico de Sessão
* **Gatilhos configuráveis:**
  * Automático ao encerrar a sessão (Stop Win, Stop Loss ou Stop Manual).
  * Periódico a cada *N* operações finalizadas (ex.: a cada 20 trades).
  * Sob demanda (botão *"Gerar Relatório IA"* no painel).
* **Conteúdo gerado:**
  * Resumo executivo de desempenho (Win Rate, Payoff, Drawdown, impacto das decisões do Jev).
  * Ranking de performance por mercado do `MarketGrid`.
  * Comparativo de eficácia entre entradas simples vs `Combo`.
  * Diagnóstico de faixas de `AiMinScore` onde houve maior incidência de perdas.
  * 3 recomendações práticas para a próxima sessão.

#### F6. Calibrador Inteligente de Pesos e Score
* **Gatilho:** A cada *N* minutos (ex.: 10 ou 15 min) ou a cada *N* operações.
* **Funcionamento:** Analisa o histórico recente de acertos/erros por fator do `bearbot2.score.ts` e devolve um JSON estruturado sugerindo ajustes em `AiCustomWeights`, `AiGateWeights`, `AiMinScore` e janela de VL.
* **Trava de segurança:** Pode operar em modo **Apenas Sugestão** (botão "Aplicar") ou **Auto-Calibração Limitada** (variação máxima travada em ±15% por ciclo para evitar distorções bruscas).

#### F7. Explicador em Tempo Real no `IntelPanel` (*Explainable AI*)
* **Gatilho:** Sob demanda (botão *"Explicar decisão atual"* no `IntelPanel.tsx`) ou automático quando o Jev vetar uma entrada ou acionar pausa pós-loss.
* **Saída:** 2 a 3 frases objetivas explicando o estado atual do motor, por que uma entrada foi bloqueada ou por que determinado mercado foi priorizado.

#### F8. Configurador por Linguagem Natural (*Text-to-BotConfig*)
* **Gatilho:** Sob demanda na aba de configuração (campo de prompt).
* **Funcionamento:** O usuário descreve o perfil operacional desejado em português (ex.: *"Perfil conservador, ativar Jev por oportunidade com confiança mínima de 80%, pausar após 2 perdas por mudança de regime e gerar relatório no fim da sessão"*). A LLM gera o JSON validado de configuração e exibe um comparativo (*diff*) antes de aplicar.

---

## 4. Especificação da Aba "Configuração da IA"

A nova aba ficará integrada à interface do `bearBotUltra2.tsx`, organizada em **6 blocos colapsáveis** para manter a tela limpa e objetiva.

### Bloco 1: Modo Geral e Motores

| Campo | Controle UI | Opções / Valores | Padrão |
| :--- | :--- | :--- | :--- |
| **Modo de Operação** | Segmented Control | `Modo Normal (Atual)` / `IA Shadow (Simulação)` / `IA Ativa` | `Modo Normal` |
| **Camadas Habilitadas** | Checkboxes | `[x] Jev (Tempo Real)` / `[x] LLM (Análise & Relatórios)` | Ambos marcados quando IA ativa |
| **Provedor LLM** | Select | `Gemini` / `OpenAI` / `Anthropic` / `DeepSeek` (via backend) | `Gemini` |
| **Versão Fixa do Jev** | Select / Read-only | Ex.: `jev-1.13.0` (evita drift de calibração) | `jev-1.13.0` |

> **Regra de UX:** Quando **Modo Normal (Atual)** estiver selecionado, os blocos de execução ficam visualmente desabilitados (recolhidos) com um selo `"IA Desativada — Operando 100% no motor local"`.

### Bloco 2: Fonte de Acesso e Faturamento (Chave Própria vs Créditos do Sistema)

Permite que cada usuário escolha entre trazer sua própria chave de API (**BYOK — Bring Your Own Key**) ou operar com **Créditos do Sistema**, adquiridos via **Checkout InfinitePay (Pix e Cartão de Crédito em até 12x)**.

| Campo | Controle UI | Opções / Valores | Padrão |
| :--- | :--- | :--- | :--- |
| **Origem da API** | Segmented Control | `Créditos do Sistema` / `Minha Chave de API (BYOK)` | `Créditos do Sistema` |
| **Saldo de Créditos** *(modo Créditos)* | Card de Saldo + Botão | Exibe saldo atual (ex.: `1.250 créditos`), consumo na sessão e botão **"Comprar Créditos (Pix / Cartão)"** | Somente leitura |
| **Seletor de Pacotes** *(modal de compra)* | Cards de Pacotes | Pacotes pré-definidos (ex.: `500`, `1.500`, `5.000` créditos) que geram o link de checkout InfinitePay | — |
| **Tabela de Consumo** *(modo Créditos)* | Tooltip / Resumo | Ex.: `1 crédito = 1 chamada Jev` / `5–10 créditos = 1 análise LLM` | Informativo |
| **Ação ao Zerar Créditos** *(modo Créditos)* | Select | `Voltar automaticamente ao Modo Normal` / `Pausar bot e notificar` | `Voltar ao Modo Normal` |
| **Alerta de Saldo Baixo** *(modo Créditos)* | Number Input | Notificar quando o saldo ficar abaixo de `N` créditos | `50 créditos` |
| **Chave API Jev** *(modo BYOK)* | Password Input + Botões | Campo mascarado (`sk-...`), botões **"Salvar"**, **"Testar Conexão"** e **"Remover"** | Vazio |
| **Chave API LLM** *(modo BYOK)* | Password Input + Botões | Campo mascarado para o provedor selecionado (`Gemini`, `OpenAI`, `Anthropic` ou `DeepSeek`) + **"Testar Conexão"** | Vazio |
| **Status das Credenciais** | Badge | `Conectado (Chave Própria)` / `Créditos Ativos` / `Chave Inválida` / `Sem Saldo` | Dinâmico |

> **Regras de Segurança para Chave Própria (BYOK):**
> * As chaves de API do usuário **nunca ficam salvas em `localStorage`** nem trafegam de volta em texto puro para o frontend após salvas (a UI exibe apenas os últimos 4 caracteres, ex.: `••••9f2a`).
> * No backend, as chaves são armazenadas no banco (Prisma) criptografadas em repouso (AES-256-GCM) vinculadas ao `userId` autenticado.
> * Em modo BYOK, o sistema não desconta créditos do usuário; todas as chamadas ainda passam pelo proxy do backend para aplicar timeouts, padronização de payloads e proteção de rate limit.

### Bloco 3: Execução em Tempo Real (Jev — System 1)

| Campo | Controle UI | Opções / Valores | Padrão |
| :--- | :--- | :--- | :--- |
| **Pre-Trade Gate (Por Oportunidade)** | Toggle | Ligado / Desligado | `Ligado` |
| **Confiança Mínima para Comprar (`Noul`)** | Slider (`0.50` – `0.95`) | Passo de `0.05` | `0.75` |
| **Risco Máximo Aceito (`Score`)** | Select (`1` a `5`) | `1 (Muito Baixo)` até `5 (Sem filtro)` | `2 (Baixo)` |
| **Permitir Jev escolher Single vs Combo** | Toggle | Ligado / Desligado | `Desligado` |
| **Radar Periódico no MarketGrid** | Toggle + Select | `Desligado` / `10s` / `15s` / `20s` / `30s` | `15s` |
| **Ação do Radar no MarketGrid** | Select | `Apenas destacar visualmente` / `Bloquear mercados hostis` / `Trocar ativo líder automaticamente` | `Apenas destacar` |
| **Triagem Pós-Loss** | Toggle + Input | Ligado / Desligado + `"Acionar após N losses consecutivos"` (`1`–`5`) | `Ligado (1 loss)` |
| **Ação em Mudança de Regime** | Select | `Apenas alertar` / `Cooldown (30–120s)` / `Pausar sessão` | `Cooldown (60s)` |
| **Assistente de Dígito Dinâmico** | Toggle | Ligado / Desligado | `Desligado` |

### Bloco 4: Análise, Relatórios e Calibração (LLM — System 2)

| Campo | Controle UI | Opções / Valores | Padrão |
| :--- | :--- | :--- | :--- |
| **Relatório de Sessão** | Select | `Manual` / `Ao encerrar sessão` / `A cada N operações` / `Ambos` | `Ao encerrar sessão` |
| **Intervalo de Operações (se periódico)** | Number Input | `10` a `100` operações | `20` |
| **Calibrador de Pesos e Score** | Select | `Desligado` / `Sugerir na tela` / `Auto-ajustar (trava ±15%)` | `Sugerir na tela` |
| **Frequência da Calibração** | Select | `A cada 10 min` / `A cada 20 min` / `A cada 15 trades` | `A cada 15 trades` |
| **Explicação Automática no IntelPanel** | Select | `Apenas sob demanda` / `Em vetos do Jev e pós-loss` | `Apenas sob demanda` |
| **Configuração por Prompt (Text-to-Config)** | Textarea + Botão | Campo livre para gerar preset de configuração com pré-visualização | — |

### Bloco 5: Proteção, Latência e Controle de Custos

| Campo | Controle UI | Opções / Valores | Padrão |
| :--- | :--- | :--- | :--- |
| **Timeout Máximo do Jev** | Slider (`200ms` – `1000ms`) | Tempo máximo de espera no Pre-Trade Gate | `400 ms` |
| **Fallback em Timeout ou Erro de API** | Select | `Seguir motor local (BearBot2Engine)` / `Cancelar entrada (Conservador)` | `Seguir motor local` |
| **Circuit Breaker da API** | Number Input | `"Voltar ao Modo Normal após N falhas consecutivas da API"` (`2`–`10`) | `3 falhas` |
| **Limite de Chamadas por Sessão** | Number Input | Jev max calls / LLM max calls | `500 Jev / 20 LLM` |
| **Indicador de Consumo da Sessão** | Badge informativo | Mostra chamadas feitas na sessão e créditos gastos (ou custo estimado em BYOK) em tempo real | Somente leitura |

### Bloco 6: Telemetria e Auditoria

| Campo | Controle UI | Opções / Valores | Padrão |
| :--- | :--- | :--- | :--- |
| **Persistir Decisões da IA no Histórico** | Toggle | Salva `jevProbability`, `jevRiskScore`, `jevDecision`, `aiMode` e `accessSource` junto à operação (`botOperationPersistence.ts`) | `Ligado` |
| **Registrar Entradas Vetadas (Shadow/Ativo)** | Toggle | Salva no log o resultado simulado do tick seguinte para medir quantos losses a IA evitou | `Ligado` |

---

## 5. Contrato de Dados (TypeScript)

Estrutura sugerida para adicionar em `src/app/services/bearbot2.types.ts` e persistir junto às configurações do usuário (sem incluir chaves secretas no estado do cliente):

```typescript
export type AiExecutionMode = 'normal' | 'shadow' | 'active';
export type AiAccessSource = 'system_credits' | 'own_api_key';
export type AiLlmProvider = 'gemini' | 'openai' | 'anthropic' | 'deepseek';
export type ZeroCreditsPolicy = 'fallback_normal' | 'pause_session';
export type CreditPaymentMethod = 'pix' | 'credit_card';
export type JevScanIntervalSec = 0 | 10 | 15 | 20 | 30;
export type JevFallbackPolicy = 'fallback_local' | 'skip_entry';
export type MarketRadarAction = 'highlight_only' | 'block_hostile' | 'auto_switch_leader';
export type PostLossAiAction = 'alert_only' | 'cooldown' | 'pause_session';
export type LlmReportTrigger = 'manual' | 'on_session_end' | 'every_n_trades' | 'both';
export type LlmCalibrationMode = 'off' | 'suggest' | 'auto_bounded';

export interface BearBot2AiBillingConfig {
  accessSource: AiAccessSource;
  onZeroCredits: ZeroCreditsPolicy;
  lowCreditsAlertThreshold: number; // ex: 50 créditos
  // Metadados somente leitura vindos do backend (nunca a chave em texto puro)
  credentialsStatus?: {
    hasJevKey: boolean;
    jevKeyLast4?: string;
    hasLlmKey: boolean;
    llmKeyLast4?: string;
  };
}

export interface BearBot2AiConfig {
  mode: AiExecutionMode;
  billing: BearBot2AiBillingConfig;
  providers: {
    jevEnabled: boolean;
    jevModelVersion: string; // ex: 'jev-1.13.0'
    llmEnabled: boolean;
    llmProvider: AiLlmProvider;
  };
  jev: {
    preTradeGateEnabled: boolean;
    minApprovalProbability: number; // 0.50 - 0.95
    maxRiskScore: 1 | 2 | 3 | 4 | 5;
    allowComboRouting: boolean;
    marketRadarIntervalSec: JevScanIntervalSec;
    marketRadarAction: MarketRadarAction;
    postLossTriageEnabled: boolean;
    postLossTriggerCount: number;
    postLossRegimeAction: PostLossAiAction;
    postLossCooldownSec: number;
    dynamicDigitAssistEnabled: boolean;
  };
  llm: {
    reportTrigger: LlmReportTrigger;
    reportEveryNTrades: number;
    calibrationMode: LlmCalibrationMode;
    calibrationMaxDeltaPct: number; // ex: 15
    calibrationIntervalTrades: number;
    explainOnVetoOrLoss: boolean;
  };
  safety: {
    jevTimeoutMs: number; // ex: 400
    fallbackPolicy: JevFallbackPolicy;
    maxConsecutiveApiErrors: number; // circuit breaker -> volta para 'normal'
    maxJevCallsPerSession: number;
    maxLlmCallsPerSession: number;
  };
  telemetry: {
    persistAiMetadata: boolean;
    trackVetoedOutcomes: boolean;
  };
}
```

---

## 6. Arquitetura de Backend (Rotas Next.js)

Todas as chamadas às APIs externas passam pelo backend do Next.js (`src/app/api/ai/...`). Antes de disparar a requisição para o Jev ou para a LLM, um helper central (`resolveAiCredentials`) verifica a origem escolhida pelo usuário:

* **Se `accessSource === 'own_api_key'`:** Busca e descriptografa a chave do usuário no banco; não debita créditos.
* **Se `accessSource === 'system_credits'`:** Valida saldo suficiente, executa a chamada usando a chave mestre do sistema (`process.env`) e registra o débito atômico no extrato de créditos (`CreditLedger`) apenas em chamadas bem-sucedidas.

### 6.1 Endpoints de Inferência (Jev e LLM)

| Endpoint | Motor | Responsabilidade | Timeout Sugerido |
| :--- | :--- | :--- | :--- |
| `POST /api/ai/jev/pre-trade` | Jev | Avalia oportunidade antes da compra (`Noul` + `Score` + `Choice`) | `400 ms` |
| `POST /api/ai/jev/market-scan` | Jev | Classifica os ativos do `MarketGrid` a cada 10–30s | `800 ms` |
| `POST /api/ai/jev/post-loss` | Jev | Triagem rápida após loss (`normal_variance` vs `regime_shift`) | `500 ms` |
| `POST /api/ai/llm/session-report` | LLM | Gera relatório estruturado da sessão com métricas e recomendações | `15 s` |
| `POST /api/ai/llm/calibrate` | LLM | Sugere novos pesos (`AiCustomWeights`) e `AiMinScore` em JSON estrito | `10 s` |
| `POST /api/ai/llm/explain` | LLM | Explicação curta para o `IntelPanel` | `8 s` |
| `POST /api/ai/llm/text-to-config` | LLM | Converte prompt do usuário em `BearBot2AiConfig` + `BotConfig` validado | `10 s` |

### 6.2 Endpoints de Credenciais (BYOK) e Créditos

| Endpoint | Responsabilidade |
| :--- | :--- |
| `GET /api/ai/credentials` | Retorna apenas status (`hasJevKey`, `hasLlmKey`, últimos 4 dígitos) — nunca a chave bruta |
| `POST /api/ai/credentials` | Criptografa (AES-256-GCM) e salva a chave de API do usuário no banco |
| `DELETE /api/ai/credentials` | Remove a chave cadastrada de um provedor específico |
| `POST /api/ai/credentials/test` | Valida a chave informada com uma chamada mínima de health-check no provedor |
| `GET /api/ai/credits/balance` | Retorna saldo atual de créditos, consumo da sessão e histórico recente de débitos/recargas |
| `POST /api/ai/credits/checkout` | Cria pedido pendente (`CreditOrder`) e gera link de pagamento na API Checkout da InfinitePay (Pix e Cartão) |
| `POST /api/ai/credits/webhook` | Recebe eventos da InfinitePay (`paid`, `refunded`, `canceled`, `payment_failed`) e credita/estorna saldo de forma idempotente |
| `POST /api/ai/credits/payment-check` | Consulta ativa do status na InfinitePay ao retornar pela `redirect_url` (garante liberação imediata mesmo se o webhook atrasar) |

### 6.3 Integração de Venda de Créditos — API Checkout InfinitePay (Pix e Cartão de Crédito)

A compra de pacotes de créditos será processada exclusivamente pela **API de Checkout da InfinitePay** (`https://www.infinitepay.io/checkout-documentacao`), oferecendo pagamento via **Pix** e **Cartão de Crédito** (com opção de parcelamento em até 12x) diretamente no checkout hospedado, sem necessidade de manipular dados sensíveis de cartão no servidor.

#### Fluxo Completo de Compra e Liberação de Créditos

1. **Seleção do Pacote e Criação do Pedido (`POST /api/ai/credits/checkout`):**
   * O usuário escolhe um pacote de créditos na Aba de Configuração da IA.
   * O backend cria um registro `CreditOrder` no Prisma com status `PENDING`, gerando um `order_nsu` único (ex.: UUID) vinculado ao `userId` e à quantidade de créditos do pacote.
   * O backend envia uma requisição server-side para a InfinitePay:
     * **Endpoint:** `POST https://api.checkout.infinitepay.io/links`
     * **Header obrigatório (somente no servidor):** `X-Api-Key: ${process.env.INFINITEPAY_API_KEY}` *(com a API Key no header, o campo `handle` não é obrigatório no payload)*.
     * **Payload enviado:**
       ```json
       {
         "order_nsu": "ord_550e8400-e29b-41d4-a716-446655440000",
         "items": [
           {
             "quantity": 1,
             "price": 2990,
             "description": "Pacote 1.500 Créditos IA - Bear Bot Ultra 2"
           }
         ],
         "redirect_url": "https://seu-dominio.com/bear-bot-ultra-2?checkout=return",
         "webhook": {
           "url": "https://seu-dominio.com/api/ai/credits/webhook",
           "events": ["paid", "refunded", "canceled", "payment_failed"]
         }
       }
       ```
       > **Atenção:** O campo `price` na InfinitePay é sempre enviado em **centavos** (ex.: `R$ 29,90` = `2990`).
   * O backend retorna o link gerado para o frontend redirecionar o usuário ao checkout InfinitePay (onde ele escolhe **Pix** ou **Cartão de Crédito**).

2. **Confirmação Automática via Webhook (`POST /api/ai/credits/webhook`):**
   * Ao aprovar o pagamento (`paid`), a InfinitePay envia um `POST` contendo `order_nsu`, `invoice_slug`, `transaction_nsu`, `amount`, `paid_amount`, `installments`, `capture_method` (`"pix"` ou `"credit_card"`) e `receipt_url`.
   * **Regras críticas do Webhook:**
     * Responder rapidamente (**em menos de 1 segundo**) com `200 OK` após processar (qualquer status fora de `2xx` gera retentativa pela InfinitePay; usar `400 Bad Request` para payloads inválidos).
     * **Idempotência obrigatória:** Antes de creditar, verificar em transação atômica no Prisma se o `CreditOrder` correspondente ao `order_nsu` ainda não está como `PAID` (evita crédito duplicado caso o webhook e o `payment_check` cheguem juntos).
     * Persistir `invoice_slug`, `transaction_nsu`, `capture_method`, `installments`, `receipt_url` e lançar a entrada de crédito no `CreditLedger`.
   * **Tratamento de Estorno / Cancelamento:**
     * Evento `refunded`: Marca o pedido como `REFUNDED`, registra estorno no `CreditLedger` (abatendo os créditos não utilizados) e sinaliza a conta para auditoria.
     * Eventos `canceled` / `payment_failed`: Atualiza status do `CreditOrder` sem creditar saldo.

3. **Verificação Imediata no Retorno (`POST /api/ai/credits/payment-check`):**
   * Quando o usuário conclui o pagamento e retorna para a `redirect_url`, a InfinitePay anexa na query string: `order_nsu`, `slug`, `transaction_nsu`, `capture_method` (`"pix"` ou `"credit_card"`) e `receipt_url`.
   * O frontend chama `POST /api/ai/credits/payment-check`, que consulta diretamente a InfinitePay:
     * **Endpoint:** `POST https://api.checkout.infinitepay.io/payment_check`
     * **Payload:** `{ "handle": process.env.INFINITEPAY_HANDLE, "order_nsu", "transaction_nsu", "slug" }`
   * Se `success === true` e `paid === true`, o backend executa exatamente a **mesma rotina idempotente de crédito** do webhook, atualizando o saldo do usuário na hora sem precisar aguardar a fila de webhook.

#### Variáveis de Ambiente Necessárias (Backend)
* `INFINITEPAY_API_KEY`: Chave criada no Dashboard InfinitePay (`inchk_...`), usada exclusivamente no servidor.
* `INFINITEPAY_HANDLE`: InfiniteTag da conta (sem o símbolo `$`), usada nas consultas de `payment_check`.

---

## 7. Métricas de Validação (Como Saber se a IA Está Gerando Valor)

Para evitar usar IA "no escuro", o módulo `history/stats.ts` e o `IntelPanel.tsx` devem exibir 4 indicadores comparativos:

1. **Taxa de Acerto por Faixa de Confiança do Jev:** Ex.: Win Rate quando `approve_entry` está entre `0.60–0.74` vs `0.75–0.89` vs `>= 0.90`.
2. **Losses Evitados (Veto Accuracy):** Percentual de entradas vetadas pelo Jev que realmente teriam resultado em perda (calculado via `trackVetoedOutcomes`).
3. **Impacto de Latência:** Latência média e percentual de timeouts do Jev por sessão.
4. **Comparativo Normal vs IA:** ROI e Drawdown máximo comparando sessões em `Modo Normal`, `IA Shadow` e `IA Ativa`.

---

## 8. Roadmap Sugerido de Implementação

* **Fase 1 (Fundação + Credenciais/Créditos + Jev Gate):**
  * Criar `BearBot2AiConfig` em `bearbot2.types.ts` e o componente da **Aba de Configuração da IA** com suporte a `Modo Normal`, `Shadow` e `Ativo`.
  * Criar tabelas Prisma para chaves criptografadas (`UserAiCredential`), saldo/extrato (`UserCreditBalance` / `CreditLedger`) e pedidos de compra (`CreditOrder`), além do resolver central no backend.
  * Implementar `/api/ai/jev/pre-trade` com timeout e fallback determinístico.
  * Persistir probabilidades do Jev no histórico (`botOperationPersistence.ts`).

* **Fase 2 (Monitoramento Contínuo + Proteção Pós-Loss):**
  * Implementar `/api/ai/jev/market-scan` (10–30s) integrado aos badges do `MarketGrid.tsx`.
  * Implementar `/api/ai/jev/post-loss` integrado ao `bearBot2EnginePostLoss`.

* **Fase 3 (Camada LLM — Relatórios e Explicabilidade):**
  * Implementar `/api/ai/llm/session-report` com gatilho automático ao encerrar sessão.
  * Adicionar botão *"Explicar cenário"* no `IntelPanel.tsx`.

* **Fase 4 (Otimização Avançada e Monetização com InfinitePay):**
  * Integrar venda de créditos via **InfinitePay Checkout API** (`/api/ai/credits/checkout`, `/api/ai/credits/webhook` e `/api/ai/credits/payment-check`) com suporte a **Pix e Cartão de Crédito**, confirmação idempotente e tratamento de estorno (`refunded`).
  * Implementar Calibrador de Pesos com trava ±15% e o *Text-to-BotConfig* com pré-visualização de alterações.