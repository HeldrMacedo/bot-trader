// Posse exclusiva do REAL entre abas e módulos (exec-plan 2026-12-15, execução REAL, R08).
// O `tradingLock` lê e grava o storage em dois passos e expira por tempo: duas abas podem se achar
// donas. A Web Locks API concede a trava de forma atômica e a solta quando a aba morre. O laboratório
// pede `exclusive`; o clássico pede `shared`, então duas abas do clássico convivem como antes.
// O `tradingLock` continua só para dizer QUEM está operando (texto da tela).

export const REAL_LEASE_NAME = 'bb_real_trading';

/** O pedaço de `navigator.locks` que usamos (injetado nos testes). */
export interface LockManagerLike {
  request(name: string, opts: { mode: 'exclusive' | 'shared'; ifAvailable: true }, cb: (lock: unknown) => Promise<void> | undefined): Promise<unknown>;
}

export class RealLease {
  private release_: (() => void) | null = null;
  private acquiring: Promise<boolean> | null = null;
  private wanted = false;

  constructor(private locks: LockManagerLike | null, private mode: 'exclusive' | 'shared') {}

  /** false = navegador sem Web Locks ou página fora de contexto seguro (HTTPS/localhost). */
  get supported(): boolean { return this.locks !== null; }

  held(): boolean { return this.release_ !== null; }

  /** true só quando a posse foi confirmada pelo navegador. Nunca espera na fila nem lança. */
  acquire(): Promise<boolean> {
    this.wanted = true;
    if (this.held()) return Promise.resolve(true);
    const locks = this.locks;
    if (!locks) return Promise.resolve(false);
    if (this.acquiring) return this.acquiring;
    const p = new Promise<boolean>((resolve) => {
      let mine: (() => void) | null = null;
      locks.request(REAL_LEASE_NAME, { mode: this.mode, ifAvailable: true }, (lock) => {
        if (!lock || !this.wanted) { resolve(false); return undefined; }
        return new Promise<void>((done) => { mine = this.release_ = done; resolve(true); });
      }).catch(() => { resolve(false); }).finally(() => {
        if (this.release_ === mine) this.release_ = null; // solta ou tomada (steal); não apaga uma posse mais nova
      });
    });
    this.acquiring = p;
    void p.finally(() => { if (this.acquiring === p) this.acquiring = null; });
    return p;
  }

  release(): void {
    this.wanted = false;
    const done = this.release_;
    this.release_ = null;
    done?.();
  }
}
