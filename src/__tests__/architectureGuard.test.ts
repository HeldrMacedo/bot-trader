// @vitest-environment node
// Validação mecânica da estrutura do código (ver docs/ARCHITECTURE.md).
// Cada falha diz o que fazer para corrigir.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/** Arquivos de código em src/, sem os testes. */
function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name === '__tests__' || e.name === 'node_modules') continue;
        walk(rel);
      } else if (/\.(ts|tsx|js|jsx)$/.test(e.name)) out.push(rel);
    }
  };
  walk('src');
  return out;
}

describe('estrutura do código', () => {
  it('nenhum arquivo cita rota de módulo extinto, nem em comentário', () => {
    const dead = /\/(bot-analitico|bot-strategy|trade-mind-pro|advanced-bot)\b/;
    const offenders = sourceFiles().filter((f) => dead.test(read(f)));
    // Módulos removidos não voltam sem plano (CLAUDE.md). Apague a referência.
    expect(offenders).toEqual([]);
  });
});
