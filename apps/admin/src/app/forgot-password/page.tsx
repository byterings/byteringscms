'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button, FormField, Input } from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage } from '@/lib/errors';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.request('/auth/password/forgot', { method: 'POST', body: { email } });
      setDone(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }
  return (
    <AuthCard title="Reset your password">
      {done ? (
        <Alert tone="info">
          If an account exists for that email, a password reset link has been sent.
        </Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error ? <Alert>{error}</Alert> : null}
          <p className="text-sm text-slate-600">
            Enter your account email. We will send a single-use link that expires in one hour.
          </p>
          <FormField label="Email" htmlFor="recovery-email" required>
            <Input
              id="recovery-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </FormField>
          <Button type="submit" className="w-full" loading={loading}>
            Send reset link
          </Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm">
        <Link className="text-brand underline" href="/login">
          Back to sign in
        </Link>
      </p>
    </AuthCard>
  );
}
