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
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl p-8 shadow-sm border border-slate-200 dark:border-slate-800">
        <h1 className="text-xl font-semibold text-slate-900 dark:text-white mb-1">{title}</h1>
        <p className="text-slate-500 dark:text-slate-400 text-sm mb-6">{subtitle}</p>
        <label htmlFor="password" className="block text-slate-700 dark:text-slate-300 text-sm font-medium mb-2">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full px-3.5 py-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
          placeholder="Enter password"
          autoFocus
        />
        {error && <p role="alert" className="mt-2 text-red-600 dark:text-red-400 text-sm">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="mt-6 w-full py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition"
        >
          Log in
        </button>
      </form>
    </div>
  );
}
