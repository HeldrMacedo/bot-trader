import { describe, it, expect } from 'vitest';
import { createPendingDecisionStore, type PendingDecision } from '@/server/ai/pendingDecisions';

const rec = (userId = 7): PendingDecision => ({
  kind: 'pre_trade', userId, sessionId: 's1', mode: 'shadow', isPaper: false, questionsVersion: 'v1',
  model: 'jev-1.14.0', state: {}, answers: {}, action: 'fallback', latencyMs: 1,
});

describe('pendingDecisions', () => {
  it('returns record only to its owner', () => {
    const s = createPendingDecisionStore();
    s.put('a', rec());
    expect(s.get('a', 7)).toMatchObject({ sessionId: 's1' });
    expect(s.get('a', 8)).toBeNull();
    expect(s.get('zz', 7)).toBeNull();
  });
  it('expires after TTL', () => {
    let t = 0;
    const s = createPendingDecisionStore({ ttlMs: 1000, now: () => t });
    s.put('a', rec());
    t = 999;
    expect(s.get('a', 7)).not.toBeNull();
    t = 1000;
    expect(s.get('a', 7)).toBeNull();
  });
  it('is bounded: evicts oldest', () => {
    const s = createPendingDecisionStore({ maxSize: 2 });
    s.put('a', rec()); s.put('b', rec()); s.put('c', rec());
    expect(s.size()).toBe(2);
    expect(s.get('a', 7)).toBeNull();
    expect(s.get('c', 7)).not.toBeNull();
  });
  it('sweeps expired on put', () => {
    let t = 0;
    const s = createPendingDecisionStore({ ttlMs: 10, now: () => t });
    s.put('a', rec()); t = 20; s.put('b', rec());
    expect(s.size()).toBe(1);
  });
  it('delete removes', () => {
    const s = createPendingDecisionStore();
    s.put('a', rec()); s.delete('a');
    expect(s.get('a', 7)).toBeNull();
  });
});
