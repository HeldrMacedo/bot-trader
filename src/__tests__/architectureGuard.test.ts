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

/** Camada pura: engines, math, score, types e o laboratório (ARCHITECTURE.md, Camadas). */
const PURE = /^src\/app\/services\/([^/]+(Engine|Math|\.score|\.types)\.ts|(patternLab|digitLab)\/[^/]+\.ts)$/;
/** Adaptadores do laboratório: únicos da camada pura que falam com armazenamento do navegador. */
const STORAGE_ADAPTERS = ['src/app/services/patternLab/persistence.ts', 'src/app/services/patternLab/tickStore.ts', 'src/app/services/patternLab/realTradeStore.ts'];

const stripComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** Violações de camada de um arquivo puro, com a correção sugerida. */
function layerViolations(file: string, src: string): string[] {
  const code = stripComments(src);
  const out: string[] = [];
  const imports = [...code.matchAll(/(?:from|import|require\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  for (const mod of imports) {
    if (/^(react|react-dom|next)(\/|$)/.test(mod)) {
      out.push(`${file}: importa ${mod}; lógica pura não conhece React/Next, mova para o hook`);
    }
    if (/DerivService|\/hooks\/|\(withSidebar\)/.test(mod)) {
      out.push(`${file}: importa ${mod}; I/O entra por injeção (callbacks) a partir do hook`);
    }
  }
  if (/\b(window|document)\b/.test(code)) out.push(`${file}: toca window/document; receba o valor por injeção`);
  if (!STORAGE_ADAPTERS.includes(file) && /\b(localStorage|sessionStorage|indexedDB)\b/.test(code)) {
    out.push(`${file}: toca armazenamento do navegador; injete um storage ou use um adaptador`);
  }
  return out;
}

/** Engine de cada bot e o que ela não pode importar. */
const ENGINES: Record<string, RegExp> = {
  'src/app/services/BearBot2Engine.ts': /BearDifferEngine|PatternLabEngine/,
  'src/app/services/BearDifferEngine.ts': /BearBot2Engine|PatternLabEngine/,
  'src/app/services/patternLab/PatternLabEngine.ts': /BearBot2Engine|BearDifferEngine/,
};

describe('detector de violação de camada', () => {
  it('acusa import de React/Next, DerivService e hook', () => {
    expect(layerViolations('x.ts', "import { useState } from 'react';")).toHaveLength(1);
    expect(layerViolations('x.ts', "import Link from 'next/link';")).toHaveLength(1);
    expect(layerViolations('x.ts', "import { DerivService } from './DerivService';")).toHaveLength(1);
    expect(layerViolations('x.ts', "import { useBearBot2 } from '../hooks/useBearBot2';")).toHaveLength(1);
  });
  it('acusa window, document e armazenamento fora dos adaptadores', () => {
    expect(layerViolations('x.ts', 'const w = window.innerWidth;')).toHaveLength(1);
    expect(layerViolations('x.ts', 'localStorage.getItem("k");')).toHaveLength(1);
    expect(layerViolations(STORAGE_ADAPTERS[0], 'localStorage.getItem("k");')).toEqual([]);
  });
  it('ignora comentários e identificadores parecidos', () => {
    expect(layerViolations('x.ts', '// sem window aqui\n/* nem localStorage */\nconst windowSize = 3;')).toEqual([]);
    expect(layerViolations('x.ts', "const url = 'https://x.com/a'; // window")).toEqual([]);
  });
});

describe('estrutura do código', () => {
  it('camada pura não importa React/Next/Deriv/hooks nem toca o navegador', () => {
    const pure = sourceFiles().filter((f) => PURE.test(f));
    expect(pure.length).toBeGreaterThan(20);
    // o modo por dígitos (plano 2026-12-10) também é camada pura
    expect(pure).toContain('src/app/services/digitLab/scan.ts');
    expect(pure.flatMap((f) => layerViolations(f, read(f)))).toEqual([]);
  });

  it('engine de um bot não importa engine de outro', () => {
    const offenders = Object.entries(ENGINES).filter(([f, other]) => other.test(stripComments(read(f))));
    // Código comum sobe para services/ com nome neutro.
    expect(offenders.map(([f]) => f)).toEqual([]);
  });

  it('laboratório não importa nada do bot clássico (plano 2026-12-10, módulo próprio)', () => {
    const lab = sourceFiles().filter((f) => /^src\/app\/services\/(patternLab|digitLab)\//.test(f));
    const offenders = lab.filter((f) => /(?:from|import)\s*['"][^'"]*(bearbot2\.|BearBot2Engine)[^'"]*['"]/.test(stripComments(read(f))));
    // Mercados e regra W/L ficam em services/derivMarkets.ts; o que for só do clássico não entra no laboratório.
    expect(offenders).toEqual([]);
  });

  it('tela do laboratório mora em laboratorio-wl/ e não importa nada do Ultra 2', () => {
    const LAB_UI = 'src/app/(withSidebar)/laboratorio-wl/components';
    const files = sourceFiles().filter((f) => f.startsWith(`${LAB_UI}/`));
    expect(files).toContain(`${LAB_UI}/PatternLabPanel.tsx`);
    expect(sourceFiles().filter((f) => f.includes('bear-bot-ultra-2/components/patternLab/'))).toEqual([]);
    const offenders = files.flatMap((f) => {
      const code = stripComments(read(f));
      return [...code.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)]
        .map((m) => m[1])
        .filter((mod) => (mod.startsWith('.') ? path.posix.join(path.posix.dirname(f), mod) : mod).includes('bear-bot-ultra-2'))
        .map((mod) => `${f} -> ${mod}`);
    });
    // Componente comum (ex.: HelpTip) sobe para (withSidebar)/components/.
    expect(offenders).toEqual([]);
  });

  it('ponte antiga laboratório ↔ clássico não volta (plano 2026-12-10, módulo próprio, Fase 4)', () => {
    const offenders = sourceFiles().filter((f) =>
      /\b(fireExternal|externalOrder|ExternalOrder|executeExternal|useLabExecution|getLiveState|getLiveConfig|resetGale|holdClassic)\b/.test(stripComments(read(f))));
    // O REAL do laboratório é o executor próprio (patternLab/realExecutor.ts + hooks/useLabRealExecution.ts).
    expect(offenders).toEqual([]);
  });

  it('npm run lint varre src/ inteiro', () => {
    const lint: string = JSON.parse(read('package.json')).scripts.lint;
    // Lint apontado para pasta que não existe passa em silêncio sem olhar nada.
    expect(lint).toMatch(/^eslint src(\s|$)/);
  });

  it('toda dependência de produção é importada em algum lugar', () => {
    // Usadas sem import: framework, compilador e tipos.
    const implicit = ['next', 'react-dom', 'typescript', '@types/react-dom'];
    const roots = fs.readdirSync(ROOT).filter((f) => /\.(m?js|ts)$/.test(f));
    const code = [...sourceFiles(), ...roots].map(read).join('\n');
    const deps = Object.keys(JSON.parse(read('package.json')).dependencies);
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const unused = deps.filter(
      (d) => !implicit.includes(d) && !new RegExp(`['"]${esc(d)}(/[^'"]*)?['"]`).test(code),
    );
    // Remova com npm uninstall (e a config que só existia por ela).
    expect(unused).toEqual([]);
  });

  it('nenhum arquivo cita rota de módulo extinto, nem em comentário', () => {
    const dead = /\/(bot-analitico|bot-strategy|trade-mind-pro|advanced-bot)\b/;
    const offenders = sourceFiles().filter((f) => dead.test(read(f)));
    // Módulos removidos não voltam sem plano (CLAUDE.md). Apague a referência.
    expect(offenders).toEqual([]);
  });
});
