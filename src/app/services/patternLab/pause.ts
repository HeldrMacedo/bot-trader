/**
 * Pausa por volatilidade (item 15, D49): depois de um estouro (ou N losses seguidos) a volatilidade
 * fica fora da seleção AUTOMÁTICA por alguns minutos, em todos os contratos. Puro: o relógio vem
 * por argumento.
 */

export interface PauseCfg {
  on: boolean;
  trigger: 'bust' | 'losses';
  losses: number;
  minutes: number;
}

export class VolatilityPause {
  private until = new Map<string, number>();
  private streak = new Map<string, number>();

  onResult(sym: string, r: { loss: boolean; bust: boolean }, nowMs: number, cfg: PauseCfg): void {
    if (!cfg.on) return;
    const streak = r.loss ? (this.streak.get(sym) ?? 0) + 1 : 0;
    this.streak.set(sym, streak);
    const hit = cfg.trigger === 'bust' ? r.bust : streak >= cfg.losses;
    if (!hit) return;
    this.until.set(sym, nowMs + cfg.minutes * 60_000);
    this.streak.set(sym, 0);
  }

  remainingMs(sym: string, nowMs: number): number {
    return Math.max(0, (this.until.get(sym) ?? 0) - nowMs);
  }

  isPaused(sym: string, nowMs: number): boolean {
    return this.remainingMs(sym, nowMs) > 0;
  }

  release(sym: string): void {
    this.until.delete(sym);
    this.streak.delete(sym);
  }

  list(nowMs: number): { sym: string; remainingMs: number }[] {
    const out: { sym: string; remainingMs: number }[] = [];
    for (const sym of this.until.keys()) {
      const remainingMs = this.remainingMs(sym, nowMs);
      if (remainingMs > 0) out.push({ sym, remainingMs });
    }
    return out;
  }

  reset(): void {
    this.until.clear();
    this.streak.clear();
  }
}
