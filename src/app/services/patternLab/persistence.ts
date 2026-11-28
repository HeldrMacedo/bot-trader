import { clampLabConfig } from './contracts';
import { DEFAULT_LAB_CONFIG, type LabConfig } from './types';

export const LAB_CONFIG_KEY = 'bb2_lab_config';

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
    return clampLabConfig(parsed);
  } catch {
    return { ...DEFAULT_LAB_CONFIG };
  }
}

/** Grava a config. Falha (storage cheio/negado) só devolve false. */
export function saveLabConfig(cfg: LabConfig, storage: WriteStorage = defaultStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(LAB_CONFIG_KEY, JSON.stringify(cfg));
    return true;
  } catch (e) {
    console.warn('Laboratório: não foi possível salvar a configuração', e);
    return false;
  }
}
