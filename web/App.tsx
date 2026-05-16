import { useEffect, useState } from "react";
import { Routes, Route, Navigate, useNavigate, Link } from "react-router-dom";
import { api, ApiError } from "./lib/api";
import Projects from "./pages/Projects";
import Project from "./pages/Project";
import Settings from "./pages/Settings";
import { ToolDrawer } from "./components/ToolDrawer";

type AuthState = "checking" | "authed" | "unauthed";

export default function App() {
  const [auth, setAuth] = useState<AuthState>("checking");

  useEffect(() => {
    let cancelled = false;
    api
      .authStatus()
      .then((s) => !cancelled && setAuth(s.authed ? "authed" : "unauthed"))
      .catch(() => !cancelled && setAuth("unauthed"));
    return () => {
      cancelled = true;
    };
  }, []);

  if (auth === "checking") {
    return (
      <div className="flex h-full items-center justify-center text-zinc-500">
        <span className="animate-pulse">Loading…</span>
      </div>
    );
  }

  return (
    <Routes>
      <Route
        path="/login"
        element={
          auth === "authed" ? (
            <Navigate to="/" replace />
          ) : (
            <Login onLoggedIn={() => setAuth("authed")} />
          )
        }
      />
      <Route
        path="/*"
        element={
          auth === "authed" ? (
            <Shell onSignOut={() => setAuth("unauthed")} />
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
    </Routes>
  );
}

function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [secret, setSecret] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.login(secret);
      onLoggedIn();
    } catch (e) {
      setErr(
        e instanceof ApiError && e.status === 401
          ? "Wrong secret."
          : "Login failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl border border-ink-600 bg-ink-800 p-6 shadow-xl"
      >
        <div className="mb-1 text-xs uppercase tracking-widest text-zinc-500">
          HyperFrames Studio
        </div>
        <h1 className="mb-6 text-2xl font-semibold">Sign in</h1>
        <label className="mb-2 block text-xs uppercase tracking-wider text-zinc-500">
          Shared secret
        </label>
        <input
          type="password"
          autoFocus
          className="w-full rounded-md border border-ink-600 bg-ink-900 px-3 py-2 text-zinc-100 outline-none focus:border-accent-500"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
        />
        {err && <p className="mt-3 text-sm text-err">{err}</p>}
        <button
          type="submit"
          disabled={busy || !secret}
          className="mt-5 w-full rounded-md bg-accent-500 py-2 font-medium text-white transition hover:bg-accent-400 disabled:opacity-40"
        >
          {busy ? "Signing in…" : "Continue"}
        </button>
        <p className="mt-4 text-xs text-zinc-500">
          Set <code className="text-zinc-300">HYPERFRAMES_WEB_SECRET</code> in{" "}
          <code className="text-zinc-300">.env</code>.
        </p>
      </form>
    </div>
  );
}

function Shell({ onSignOut }: { onSignOut: () => void }) {
  const navigate = useNavigate();
  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-center justify-end gap-4 border-b border-ink-700 bg-ink-800/60 px-6 py-2 backdrop-blur">
        <Link
          to="/settings"
          className="text-xs text-zinc-500 transition hover:text-zinc-200"
        >
          Settings
        </Link>
        <button
          onClick={async () => {
            await api.logout();
            onSignOut();
            navigate("/login", { replace: true });
          }}
          className="text-xs text-zinc-500 transition hover:text-zinc-200"
        >
          Sign out
        </button>
      </header>
      <main className="flex-1 overflow-auto">
        <Routes>
          <Route path="/" element={<Projects />} />
          <Route path="/p/:slug/*" element={<Project />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <ToolDrawer />
    </div>
  );
}
