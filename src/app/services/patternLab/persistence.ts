import { clampLabConfig } from './contracts';
import { DEFAULT_LAB_CONFIG, type LabConfig } from './types';

export const LAB_CONFIG_KEY = 'bb2_lab_config';
/** Revisão do formato salvo; 1 = padrão de `approveMaxBusts` passou de 0 para 2 (D42 revisto). */
const CONFIG_REV = 1;
const CONFIG_REV_FIELD = '_rev';

type ReadStorage = Pick<Storage, 'getItem'> | null;
type WriteStorage = Pick<Storage, 'getItem' | 'setItem'> | null;

function defaultStorage(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

/** Lê a config do laboratório. Nunca lança: qualquer problema cai nos padrões (laboratório desligado). */
export function loadLabConfig(storage: ReadStorage = defaultStorage()): LabConfig {
  try {
    const raw = storage?.getItem(LAB_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_LAB_CONFIG };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...DEFAULT_LAB_CONFIG };
    // D42 revisto: config de antes da revisão guardou o 0 antigo sem o usuário poder escolher (não havia tela)
    if ((parsed[CONFIG_REV_FIELD] ?? 0) < CONFIG_REV && parsed.approveMaxBusts === 0) delete parsed.approveMaxBusts;
    return clampLabConfig(parsed);
  } catch {
    return { ...DEFAULT_LAB_CONFIG };
  }
}

/** Grava a config. Falha (storage cheio/negado) só devolve false. */
export function saveLabConfig(cfg: LabConfig, storage: WriteStorage = defaultStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(LAB_CONFIG_KEY, JSON.stringify({ ...cfg, [CONFIG_REV_FIELD]: CONFIG_REV }));
    return true;
  } catch (e) {
    console.warn('Laboratório: não foi possível salvar a configuração', e);
    return false;
  }
}

// ── Exportar / importar padrões (item 17) ──

export const LAB_EXPORT_VERSION = 1;

export interface ImportItem { sym: string; key: string; pattern: string; origin: 'gerado' | 'manual'; pinned: boolean }

/** JSON `{version: 1, patterns: [...]}`. Só o necessário para recriar o candidato: o resto é descartado. */
export function serializePatterns(patterns: { sym: string; key: string; pattern: string; origin: 'gerado' | 'manual'; status: string; pinned: boolean }[]): string {
  return JSON.stringify({
    version: LAB_EXPORT_VERSION,
    patterns: patterns.map(p => ({ sym: p.sym, key: p.key, pattern: p.pattern, origin: p.origin, status: p.status, pinned: p.pinned })),
  }, null, 2);
}

/**
 * Lê um JSON exportado. Nunca lança: JSON ruim, versão desconhecida ou lista inválida devolvem vazio;
 * linhas malformadas ou rejeitadas por `isValid` só entram em `skipped`.
 */
export function parseImport(json: string, isValid: (sym: string, key: string, pattern: string) => boolean): { items: ImportItem[]; skipped: number } {
  const empty = { items: [] as ImportItem[], skipped: 0 };
  let data: unknown;
  try { data = JSON.parse(json); } catch { return empty; }
  const d = data as { version?: unknown; patterns?: unknown } | null;
  if (!d || typeof d !== 'object' || d.version !== LAB_EXPORT_VERSION || !Array.isArray(d.patterns)) return empty;
  const items: ImportItem[] = [];
  let skipped = 0;
  for (const raw of d.patterns) {
    const r = raw as Record<string, unknown> | null;
    if (!r || typeof r !== 'object' || typeof r.sym !== 'string' || typeof r.key !== 'string' || typeof r.pattern !== 'string') { skipped++; continue; }
    const pattern = r.pattern.replace(/\s+/g, '').toUpperCase();
    if (!isValid(r.sym, r.key, pattern)) { skipped++; continue; }
    items.push({ sym: r.sym, key: r.key, pattern, origin: r.origin === 'manual' ? 'manual' : 'gerado', pinned: r.pinned === true });
  }
  return { items, skipped };
}
