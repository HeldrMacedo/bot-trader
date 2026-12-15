import type { LockManagerLike } from '../../app/services/realLease';

/** Web Locks de mentira, compartilhado entre "abas": exclusive × shared com ifAvailable. */
export function fakeLocks() {
  let held: { mode: string }[] = [];
  const mgr: LockManagerLike = {
    async request(_name, opts, cb) {
      await Promise.resolve();
      const busy = held.some(h => h.mode === 'exclusive' || opts.mode === 'exclusive');
      if (busy) { await cb(null); return; }
      const me = { mode: opts.mode };
      held.push(me);
      try { await cb({}); } finally { held = held.filter(h => h !== me); }
    },
  };
  return { mgr, count: () => held.length };
}
