// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const toastError = vi.fn();
vi.mock('react-toastify', () => ({ toast: { error: (...args: any[]) => toastError(...args) } }));

import { DerivService } from '../app/services/DerivService';

const OAUTH_TOKEN = 'oauth:ory_at_expired:DOT123';
const LEGACY_WS = 'wss://ws.derivws.com/websockets/v3';
const OTP_URL = 'wss://api.derivws.com/trading/v1/options/ws/demo?otp=abc';

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static urls: string[] = [];
  readyState = FakeWebSocket.CONNECTING;
  constructor(public url: string) {
    FakeWebSocket.urls.push(url);
  }
  addEventListener() {}
  send() {}
  close() {}
}

// O Node recente expõe um `localStorage` global sem backing file que sobrepõe
// o do jsdom; um Storage em memória mantém o teste independente disso.
class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string) {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, String(value));
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  clear() {
    this.data.clear();
  }
}

function seedOAuthSession() {
  localStorage.setItem('active_token', OAUTH_TOKEN);
  localStorage.setItem(
    'token_list',
    JSON.stringify([{ token: OAUTH_TOKEN, is_virtual: true, cur: 'USD', acct: 'DOT123', loginid: 'DOT123' }])
  );
  localStorage.setItem(
    'deriv_accounts',
    JSON.stringify([{ activeToken: OAUTH_TOKEN, tokens: [], selectedLoginId: 'DOT123', loginId: 'DOT123' }])
  );
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mockOtpResponse(status: number, body: any = {}) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('DerivService — OTP com token OAuth', () => {
  let loginSpy: ReturnType<typeof vi.spyOn>;
  let reconnectSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    (DerivService as any).instance = undefined;
    vi.stubGlobal('localStorage', new MemoryStorage());
    vi.stubGlobal('sessionStorage', new MemoryStorage());
    FakeWebSocket.urls = [];
    toastError.mockClear();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    loginSpy = vi.spyOn(DerivService.prototype, 'loginDeriv').mockResolvedValue(undefined);
    reconnectSpy = vi.spyOn(DerivService.prototype, 'reconnect').mockImplementation(() => {});
    seedOAuthSession();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('401 limpa a sessão Deriv, avisa e manda para o login sem cair no WebSocket legado', async () => {
    mockOtpResponse(401, { error: 'Failed to generate OTP' });

    const service = DerivService.getInstance();
    const authErrors: any[] = [];
    const accountUpdates: any[] = [];
    service.observerInstance.on('auth.error', (e) => authErrors.push(e));
    service.observerInstance.on('account.update', (a) => accountUpdates.push(a));
    await flush();

    expect(localStorage.getItem('active_token')).toBeNull();
    expect(localStorage.getItem('token_list')).toBeNull();
    expect(localStorage.getItem('deriv_accounts')).toBeNull();
    expect(authErrors).toEqual([expect.objectContaining({ code: 'TOKEN_EXPIRED' })]);
    expect(accountUpdates).toContain(null);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(loginSpy).toHaveBeenCalledTimes(1);
    expect(reconnectSpy).not.toHaveBeenCalled();
    expect(FakeWebSocket.urls.some((u) => u.startsWith(LEGACY_WS))).toBe(false);
  });

  it('não redireciona de novo se já tentou relogar há pouco (evita loop de redirect)', async () => {
    sessionStorage.setItem('deriv_reauth_at', String(Date.now()));
    mockOtpResponse(401);

    DerivService.getInstance();
    await flush();

    expect(localStorage.getItem('active_token')).toBeNull();
    expect(loginSpy).not.toHaveBeenCalled();
  });

  it('falha não-401 tenta reconectar com backoff em vez de cair no WebSocket legado', async () => {
    mockOtpResponse(500);

    DerivService.getInstance();
    await flush();

    expect(reconnectSpy).toHaveBeenCalledTimes(1);
    expect(loginSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem('active_token')).toBe(OAUTH_TOKEN);
    expect(FakeWebSocket.urls.some((u) => u.startsWith(LEGACY_WS))).toBe(false);
  });

  it('sucesso conecta na URL OTP devolvida', async () => {
    mockOtpResponse(200, { websocket_url: OTP_URL });

    DerivService.getInstance();
    await flush();

    expect(FakeWebSocket.urls).toContain(OTP_URL);
    expect(reconnectSpy).not.toHaveBeenCalled();
  });

  it('a conta de trading é a do socket: null na troca, e não segue o token que outra aba gravou', async () => {
    mockOtpResponse(200, { websocket_url: OTP_URL });
    const service = DerivService.getInstance();
    await flush();
    expect(service.getTradingAccountId()).toBeNull();          // conectando
    (service as any).ws.readyState = FakeWebSocket.OPEN;
    (service as any).isAuthorized = true;
    expect(service.getTradingAccountId()).toBe('DOT123');
    localStorage.setItem('token_list', JSON.stringify([{ token: OAUTH_TOKEN, acct: 'DOT123' }, { token: 'oauth:t:CR999', acct: 'CR999' }]));
    localStorage.setItem('active_token', 'oauth:t:CR999');     // outra aba
    expect(service.getTradingAccountId()).toBe('DOT123');
    service.cleanup();                                         // primeiro passo do switchAccount
    expect(service.getTradingAccountId()).toBeNull();
    service.setToken('oauth:t:CR999');                         // troca pedida nesta aba
    service.connect();
    await flush();
    (service as any).ws.readyState = FakeWebSocket.OPEN;
    (service as any).isAuthorized = true;
    expect(service.getTradingAccountId()).toBe('CR999');
  });

  // Dívida 55: cada aba fica na própria conta, mesmo com o armazenamento compartilhado.
  describe('conta da aba', () => {
    const tok = (acct: string, access = 'tk') => ({ token: `oauth:${access}:${acct}`, acct, loginid: acct, is_virtual: acct.startsWith('DEMO'), cur: 'USD', balance: 10 });
    const store = (active: string, tokens: ReturnType<typeof tok>[]) => {
      const t = tokens.find(x => x.acct === active)!;
      localStorage.setItem('active_token', t.token);
      localStorage.setItem('token_list', JSON.stringify(tokens));
      localStorage.setItem('deriv_accounts', JSON.stringify([{ activeToken: t.token, selectedLoginId: active, loginId: active, tokens }]));
    };
    const asked = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map(c => JSON.parse(c[1].body));
    const open = async (service: DerivService) => {
      (service as any).ws.readyState = FakeWebSocket.OPEN;
      service.handleOpen((service as any).ws);
      await new Promise(r => setTimeout(r, 120)); // waitForConnection confere a cada 100 ms
    };

    it('outra aba escolhe a conta REAL: a reconexão e a tela desta continuam na DEMO', async () => {
      const both = [tok('DEMO1'), tok('REAL1')];
      store('DEMO1', both);
      const f = mockOtpResponse(200, { websocket_url: OTP_URL });
      const service = DerivService.getInstance();
      await flush(); await open(service);
      const shown: string[] = [];
      service.observerInstance.on('account.update', (a: any) => { if (a) shown.push(a.activeToken); });

      store('REAL1', both);
      service.cleanup();
      service.connect();
      await flush(); await open(service);
      expect(asked(f).map(x => x.accountId)).toEqual(['DEMO1', 'DEMO1']);
      expect(service.getTradingAccountId()).toBe('DEMO1');
      expect(new Set(shown)).toEqual(new Set([tok('DEMO1').token]));
      expect(service.getStorageDerivAccount()![0]).toMatchObject({ activeToken: tok('DEMO1').token, selectedLoginId: 'DEMO1', loginId: 'DEMO1' });
    });

    it('login renovado em outra aba: mesma conta, com o token novo', async () => {
      store('DEMO1', [tok('DEMO1'), tok('REAL1')]);
      const f = mockOtpResponse(200, { websocket_url: OTP_URL });
      const service = DerivService.getInstance();
      await flush();
      store('REAL1', [tok('DEMO1', 'novo'), tok('REAL1', 'novo')]);
      service.cleanup();
      service.connect();
      await flush();
      expect(asked(f).at(-1)).toEqual({ accessToken: 'novo', accountId: 'DEMO1' });
    });

    it('a conta da aba deixou de existir (outro login Deriv): não conecta em outra e avisa', async () => {
      store('DEMO1', [tok('DEMO1')]);
      const f = mockOtpResponse(200, { websocket_url: OTP_URL });
      const service = DerivService.getInstance();
      await flush();
      const updates: any[] = [];
      service.observerInstance.on('account.update', (a) => updates.push(a));
      store('REAL9', [tok('DEMO9'), tok('REAL9')]);
      service.cleanup();
      service.connect();
      await flush();
      expect(f).toHaveBeenCalledTimes(1);
      expect(updates).toEqual([null]);
      expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/outra aba/), expect.anything());
      expect(localStorage.getItem('active_token')).toBe(tok('REAL9').token); // a sessão da outra aba fica
    });

    const start = async (tokens = [tok('DEMO1'), tok('REAL1')]) => {
      store('DEMO1', tokens);
      const f = mockOtpResponse(200, { websocket_url: OTP_URL });
      const service = DerivService.getInstance();
      await flush(); await open(service);
      return { service, f };
    };

    it('trocar usando o token antigo depois de outra aba renovar o login: tudo fica com o token novo', async () => {
      const { service, f } = await start();
      store('DEMO1', [tok('DEMO1', 'novo'), tok('REAL1', 'novo')]);
      const change = service.switchAccount(tok('REAL1').token);
      await flush();
      (service as any).ws.readyState = FakeWebSocket.OPEN;
      await change;
      expect(asked(f).at(-1)).toEqual({ accessToken: 'novo', accountId: 'REAL1' });
      expect(localStorage.getItem('active_token')).toBe(tok('REAL1', 'novo').token);
      const acc = service.getStorageDerivAccount()![0];
      expect(acc.activeToken).toBe(tok('REAL1', 'novo').token);
      expect(acc.tokens.find(t => t.token === acc.activeToken)!.is_virtual).toBe(false); // a tela mostra REAL
    });

    it('trocar para conta que não existe mais é recusado sem derrubar a conexão atual', async () => {
      const { service } = await start();
      const ws = (service as any).ws;
      await expect(service.switchAccount(tok('SUMIU').token)).rejects.toThrow(/não está mais/);
      expect((service as any).ws).toBe(ws);
      expect(service.getTradingAccountId()).toBe('DEMO1');
    });

    it('a conta some no meio da troca: a espera termina com erro', async () => {
      const { service } = await start();
      const change = service.switchAccount(tok('REAL1').token);
      const refused = expect(change).rejects.toThrow(/outra aba/);
      (service as any).connectAttempt++; // a conexão da troca se perdeu
      store('REAL9', [tok('REAL9')]);
      service.connect();
      await refused;
    });

    it.each(['antes do OTP', 'com o canal abrindo'])('a conta some em outra aba %s: não conecta, recusa a fila e não toca na sessão nova', async (when) => {
      const { service } = await start();
      let answer: (r: unknown) => void = () => {};
      vi.stubGlobal('fetch', vi.fn(() => new Promise((r) => { answer = r; })));
      const urls = FakeWebSocket.urls.filter(u => u === OTP_URL).length;
      const refused = expect(service.switchAccount(tok('REAL1').token)).rejects.toThrow(/outra aba/);
      const buy = expect(service.send({ buy: 1, price: 1 })).rejects.toBeTruthy();
      const ok = { ok: true, status: 200, json: async () => ({ websocket_url: OTP_URL }) };
      if (when !== 'antes do OTP') { answer(ok); await flush(); }
      const ws = (service as any).ws;
      const sent = ws && vi.spyOn(ws, 'send'), closed = ws && vi.spyOn(ws, 'close');
      store('REAL9', [tok('DEMO9'), tok('REAL9')]);
      const other = localStorage.getItem('deriv_accounts');
      if (ws) { ws.readyState = FakeWebSocket.OPEN; service.handleOpen(ws); } else { answer(ok); await flush(); }
      await Promise.all([refused, buy]);
      await new Promise(r => setTimeout(r, 250)); // o carregamento da conta espera a conexão de 100 em 100 ms
      if (ws) { expect(sent).not.toHaveBeenCalled(); expect(closed).toHaveBeenCalled(); }
      else expect(FakeWebSocket.urls.filter(u => u === OTP_URL)).toHaveLength(urls);
      expect(service.getTradingAccountId()).toBeNull();
      expect((service as any).currentAccount).toBeNull();
      expect(localStorage.getItem('deriv_accounts')).toBe(other);
    });

    it('a conta some logo depois de o canal abrir: a tela não assume a conta da outra aba', async () => {
      const { service } = await start();
      store('REAL9', [tok('DEMO9'), tok('REAL9')]);
      const other = localStorage.getItem('deriv_accounts');
      await service.processAuthenticatedUserData();
      expect((service as any).currentAccount).toBeNull();
      expect(service.getTradingAccountId()).toBeNull();
      expect(localStorage.getItem('deriv_accounts')).toBe(other);
    });

    it('login renovado durante a troca: o saldo não vira zero', async () => {
      const { service } = await start();
      const change = service.switchAccount(tok('REAL1').token);
      await flush();
      store('DEMO1', [tok('DEMO1', 'novo'), tok('REAL1', 'novo')]);
      (service as any).ws.readyState = FakeWebSocket.OPEN;
      await change;
      const acc = service.getStorageDerivAccount()![0];
      expect(acc.tokens.find(t => t.token === acc.activeToken)).toMatchObject({ acct: 'REAL1', token: tok('REAL1', 'novo').token, balance: 10 });
    });

    it('saldo novo não regrava a sessão depois de logout nem por cima de outro login', async () => {
      const { service } = await start();
      const balance = () => (service as any).observer.emit('deriv.balance', { balance: { loginid: 'DEMO1', balance: 99 } });
      balance();
      expect(service.getStorageDerivAccount()![0].tokens[0].balance).toBe(99);
      store('DEMO1', [tok('DEMO1', 'novo'), tok('REAL1', 'novo')]);
      balance();
      expect(JSON.parse(localStorage.getItem('deriv_accounts')!)[0].tokens).toEqual([{ ...tok('DEMO1', 'novo'), balance: 99 }, tok('REAL1', 'novo')]);
      store('REAL9', [tok('REAL9')]);
      const other = localStorage.getItem('deriv_accounts');
      balance();
      expect(localStorage.getItem('deriv_accounts')).toBe(other);
      expect(service.getStorageDerivAccount()).toBeNull();     // a conta alheia não aparece nesta aba
      localStorage.removeItem('deriv_accounts');
      balance();
      expect(localStorage.getItem('deriv_accounts')).toBeNull();
    });

    it('logout em outra aba: ao reconectar, limpa a conta da tela e avisa', async () => {
      const { service } = await start();
      const updates: any[] = [];
      service.observerInstance.on('account.update', (a) => updates.push(a));
      for (const k of ['deriv_accounts', 'token_list', 'active_token']) localStorage.removeItem(k);
      service.cleanup();
      service.connect();
      expect(updates).toEqual([null]);
      expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/outra aba/), expect.anything());
    });

    it('401 do token antigo quando outra aba já renovou: tenta com o novo, sem apagar o login', async () => {
      store('DEMO1', [tok('DEMO1')]);
      let answer: (r: unknown) => void = () => {};
      const f = vi.fn().mockImplementationOnce(() => new Promise((r) => { answer = r; })).mockResolvedValue({ ok: true, status: 200, json: async () => ({ websocket_url: OTP_URL }) });
      vi.stubGlobal('fetch', f);
      DerivService.getInstance();
      store('DEMO1', [tok('DEMO1', 'novo')]);
      answer({ ok: false, status: 401, json: async () => ({}) });
      await flush();
      expect(asked(f).map(x => x.accessToken)).toEqual(['tk', 'novo']);
      expect(localStorage.getItem('active_token')).toBe(tok('DEMO1', 'novo').token);
      expect(loginSpy).not.toHaveBeenCalled();
    });

    it('ao abrir, a tela mostra a conta da conexão, e um active_token de login antigo não vale', async () => {
      const both = [tok('DEMO1'), tok('REAL1')];
      store('DEMO1', both);
      localStorage.setItem('active_token', tok('REAL1').token); // a outra aba regravou só um dos dois
      const f = mockOtpResponse(200, { websocket_url: OTP_URL });
      expect(DerivService.getInstance().getStorageDerivAccount()![0].activeToken).toBe(tok('REAL1').token);
      await flush();
      expect(asked(f)[0].accountId).toBe('REAL1');

      (DerivService as any).instance = undefined;
      localStorage.setItem('active_token', 'oauth:velho:SUMIU');
      DerivService.getInstance();
      await flush();
      expect(asked(f).at(-1).accountId).toBe('DEMO1');
    });

    it('trocar de conta nesta aba segue valendo depois de reconectar', async () => {
      store('DEMO1', [tok('DEMO1'), tok('REAL1')]);
      const f = mockOtpResponse(200, { websocket_url: OTP_URL });
      const service = DerivService.getInstance();
      await flush();
      const change = service.switchAccount(tok('REAL1').token);
      await flush();
      (service as any).ws.readyState = FakeWebSocket.OPEN;
      await change;
      service.cleanup();
      service.connect();
      await flush();
      expect(asked(f).map(x => x.accountId)).toEqual(['DEMO1', 'REAL1', 'REAL1']);
      expect(service.getStorageDerivAccount()![0].activeToken).toBe(tok('REAL1').token);
    });
  });

  it('compra pedida em uma conta não sai no socket de outra, nem da fila nem na hora', async () => {
    const DEMO = 'oauth:tk:DEMO1';
    mockOtpResponse(200, { websocket_url: OTP_URL });
    const service = DerivService.getInstance();
    await flush();
    (service as any).currentAccount = { activeToken: DEMO, tokens: [] };
    const queued = service.send({ buy: 1, price: 1 });       // canal fora do ar: espera na fila
    const refused = expect(queued).rejects.toMatchObject({ code: 'Cancelled' });
    const ws = (service as any).ws;
    const sent = vi.spyOn(ws, 'send');
    ws.readyState = FakeWebSocket.OPEN;
    (service as any).isAuthorized = true;
    (service as any).wsAccountId = 'REAL1';                  // outra aba escolheu a conta REAL e a reconexão a seguiu
    (service as any).dispatchPendingRequests();
    await refused;
    await expect(service.send({ buy: 2, price: 1 })).rejects.toMatchObject({ code: 'Cancelled' });
    expect(sent).not.toHaveBeenCalled();
    (service as any).wsAccountId = 'DEMO1';
    service.send({ buy: 3, price: 1 }).catch(() => {});
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('queda do canal de trading recusa a compra na fila, mas não o histórico que espera o canal público', async () => {
    mockOtpResponse(200, { websocket_url: OTP_URL });
    const service = DerivService.getInstance();
    await flush();
    const done: string[] = [];
    service.send({ ticks_history: 'R_100', end: 'latest', count: 10 }).catch(() => done.push('histórico'));
    service.send({ buy: 1, price: 1 }).catch(() => done.push('compra'));
    service.cleanup();
    await flush();
    expect(done).toEqual(['compra']);
    service.disconnect();          // desligar de propósito encerra tudo
    await flush();
    expect(done).toEqual(['compra', 'histórico']);
  });

  it('duas trocas de conta seguidas: a superada é recusada e a tela fica com a conta do socket', async () => {
    const DEMO = 'oauth:tk:DEMO1', REAL = 'oauth:tk:REAL1';
    mockOtpResponse(200, { websocket_url: OTP_URL });
    const service = DerivService.getInstance();
    await flush();
    localStorage.setItem('deriv_accounts', JSON.stringify([{ activeToken: OAUTH_TOKEN, tokens: [{ token: DEMO, is_virtual: true, acct: 'DEMO1' }, { token: REAL, is_virtual: false, acct: 'REAL1' }] }]));
    const shown: string[] = [];
    service.observerInstance.on('account.update', (a: any) => { if (a) shown.push(a.activeToken); });
    const first = service.switchAccount(DEMO);
    const second = service.switchAccount(REAL);
    const refused = expect(first).rejects.toThrow(/outra troca/);
    await flush();
    (service as any).ws.readyState = FakeWebSocket.OPEN;
    await Promise.all([refused, second]);
    expect(shown.at(-1)).toBe(REAL);
    expect(shown).not.toContain(DEMO);
    expect(service.getTradingAccountId()).toBe('REAL1');
  });

  it('401 de um pedido de OTP já superado não apaga a sessão atual', async () => {
    let answer: (r: unknown) => void = () => {};
    vi.stubGlobal('fetch', vi.fn().mockImplementationOnce(() => new Promise((r) => { answer = r; })).mockResolvedValue({ ok: true, status: 200, json: async () => ({ websocket_url: OTP_URL }) }));
    const service = DerivService.getInstance();
    service.disconnect();
    service.connect();
    await flush();
    answer({ ok: false, status: 401, json: async () => ({}) });
    await flush();
    expect(localStorage.getItem('active_token')).toBe(OAUTH_TOKEN);
    expect(loginSpy).not.toHaveBeenCalled();
  });

  it('compra enfileirada é conferida de novo ao sair: a que deixou de valer é recusada, não enviada', async () => {
    mockOtpResponse(200, { websocket_url: OTP_URL });
    const service = DerivService.getInstance();
    await flush();
    let ok = true;
    const kept = service.send({ buy: 1, price: 1 }, () => true);
    const dropped = service.send({ buy: 2, price: 1 }, () => ok);
    kept.catch(() => {});
    const ws = (service as any).ws;
    ws.readyState = FakeWebSocket.OPEN;
    (service as any).isAuthorized = true;
    const sent = vi.spyOn(ws, 'send');
    ok = false;
    (service as any).dispatchPendingRequests();
    await expect(dropped).rejects.toMatchObject({ code: 'Cancelled' });
    expect(sent.mock.calls.map(c => JSON.parse(c[0] as string).buy)).toEqual([1]);
  });
});
