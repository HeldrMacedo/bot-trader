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
/** Assinatura que ninguém espera (como nos módulos): perdida na queda ou no prazo, ela rejeita. */
const sub = (d: DerivService, sym: string) => { d.subscribe({ ticks: sym }).catch(() => {}); };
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
    sub(d, 'R_100');
    sub(d, 'R_75');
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
    sub(d, 'R_100');
    expect(third.ticks()).toEqual(['R_100', 'R_75']); // já assinado: não repete
  });

  it('queda antes da primeira confirmação: a assinatura volta na reconexão', async () => {
    const d = DerivService.getInstance();
    const first = markets().at(-1)!;
    first.open();
    sub(d, 'R_100');
    await settle();
    first.drop();
    await vi.advanceTimersByTimeAsync(1000);
    const second = markets().at(-1)!;
    second.open(); await settle();
    expect(second.ticks()).toEqual(['R_100']);
  });

  it('módulo que reassina no market.open não duplica o pedido; com o canal fechado também não', async () => {
    const d = DerivService.getInstance();
    const first = markets().at(-1)!;
    first.open();
    d.observerInstance.on('market.open', () => { sub(d, 'R_100'); }); // como o Differ
    sub(d, 'R_100');
    first.accept(); await settle();
    first.drop();
    sub(d, 'R_75'); // na fila, com o canal fechado
    sub(d, 'R_75');
    await vi.advanceTimersByTimeAsync(1000);
    const second = markets().at(-1)!;
    second.open(); await settle();
    expect(second.ticks().sort()).toEqual(['R_100', 'R_75']);
  });

  it('assinatura sem resposta: depois do prazo pode ser pedida de novo e volta na reconexão', async () => {
    const d = DerivService.getInstance();
    const ws = markets().at(-1)!;
    ws.open();
    sub(d, 'R_100');
    sub(d, 'R_100');
    expect(ws.ticks()).toEqual(['R_100']);
    await vi.advanceTimersByTimeAsync(20_000);
    ws.drop();
    await vi.advanceTimersByTimeAsync(1000);
    const second = markets().at(-1)!;
    second.open(); await settle();
    expect(second.ticks()).toEqual(['R_100']);
    await vi.advanceTimersByTimeAsync(20_000);
    sub(d, 'R_100');
    expect(second.ticks()).toEqual(['R_100', 'R_100']);
  });

  it('o prazo de um pedido perdido na queda não solta o pedido refeito', async () => {
    const d = DerivService.getInstance();
    const first = markets().at(-1)!;
    first.open();
    sub(d, 'R_100');
    await vi.advanceTimersByTimeAsync(15_000);
    first.drop();
    await vi.advanceTimersByTimeAsync(1000);
    const second = markets().at(-1)!;
    second.open(); await settle();
    await vi.advanceTimersByTimeAsync(5000); // 21 s do primeiro pedido, 5 s do segundo
    sub(d, 'R_100');
    expect(second.ticks()).toEqual(['R_100']);
  });

  it('pedido já enviado é encerrado na queda ou no prazo', async () => {
    const d = DerivService.getInstance();
    const first = markets().at(-1)!;
    first.open();
    const out: string[] = [];
    const ask = (name: string, p: Promise<unknown>) => p.then(() => out.push(`${name} ok`), (e) => out.push(`${name} ${e.code}`));
    void ask('histórico', d.send({ ticks_history: 'R_100', end: 'latest', count: 10, style: 'ticks' }));
    void ask('assinatura', d.subscribe({ ticks: 'R_100' }));
    void ask('a mesma', d.subscribe({ ticks: 'R_100' }));
    first.drop(); await settle();
    expect(out).toEqual(['histórico Disconnected', 'assinatura Disconnected', 'a mesma Disconnected']);

    out.length = 0;
    void ask('na fila', d.send({ ticks_history: 'R_75', end: 'latest', count: 10, style: 'ticks' }));
    await vi.advanceTimersByTimeAsync(1000);
    const second = markets().at(-1)!;
    second.open(); await settle();
    expect(second.ticks()).toEqual(['R_100']); // a reassinatura não depende do pedido encerrado
    await vi.advanceTimersByTimeAsync(20_000);
    expect(out).toEqual(['na fila Timeout']);
  });

  // Dívida 53
  it('disconnect com a reconexão já agendada: o canal não reabre sozinho', async () => {
    const d = DerivService.getInstance();
    markets().at(-1)!.open();
    markets().at(-1)!.drop();
    const n = markets().length;
    d.disconnect();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(markets()).toHaveLength(n);
  });

  it('canal que cai durante a espera do forget: o disconnect continua valendo', async () => {
    const d = DerivService.getInstance();
    const ws = markets().at(-1)!;
    ws.open();
    sub(d, 'R_100');
    ws.accept(); await settle();
    const n = markets().length;
    d.disconnect();
    ws.drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(markets()).toHaveLength(n);
  });

  it('troca de conta antes de a Deriv confirmar a assinatura: ela volta no canal novo', async () => {
    localStorage.setItem('deriv_accounts', JSON.stringify([{ activeToken: 'x', tokens: [] }]));
    const d = DerivService.getInstance();
    const first = markets().at(-1)!;
    first.open();
    sub(d, 'R_100');
    d.disconnect();
    d.connect();
    await settle();
    const next = markets().at(-1)!;
    expect(next).not.toBe(first);
    next.open(); await settle();
    expect(next.ticks()).toEqual(['R_100']);
  });

  it('assinatura confirmada durante a espera do forget também volta', async () => {
    localStorage.setItem('deriv_accounts', JSON.stringify([{ activeToken: 'x', tokens: [] }]));
    const d = DerivService.getInstance();
    const first = markets().at(-1)!;
    first.open();
    const confirm = (sym: string) => { const m = first.sent.find(x => x.ticks === sym); first.fire('message', { data: JSON.stringify({ msg_type: 'tick', req_id: m.req_id, subscription: { id: `s-${sym}` } }) }); };
    sub(d, 'R_100'); confirm('R_100'); await settle();
    sub(d, 'R_50');
    d.disconnect();
    d.connect();
    confirm('R_50'); await settle();
    const forget = first.sent.find(m => m.forget);
    first.fire('message', { data: JSON.stringify({ msg_type: 'forget', forget: 1, req_id: forget.req_id }) });
    await settle();
    const next = markets().at(-1)!;
    next.open(); await settle();
    expect(next.ticks().sort()).toEqual(['R_100', 'R_50']);
  });

  it('reconexão do trading agendada não reabre nada depois do disconnect', async () => {
    localStorage.setItem('deriv_accounts', JSON.stringify([{ activeToken: 'x', tokens: [] }]));
    const d = DerivService.getInstance();
    const trading = FakeWebSocket.all.find(w => !w.url.endsWith('/options/ws/public'))!;
    trading.drop();
    d.disconnect();
    const n = FakeWebSocket.all.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.all).toHaveLength(n);
  });

  it.each(['aberto', 'caído'])('disconnect seguido de connect (troca de conta) com o canal %s: os ticks voltam', async (state) => {
    localStorage.setItem('deriv_accounts', JSON.stringify([{ activeToken: 'x', tokens: [] }]));
    const d = DerivService.getInstance();
    const first = markets().at(-1)!;
    first.open();
    sub(d, 'R_100');
    first.accept(); await settle();
    if (state === 'caído') first.drop();
    d.disconnect();
    d.connect();
    const forget = first.sent.find(m => m.forget);
    if (forget) first.fire('message', { data: JSON.stringify({ msg_type: 'forget', forget: 1, req_id: forget.req_id }) });
    await vi.advanceTimersByTimeAsync(0);
    const next = markets().at(-1)!;
    expect(next).not.toBe(first);
    next.open(); await settle();
    expect(next.ticks()).toEqual(['R_100']);
  });

  it('assinatura recusada pode ser pedida de novo', async () => {
    const d = DerivService.getInstance();
    const ws = markets().at(-1)!;
    ws.open();
    const p = d.subscribe({ ticks: 'R_100' });
    ws.fire('message', { data: JSON.stringify({ msg_type: 'tick', req_id: ws.sent.find(m => m.ticks).req_id, error: { code: 'RateLimit' } }) });
    await expect(p).rejects.toMatchObject({ code: 'RateLimit' });
    sub(d, 'R_100');
    expect(ws.ticks()).toEqual(['R_100', 'R_100']);
  });
});
