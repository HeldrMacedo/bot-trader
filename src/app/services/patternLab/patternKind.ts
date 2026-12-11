/**
 * Formato do padrão do laboratório (spec dígitos 5.1): W/L (`WWL`, 4–8) ou sequência de 3 dígitos
 * crus (`587`). Operador e validação sombra usam `formsNow` para os dois. Puro.
 */
export type PatternFamily = 'wl' | 'digits';

const DIGITS = /^\d{3}$/;

export function isDigitPattern(p: string): boolean {
  return DIGITS.test(p);
}

export function patternFamily(p: string): PatternFamily {
  return isDigitPattern(p) ? 'digits' : 'wl';
}

/** O padrão se formou no último tick: W/L contra os resultados recentes, dígitos contra os dígitos recentes. */
export function formsNow(pattern: string, wl: readonly boolean[], digits: readonly number[]): boolean {
  if (isDigitPattern(pattern)) {
    const o = digits.length - 3;
    if (o < 0) return false;
    for (let k = 0; k < 3; k++) if (digits[o + k] !== pattern.charCodeAt(k) - 48) return false;
    return true;
  }
  const L = pattern.length;
  const o = wl.length - L;
  if (o < 0) return false;
  for (let k = 0; k < L; k++) if (wl[o + k] !== (pattern.charCodeAt(k) === 87)) return false; // 87 = 'W'
  return true;
}
