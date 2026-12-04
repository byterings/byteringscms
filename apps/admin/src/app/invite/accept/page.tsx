'use client';

import { useSearchParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Suspense } from 'react';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button, FormField, Input } from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage } from '@/lib/errors';
import { useSession } from '@/lib/session';
import type { Session } from '@byterings-dev/contracts';

export default function AcceptInvitationPage() {
  return (
    <Suspense fallback={<p className="p-8 text-center">Loading invitation…</p>}>
      <InvitationForm />
    </Suspense>
  );
}

function InvitationForm() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const { setSession } = useSession();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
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
      const result = await api.request<{ data: Session }>('/auth/invitations/accept', {
        method: 'POST',
        body: { token, name, password },
      });
      setSession(result.data);
      router.replace('/dashboard');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }
  return (
    <AuthCard title="Accept your invitation">
      <form onSubmit={submit} className="space-y-4">
        {!token ? <Alert>This invitation link is missing or invalid.</Alert> : null}
        {error ? <Alert>{error}</Alert> : null}
        <p className="text-sm text-slate-600">
          New members choose a display name and a password with at least 12 characters. If you
          already have a ByteContent account, enter its current password; your profile stays
          unchanged.
        </p>
        <FormField label="Name" htmlFor="invite-name" required>
          <Input
            id="invite-name"
            required
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
        <FormField label="Password" htmlFor="invite-password" required>
          <Input
            id="invite-password"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </FormField>
        <FormField label="Confirm password" htmlFor="invite-confirm" required>
          <Input
            id="invite-confirm"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </FormField>
        <Button type="submit" className="w-full" disabled={!token} loading={loading}>
          Accept invitation
        </Button>
      </form>
    </AuthCard>
  );
}
