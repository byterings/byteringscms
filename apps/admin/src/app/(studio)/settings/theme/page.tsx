'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, Button, Card, Loading, PageHeader } from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage } from '@/lib/errors';
import { keys } from '@/lib/queries';
import { useSession } from '@/lib/session';

export default function ThemeSettingsPage() {
  const queryClient = useQueryClient();
  const { session, can } = useSession();
  const allowed = can('tenant:manage');
  const tenantId = session?.activeTenant?.id;
  const theme = useQuery({
    queryKey: keys.tenantTheme(tenantId ?? ''),
    enabled: !!tenantId && allowed,
    queryFn: async () =>
      (await api.request<{ data: { themeColor: string } }>('/tenant/theme')).data,
  });
  const [color, setColor] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async () =>
      (
        await api.request<{ data: { themeColor: string } }>('/tenant/theme', {
          method: 'PATCH',
          body: { themeColor: color ?? theme.data?.themeColor },
        })
      ).data,
    onSuccess: (result) => {
      if (tenantId) queryClient.setQueryData(keys.tenantTheme(tenantId), result);
      setColor(null);
    },
  });

  if (!allowed) {
    return (
      <>
        <PageHeader title="Admin theme" />
        <Alert>Only a tenant owner can change the shared Admin Studio color.</Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Admin theme"
        description="Choose the brand color shared by members of this tenant."
      />
      {theme.isLoading ? (
        <Loading />
      ) : theme.isError ? (
        <Alert>{errorMessage(theme.error)}</Alert>
      ) : !theme.data ? (
        <Alert>Theme settings are unavailable for this tenant.</Alert>
      ) : (
        <Card className="max-w-xl p-6">
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              mutation.mutate();
            }}
          >
            {mutation.isError ? <Alert>{errorMessage(mutation.error)}</Alert> : null}
            {mutation.isSuccess ? (
              <Alert tone="success">The Admin Studio color has been updated for this tenant.</Alert>
            ) : null}
            <div className="flex items-center gap-4">
              <label htmlFor="tenant-theme-color" className="text-sm font-medium text-slate-700">
                Brand color
              </label>
              <input
                id="tenant-theme-color"
                type="color"
                value={color ?? theme.data.themeColor}
                onChange={(event) => setColor(event.target.value)}
                className="h-10 w-16 cursor-pointer rounded-md border border-slate-300 bg-white p-1"
              />
              <span className="font-mono text-sm text-slate-600">
                {color ?? theme.data.themeColor}
              </span>
            </div>
            <div className="flex items-center gap-3 rounded-md border border-slate-200 p-4">
              <span
                className="inline-flex rounded-md px-3 py-2 text-sm font-medium text-white"
                style={{
                  backgroundColor: color ?? theme.data.themeColor,
                  color: 'var(--color-brand-foreground, #ffffff)',
                }}
              >
                Button preview
              </span>
              <span className="text-sm text-slate-600">
                Your dark or light mode preference is separate.
              </span>
            </div>
            <Button
              type="submit"
              loading={mutation.isPending}
              disabled={!color || color.toLowerCase() === theme.data.themeColor.toLowerCase()}
            >
              Save theme color
            </Button>
          </form>
        </Card>
      )}
    </>
  );
}
