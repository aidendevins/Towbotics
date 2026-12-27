import { useState } from 'react';

// The sign-in for /admin and /testing. The server checks the password; this page never knows it.
export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';
const KEY = 'towbotic.page';

export const pageToken = () => sessionStorage.getItem(KEY);
export const signedIn = () => Boolean(pageToken());
export const signOut = () => sessionStorage.removeItem(KEY);
export const auth = () => ({ Authorization: `Bearer ${pageToken()}` });

export async function sendPassword(path, password, headers = {}) {
  let reply;
  try {
    reply = await fetch(`${API_URL}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ password }),
    });
  } catch {
    throw new Error('The server does not answer.');
  }
  const value = await reply.json().catch(() => ({}));
  if (!reply.ok) throw new Error(value.error || 'Something went wrong.');
  return value;
}

export function Login({ title, subtitle, onDone }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { token } = await sendPassword('/login', password);
      sessionStorage.setItem(KEY, token);
      onDone();
    } catch (problem) {
      setError(problem.message);
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-slate-800 rounded-2xl p-8 shadow-xl border border-slate-700">
        <h1 className="text-2xl font-bold text-white mb-2">{title}</h1>
        <p className="text-slate-400 text-sm mb-6">{subtitle}</p>
        <label htmlFor="password" className="block text-slate-300 text-sm font-medium mb-2">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full px-4 py-3 rounded-lg bg-slate-700 border border-slate-600 text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
          placeholder="Enter password"
          autoFocus
        />
        {error && <p role="alert" className="mt-2 text-red-400 text-sm">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="mt-6 w-full py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-900 font-semibold rounded-lg transition"
        >
          Log in
        </button>
      </form>
    </div>
  );
}
