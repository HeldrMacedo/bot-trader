// Fábrica injetável do JevClient (testes injetam FakeJevClient; dev pode usar AI_FAKE_JEV=1).
import type { JevClient } from './JevClient';
import { TypeSafeJevClient } from './TypeSafeJevClient';
import { FakeJevClient } from './FakeJevClient';

let override: JevClient | null = null;

export function setJevClientForTests(client: JevClient | null): void {
  override = client;
}

export function getJevClient(): JevClient {
  if (override) return override;
  if (process.env.AI_FAKE_JEV === '1' && process.env.NODE_ENV !== 'production') return new FakeJevClient();
  return new TypeSafeJevClient();
}

export const DEFAULT_JEV_MODEL = 'jev-1.14.0';

/** JEV_MODEL só vale se for versão fixada (jev-X.Y.Z); aliases (latest/preview) caem no padrão. */
export function resolveJevModel(): string {
  const v = process.env.JEV_MODEL;
  return v && /^jev-\d+\.\d+\.\d+$/.test(v) ? v : DEFAULT_JEV_MODEL;
}
