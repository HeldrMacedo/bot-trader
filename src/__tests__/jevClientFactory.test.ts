import { describe, it, expect, afterEach, vi } from 'vitest';
import { FakeJevClient } from '@/server/ai/jev/FakeJevClient';
import { TypeSafeJevClient } from '@/server/ai/jev/TypeSafeJevClient';
import { getJevClient, setJevClientForTests, resolveJevModel } from '@/server/ai/jev/jevClientFactory';

afterEach(() => { setJevClientForTests(null); vi.unstubAllEnvs(); });

describe('jevClientFactory', () => {
  it('default is TypeSafeJevClient', () => {
    expect(getJevClient()).toBeInstanceOf(TypeSafeJevClient);
  });
  it('override wins', () => {
    const f = new FakeJevClient();
    setJevClientForTests(f);
    expect(getJevClient()).toBe(f);
  });
  it('AI_FAKE_JEV=1 gives fake outside production', () => {
    vi.stubEnv('AI_FAKE_JEV', '1');
    vi.stubEnv('NODE_ENV', 'development');
    expect(getJevClient()).toBeInstanceOf(FakeJevClient);
  });
  it('AI_FAKE_JEV ignored in production', () => {
    vi.stubEnv('AI_FAKE_JEV', '1');
    vi.stubEnv('NODE_ENV', 'production');
    expect(getJevClient()).toBeInstanceOf(TypeSafeJevClient);
  });
  it('resolveJevModel accepts only pinned versions', () => {
    expect(resolveJevModel()).toBe('jev-1.14.0');
    vi.stubEnv('JEV_MODEL', 'jev-1.15.2');
    expect(resolveJevModel()).toBe('jev-1.15.2');
    for (const bad of ['jev-latest', 'jev-preview', 'jev-1.14', ' jev-1.14.0', 'jev-1.14.0-x']) {
      vi.stubEnv('JEV_MODEL', bad);
      expect(resolveJevModel()).toBe('jev-1.14.0');
    }
  });
});
