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
  if (process.env.AI_FAKE_JEV === '1') return new FakeJevClient();
  return new TypeSafeJevClient();
}
