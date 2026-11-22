"use client";
// Ação admin "Conceder créditos" de IA (POST /api/admin/ai/credits/grant).
// Mesmo padrão visual do UserModal. O servidor valida admin e o limite (≤ 1.000.000).
import { useEffect, useState } from "react";

export const MAX_GRANT_CREDITS = 1_000_000;

const ERRORS: Record<number, string> = {
  401: "Sessão expirada — faça login novamente",
  403: "Acesso negado",
  404: "Usuário não encontrado",
};

interface GrantCreditsModalProps {
  isOpen: boolean;
  user: { id: number; name: string } | null;
  onClose: () => void;
}

const fmt = (n: number) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 }).format(n);

export default function GrantCreditsModal({ isOpen, user, onClose }: GrantCreditsModalProps) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newBalance, setNewBalance] = useState<number | null>(null);

  useEffect(() => {
    setAmount("");
    setError(null);
    setNewBalance(null);
  }, [user?.id, isOpen]);

  if (!isOpen || !user) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNewBalance(null);
    const credits = Number(amount.replace(",", "."));
    if (!Number.isFinite(credits) || credits < 1 || credits > MAX_GRANT_CREDITS) {
      setError("Informe uma quantidade entre 1 e 1.000.000 créditos");
      return;
    }
    setBusy(true);
    try {
      const token = localStorage.getItem("access_token") || "";
      const res = await fetch("/api/admin/ai/credits/grant", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        credentials: "same-origin",
        body: JSON.stringify({ userId: user.id, credits }),
      });
      let data: any = null;
      try { data = await res.json(); } catch { data = null; }
      if (!res.ok) {
        setError(res.status === 400
          ? "Informe uma quantidade entre 1 e 1.000.000 créditos"
          : ERRORS[res.status] ?? `Falha ao conceder créditos (${res.status})`);
        return;
      }
      setNewBalance(Number(data?.credits));
      setAmount("");
    } catch {
      setError("Falha de rede ao conceder créditos");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4">
      <div className="bg-gray-800 rounded-lg p-6 w-full max-w-md">
        <h2 className="text-xl font-bold mb-1">Conceder créditos de IA</h2>
        <p className="text-sm text-gray-400 mb-4">Usuário: {user.name}</p>
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label htmlFor="grant-credits" className="block text-sm font-medium mb-1">Créditos a conceder</label>
            <input
              id="grant-credits"
              type="number"
              min={1}
              max={MAX_GRANT_CREDITS}
              step="any"
              className="w-full p-2 border rounded-md bg-gray-800 border-gray-300 text-gray-400 focus:border-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-500 sm:text-sm/6"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          {newBalance !== null && Number.isFinite(newBalance) && (
            <p className="text-sm text-green-400">Novo saldo: {fmt(newBalance)} créditos</p>
          )}
          <div className="flex justify-end gap-2 mt-6">
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-2 rounded-md bg-red-600 px-3 py-1.5 text-sm/6 font-semibold text-white shadow-xs hover:bg-red-500"
            >
              Fechar
            </button>
            <button
              type="submit"
              disabled={busy}
              className="flex items-center gap-2 rounded-md bg-indigo-600 px-3 py-1.5 text-sm/6 font-semibold text-white shadow-xs hover:bg-indigo-500 disabled:opacity-50"
            >
              Conceder
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
