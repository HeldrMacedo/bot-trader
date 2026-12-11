import { describe, it, expect } from 'vitest';
import { formsNow, isDigitPattern, patternFamily } from '../app/services/patternLab/patternKind';

describe('patternKind', () => {
  it('3 dígitos é padrão de dígitos; o resto é W/L', () => {
    expect(isDigitPattern('587')).toBe(true);
    expect(isDigitPattern('090')).toBe(true);
    expect(isDigitPattern('58')).toBe(false);
    expect(isDigitPattern('5870')).toBe(false);
    expect(isDigitPattern('WWL')).toBe(false);
    expect(patternFamily('587')).toBe('digits');
    expect(patternFamily('WWLL')).toBe('wl');
  });

  it('formação W/L compara o fim dos resultados', () => {
    expect(formsNow('WWL', [false, true, true, false], [])).toBe(true);
    expect(formsNow('WWL', [true, true, true], [])).toBe(false);
    expect(formsNow('WWWL', [true, false], [])).toBe(false); // resultados insuficientes
  });

  it('formação de dígitos compara os 3 últimos dígitos', () => {
    expect(formsNow('587', [], [1, 5, 8, 7])).toBe(true);
    expect(formsNow('587', [], [5, 8, 7, 1])).toBe(false);
    expect(formsNow('090', [], [0, 9, 0])).toBe(true);
    expect(formsNow('587', [], [8, 7])).toBe(false); // dígitos insuficientes
  });
});
