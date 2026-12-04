'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Suspense } from 'react';
import Link from 'next/link';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button, FormField, Input } from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage } from '@/lib/errors';

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<p className="p-8 text-center">Loading reset link…</p>}>
      <ResetPasswordForm />
    </Suspense>
  );
}

function ResetPasswordForm() {
  const token = useSearchParams().get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (password !== confirmation) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      await api.request('/auth/password/reset', {
        method: 'POST',
        body: { token, newPassword: password },
      });
      setDone(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }
  return (
    <AuthCard title="Choose a new password">
      {done ? (
        <>
          <Alert tone="info">Your password has been updated. Sign in with your new password.</Alert>
          <p className="mt-4 text-center text-sm">
            <Link className="text-brand underline" href="/login">
              Back to sign in
            </Link>
          </p>
        </>
      ) : (
        <>
          <form onSubmit={submit} className="space-y-4">
            {!token ? <Alert>This password reset link is missing or invalid.</Alert> : null}
            {error ? <Alert>{error}</Alert> : null}
            <FormField label="New password" htmlFor="new-password" required>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </FormField>
            <FormField label="Confirm password" htmlFor="confirm-password" required>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </FormField>
            <Button type="submit" className="w-full" disabled={!token} loading={loading}>
              Update password
            </Button>
          </form>
          <p className="mt-4 text-center text-sm">
            <Link className="text-brand underline" href="/login">
              Back to sign in
            </Link>
          </p>
        </>
      )}
    </AuthCard>
  );
}
