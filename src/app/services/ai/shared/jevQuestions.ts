// Perguntas versionadas do Jev (ARQUITETURA_IA.md seção 6). Mudar qualquer texto = nova versão
// (altera a calibração). Jev lê literalmente: critérios explícitos e casos de fronteira.

export const QUESTIONS_VERSION = 'v1';

export interface JevNoulQuestion { type: 'noul'; instructions: string }
export interface JevScoreQuestion { type: 'score'; instructions: string; criteria: string[] }
export interface JevChoiceQuestion { type: 'choice'; instructions: string; criteria: Record<string, string> }
export type JevQuestion = JevNoulQuestion | JevScoreQuestion | JevChoiceQuestion;

export interface JevQuestionsV1 {
  approve_entry: JevNoulQuestion;
  market_risk: JevScoreQuestion;
  recommended_mode: JevChoiceQuestion;
  any_mode_fits: JevNoulQuestion;
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    Object.values(obj as object).forEach(deepFreeze);
  }
  return obj;
}

export const JEV_QUESTIONS_V1: Readonly<JevQuestionsV1> = deepFreeze({
  approve_entry: {
    type: 'noul',
    instructions:
      'Entrar agora? Sim se oportunidade alta ou média, sem drawdown severo e com menos de três perdas consecutivas. Não se oportunidade baixa.',
  },
  market_risk: {
    type: 'score',
    instructions: 'Risco de entrar agora? Nível 0 é o menor.',
    criteria: [
      'mínimo: oportunidade alta, sem perdas consecutivas',
      'baixo: oportunidade alta ou média, até uma perda',
      'médio: oportunidade média, ou duas perdas consecutivas, ou drawdown moderado',
      'alto: oportunidade baixa, ou três ou mais perdas consecutivas',
      'extremo: drawdown severo',
    ],
  },
  recommended_mode: {
    type: 'choice',
    instructions: 'Qual modo de entrada?',
    criteria: {
      single: 'um contrato; risco baixo ou médio',
      combo: 'dois contratos; só com oportunidade alta, sem perdas consecutivas',
      skip: 'não entrar; oportunidade baixa ou drawdown severo',
    },
  },
  any_mode_fits: {
    type: 'noul',
    instructions: 'Algum modo (single, combo ou skip) serve? Não se os sinais forem contraditórios.',
  },
});
