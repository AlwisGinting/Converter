"use client";

import { useEffect, useState } from "react";
import { FileCheck2, LoaderCircle, TriangleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { DEFAULT_PROFILE, readLocalProfile, type AppProfile } from "@/lib/profile";

export default function LoginForm({ errorCode }: { errorCode: string | null }) {
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  // Profil tersimpan per akun dan belum bisa dibaca sebelum login, jadi
  // halaman ini memakai cache localStorage dari sesi terakhir di browser
  // ini; browser baru tetap menampilkan profil default.
  const [profile, setProfile] = useState<AppProfile>(DEFAULT_PROFILE);
  useEffect(() => {
    const local = readLocalProfile();
    if (local) setProfile(local);
  }, []);
  const profileName = profile.name.trim() || DEFAULT_PROFILE.name;
  const profileDescription = profile.description.trim();

  const queryError =
    errorCode === "account_setup_failed"
      ? "Status akun tidak dapat disiapkan. Silakan coba kembali atau hubungi administrator."
      : errorCode
        ? "Login Google gagal atau sesi tidak dapat diverifikasi. Silakan coba kembali."
        : "";

  const signInWithGoogle = async () => {
    setIsLoading(true);
    setErrorMessage("");
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (error) throw error;
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Tidak dapat memulai login Google.",
      );
      setIsLoading(false);
    }
  };

  const message = errorMessage || queryError;

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-5 py-12 text-ink">
      <section className="w-full max-w-md rounded-3xl border border-slate-200/80 bg-white p-7 shadow-card sm:p-9">
        <div className="mb-8 flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-teal text-white">
            {profile.logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- logo data URL hasil upload user
              <img src={profile.logo} alt={`Logo ${profileName}`} className="h-full w-full object-cover" />
            ) : (
              <FileCheck2 size={24} strokeWidth={2.2} />
            )}
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold tracking-tight" title={profileName}>{profileName}</h1>
            {profileDescription && (
              <p className="truncate text-sm text-muted" title={profileDescription}>{profileDescription}</p>
            )}
          </div>
        </div>

        <h2 className="text-2xl font-bold tracking-tight">Masuk ke workspace</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          Gunakan akun Google yang telah diizinkan untuk masuk ke ruang kerja {profileName}.
        </p>

        {message && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-5 text-amber-900"
          >
            <TriangleAlert className="mt-0.5 shrink-0" size={18} />
            <span>{message}</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          disabled={isLoading}
          className="mt-7 flex w-full items-center justify-center gap-3 rounded-xl border border-slate-200 px-4 py-3.5 text-sm font-semibold text-ink transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-65"
        >
          {isLoading ? (
            <LoaderCircle className="animate-spin text-teal" size={19} />
          ) : (
            <GoogleMark />
          )}
          {isLoading ? "Menghubungkan..." : "Masuk dengan Google (Gmail)"}
        </button>

        <p className="mt-6 text-center text-xs leading-5 text-muted">
          Akses hanya tersedia bagi akun yang terdaftar di allowlist.
        </p>
      </section>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="h-5 w-5">
      <path
        fill="#FFC107"
        d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11c-.5 2.5-2 4.6-4.2 6v5.1h6.8c4-3.7 6-8.8 6-14.8Z"
      />
      <path
        fill="#FF3D00"
        d="M24 44c5.4 0 9.9-1.8 13.2-4.8l-6.8-5.1c-1.8 1.2-4 1.9-6.4 1.9-5.2 0-9.6-3.5-11.2-8.2H5.8v5.3C9.1 39.6 16 44 24 44Z"
      />
      <path
        fill="#4CAF50"
        d="M12.8 27.8a12 12 0 0 1 0-7.6v-5.3H5.8a20 20 0 0 0 0 18.2l7-5.3Z"
      />
      <path
        fill="#1976D2"
        d="M24 12c2.9 0 5.5 1 7.5 3l5.8-5.8C33.8 5.9 29.3 4 24 4 16 4 9.1 8.4 5.8 14.9l7 5.3C14.4 15.5 18.8 12 24 12Z"
      />
    </svg>
  );
}
