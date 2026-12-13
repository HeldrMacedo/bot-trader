/// <reference lib="webworker" />
import { computeDigitView, type DigitComputeInput } from './DigitLabAnalyzer';

/** Invólucro do `computeDigitView` para rodar fora da thread principal (dívida 46). Sem lógica própria. */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ id: number; input: DigitComputeInput }>) => void) | null;
  postMessage(msg: unknown): void;
};

scope.onmessage = (e) => {
  const { id, input } = e.data;
  try {
    scope.postMessage({ id, result: computeDigitView(input) });
  } catch (err) {
    scope.postMessage({ id, error: String(err) });
  }
};
