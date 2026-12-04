'use client';

import type { Tenant } from '@byterings-dev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, FormField, Input, Loading, PageHeader } from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage, fieldErrors } from '@/lib/errors';
import { keys } from '@/lib/queries';
import { SESSION_KEY, useSession } from '@/lib/session';

export default function LocalizationPage() {
  const queryClient = useQueryClient();
  const { can } = useSession();
  const tenant = useQuery({
    queryKey: keys.tenant,
    queryFn: async () => (await api.request<{ data: Tenant }>('/tenant')).data,
  });
  const [locale, setLocale] = useState('');
  const [timeZone, setTimeZone] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const preview = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(locale || 'en', {
        dateStyle: 'long',
        timeStyle: 'short',
        timeZone: timeZone || 'UTC',
      }).format(new Date());
    } catch {
      return 'Enter a valid locale and time zone to preview formatting.';
    }
  }, [locale, timeZone]);
  useEffect(() => {
    if (tenant.data) {
      setLocale(tenant.data.locale);
      setTimeZone(tenant.data.timeZone);
    }
  }, [tenant.data]);
  const mutation = useMutation({
    mutationFn: () =>
      api.request<{ data: Tenant }>('/tenant', { method: 'PATCH', body: { locale, timeZone } }),
    onSuccess: async (result) => {
      queryClient.setQueryData(keys.tenant, result.data);
      await queryClient.invalidateQueries({ queryKey: SESSION_KEY });
      setErrors({});
    },
    onError: (error) => setErrors(fieldErrors(error)),
  });
  if (!can('tenant:manage'))
    return <Alert>Only tenant owners can change localization settings.</Alert>;
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Localization"
        description="Set the tenant locale and time zone used by Admin Studio dates and regional formatting."
      />
      {tenant.isLoading ? (
        <Loading />
      ) : tenant.isError ? (
        <Alert>{errorMessage(tenant.error)}</Alert>
      ) : (
        <Card className="p-6">
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              mutation.mutate();
            }}
          >
            {mutation.isError ? <Alert>{errorMessage(mutation.error)}</Alert> : null}
            {mutation.isSuccess ? <Alert tone="success">Localization settings saved.</Alert> : null}
            <FormField
              label="Locale"
              htmlFor="tenant-locale"
              error={errors.locale}
              hint="Use a BCP 47 locale such as en, en-GB, fr-FR or hi-IN."
            >
              <Input
                id="tenant-locale"
                required
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              />
            </FormField>
            <FormField
              label="Time zone"
              htmlFor="tenant-timezone"
              error={errors.timeZone}
              hint="Use an IANA name such as UTC, Asia/Kolkata or America/New_York."
            >
              <Input
                id="tenant-timezone"
                required
                value={timeZone}
                onChange={(event) => setTimeZone(event.target.value)}
              />
            </FormField>
            <p className="text-sm text-slate-600">Example: {preview}</p>
            <Button
              type="submit"
              loading={mutation.isPending}
              disabled={locale === tenant.data?.locale && timeZone === tenant.data?.timeZone}
            >
              Save localization
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
