/// <reference lib="webworker" />
import { discover, type DiscoveryInput } from './discovery';

/** Invólucro do `discover` para rodar fora da thread principal (D20). Sem lógica própria. */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ id: number; input: DiscoveryInput }>) => void) | null;
  postMessage(msg: unknown): void;
};

scope.onmessage = (e) => {
  const { id, input } = e.data;
  try {
    scope.postMessage({ id, result: discover(input) });
  } catch (err) {
    scope.postMessage({ id, error: String(err) });
  }
};
