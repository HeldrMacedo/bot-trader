// @vitest-environment jsdom
// Queda só do canal público de ticks: a reconexão reassina o que estava assinado.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('react-toastify', () => ({ toast: { error: vi.fn() } }));

import { DerivService } from '../app/services/DerivService';

class FakeWebSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  static all: FakeWebSocket[] = [];
  readyState = FakeWebSocket.CONNECTING;
  sent: any[] = [];
  private on: Record<string, ((e: any) => void)[]> = {};
  constructor(public url: string) { FakeWebSocket.all.push(this); }
  addEventListener(t: string, cb: (e: any) => void) { (this.on[t] ??= []).push(cb); }
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close() {}
  fire(t: string, e: any = {}) { this.on[t]?.forEach(cb => cb(e)); }
  open() { this.readyState = FakeWebSocket.OPEN; this.fire('open'); }
  drop() { this.readyState = FakeWebSocket.CLOSED; this.fire('close'); }
  ticks() { return this.sent.filter(m => m.ticks).map(m => m.ticks); }
  /** A Deriv aceita as assinaturas pedidas até aqui. */
  accept() { for (const m of this.sent.filter(x => x.ticks)) this.fire('message', { data: JSON.stringify({ msg_type: 'tick', req_id: m.req_id, subscription: { id: `s-${m.ticks}-${m.req_id}` } }) }); }
}
const markets = () => FakeWebSocket.all.filter(w => w.url.endsWith('/options/ws/public'));
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  (DerivService as any).instance = undefined;
  FakeWebSocket.all = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  const data = new Map<string, string>();
  const mem = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  vi.stubGlobal('localStorage', mem);
  vi.stubGlobal('sessionStorage', mem);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('DerivService — reconexão do canal público', () => {
  it('reassina os ticks em cada reconexão, mesmo se a queda vier antes da resposta', async () => {
    const d = DerivService.getInstance();
    const first = markets().at(-1)!;
    first.open();
    void d.subscribe({ ticks: 'R_100' });
    void d.subscribe({ ticks: 'R_75' });
    first.accept(); await settle();
    expect(first.ticks()).toEqual(['R_100', 'R_75']);

    first.drop();
    await vi.advanceTimersByTimeAsync(1000);
    const second = markets().at(-1)!;
    expect(second).not.toBe(first);
    second.open(); await settle();
    expect(second.ticks()).toEqual(['R_100', 'R_75']);

    second.drop(); // caiu antes de a Deriv confirmar
    await vi.advanceTimersByTimeAsync(2000);
    const third = markets().at(-1)!;
    third.open(); await settle();
    expect(third.ticks()).toEqual(['R_100', 'R_75']);
    third.accept(); await settle();
    void d.subscribe({ ticks: 'R_100' });
    expect(third.ticks()).toEqual(['R_100', 'R_75']); // já assinado: não repete
  });
});
