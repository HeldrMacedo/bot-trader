import { RealLease, type LockManagerLike } from '../services/realLease';

/** null = navegador sem Web Locks ou página fora de HTTPS/localhost. */
const browserLocks = (): LockManagerLike | null =>
  (typeof navigator !== 'undefined' && navigator.locks ? (navigator.locks as unknown as LockManagerLike) : null);

let classic: RealLease | null = null;

/** Posse do bot clássico nesta aba: a mesma para o hook do bot e o da trava. */
export function classicLease(): RealLease {
  return (classic ??= new RealLease(browserLocks(), 'shared'));
}

/** Posse do laboratório: uma por montagem da página. */
export function labLease(): RealLease {
  return new RealLease(browserLocks(), 'exclusive');
}
