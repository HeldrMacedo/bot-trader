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
  it('per-user cap: evicts only that user oldest', () => {
    const s = createPendingDecisionStore({ maxPerUser: 2 });
    s.put('a', rec()); s.put('b', rec()); s.put('c', rec());
    expect(s.size()).toBe(2);
    expect(s.get('a', 7)).toBeNull();
    expect(s.get('b', 7)).not.toBeNull();
    expect(s.get('c', 7)).not.toBeNull();
  });
  it('default per-user cap is 200', () => {
    const s = createPendingDecisionStore();
    for (let i = 0; i < 201; i++) s.put(`a${i}`, rec());
    expect(s.size()).toBe(200);
    expect(s.get('a0', 7)).toBeNull();
    expect(s.get('a200', 7)).not.toBeNull();
  });
  it('user A flooding never evicts user B record', () => {
    const s = createPendingDecisionStore({ maxPerUser: 5, maxSize: 10 });
    s.put('b1', rec(8));
    for (let i = 0; i < 1000; i++) s.put(`a${i}`, rec(7));
    expect(s.get('b1', 8)).not.toBeNull();
    expect(s.get('a999', 7)).not.toBeNull();
  });
  it('global cap: evicts expired entries first, then oldest', () => {
    let t = 0;
    const s = createPendingDecisionStore({ ttlMs: 100, maxPerUser: 10, maxSize: 2, now: () => t });
    s.put('old', rec(1));
    t = 50; s.put('b', rec(2));
    t = 120; // 'old' expirou, 'b' não
    s.put('c', rec(3));
    expect(s.get('b', 2)).not.toBeNull();
    expect(s.get('c', 3)).not.toBeNull();
    s.put('d', rec(4)); // nenhum expirado: global hard cap descarta o mais antigo
    expect(s.size()).toBe(2);
    expect(s.get('d', 4)).not.toBeNull();
  });
  it('delete keeps per-user count consistent', () => {
    const s = createPendingDecisionStore({ maxPerUser: 2 });
    s.put('a', rec()); s.put('b', rec()); s.delete('a'); s.put('c', rec());
    expect(s.get('b', 7)).not.toBeNull();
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
