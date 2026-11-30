"use client";

import { useCallback, useEffect, useState } from "react";
import { LoaderCircle, LogOut, RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { AccountStatus, UserRole } from "@/lib/auth";

interface AccountStatusResponse {
  email: string;
  role: UserRole;
  status: AccountStatus;
}

export default function PendingPage() {
  const [account, setAccount] = useState<AccountStatusResponse | null>(null);
  const [isChecking, setIsChecking] = useState(true);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const checkStatus = useCallback(async () => {
    setIsChecking(true);
    setErrorMessage("");
    try {
      const response = await fetch("/api/auth/status", { cache: "no-store" });
      const payload = (await response.json()) as
        | AccountStatusResponse
        | { error?: string };
      if (!response.ok || !("status" in payload)) {
        throw new Error(
          "error" in payload ? payload.error : "Status akun tidak tersedia.",
        );
      }
      setAccount(payload);
      if (payload.status === "approved") window.location.replace("/");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Status akun tidak dapat diperiksa.",
      );
    } finally {
      setIsChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  const logout = async () => {
    setIsLoggingOut(true);
    setErrorMessage("");
    const { error } = await createClient().auth.signOut();
    if (error) {
      setErrorMessage(`Gagal keluar: ${error.message}`);
      setIsLoggingOut(false);
      return;
    }
    window.location.replace("/login");
  };

  const rejected = account?.status === "rejected";

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-5 flex size-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
          {isChecking ? (
            <LoaderCircle className="size-6 animate-spin" />
          ) : (
            <RefreshCw className="size-6" />
          )}
        </div>
        <h1 className="text-2xl font-bold text-slate-900">
          {rejected ? "Akses Akun Ditolak" : "Menunggu Persetujuan Admin"}
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          {account?.email && (
            <>
              Akun <strong>{account.email}</strong>{" "}
            </>
          )}
          {rejected
            ? "belum diberikan akses ke aplikasi. Hubungi administrator jika Anda merasa ini keliru."
            : "sudah terdaftar dan akan dapat menggunakan aplikasi setelah disetujui admin."}
        </p>
        {errorMessage && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {errorMessage}
          </p>
        )}
        <div className="mt-7 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void checkStatus()}
            disabled={isChecking}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            <RefreshCw className={`size-4 ${isChecking ? "animate-spin" : ""}`} />
            Cek ulang status
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            disabled={isLoggingOut}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-60"
          >
            {isLoggingOut ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <LogOut className="size-4" />
            )}
            Keluar
          </button>
        </div>
      </section>
    </main>
  );
}
