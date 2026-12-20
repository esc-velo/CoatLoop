import { useState } from 'react';
import { signIn } from './auth';

export function SignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await signIn(email, password);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  const input = 'w-full rounded-xl border border-line bg-paper px-4 py-3 text-ink';

  return (
    <main className="min-h-screen grid place-items-center px-4">
      <div className="w-full max-w-sm rounded-3xl border border-line bg-paper p-8 shadow-sm">
        <p className="text-center text-xs font-bold uppercase tracking-[0.3em] text-berry">santa.exe</p>
        <h1 className="mt-3 text-center font-serif text-3xl text-pine">Sign in to your exchange</h1>

        <div className="mt-7 space-y-3">
          <input className={input} type="email" placeholder="Email" autoComplete="username"
            value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className={input} type="password" placeholder="Password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }} />
        </div>

        {error && <p role="alert" className="mt-3 text-sm text-berry">{error}</p>}

        <button onClick={() => void submit()} disabled={busy || !email || !password}
          className="mt-6 w-full rounded-full bg-pine px-6 py-3 font-semibold text-white disabled:opacity-50">
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </div>
    </main>
  );
}
