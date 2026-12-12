'use client';

import { useState } from 'react';

import { errorText, postJson } from '@/lib/client';

import { Button, Field, Input, Notice, Spinner } from './ui';

export function LoginForm() {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await postJson('/api/login', { name, password });
      // A full navigation, so the server renders the header with the new session.
      window.location.assign('/');
    } catch (err) {
      setError(errorText(err, 'Could not sign in.'));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-5">
      <Field label="Your name" htmlFor="name" hint="Shown as “Requested by” on reviews you ask for.">
        <Input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} />
      </Field>
      <Field label="Password" htmlFor="password">
        <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      </Field>
      {error && <Notice tone="bad">{error}</Notice>}
      <Button type="submit" size="lg" disabled={busy || !password} className="justify-self-start">
        {busy && <Spinner />}
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  );
}
