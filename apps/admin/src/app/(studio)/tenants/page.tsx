'use client';

import type { Tenant } from '@byterings-dev/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Building2, Plus, SwitchCamera } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  FormField,
  Input,
  Loading,
  PageHeader,
  Table,
  Td,
  Th,
} from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage, fieldErrors } from '@/lib/errors';
import { useSession } from '@/lib/session';

const tenantsKey = ['platform-tenants'] as const;

function tenantSlug(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/g, '');
}

function CreateTenantDialog({ ownerEmail, onClose }: { ownerEmail: string; onClose: () => void }) {
  const router = useRouter();
  const { switchTenant } = useSession();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: async () =>
      (
        await api.request<{ data: Tenant }>('/platform/tenants', {
          method: 'POST',
          body: { name, slug, owner: { email: ownerEmail } },
        })
      ).data,
    onSuccess: async (tenant) => {
      await switchTenant(tenant.id);
      router.replace('/dashboard');
    },
    onError: (error) => setErrors(fieldErrors(error)),
  });

  return (
    <Dialog open onClose={onClose} title="Create tenant">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          setErrors({});
          mutation.mutate();
        }}
      >
        {mutation.isError ? <Alert>{errorMessage(mutation.error)}</Alert> : null}
        <FormField label="Tenant name" htmlFor="tenant-name" required error={errors.name}>
          <Input
            id="tenant-name"
            autoFocus
            maxLength={120}
            required
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (!slugEdited) setSlug(tenantSlug(event.target.value));
            }}
          />
        </FormField>
        <FormField
          label="Tenant slug"
          htmlFor="tenant-slug"
          required
          hint="Used in URLs and must be unique. Use lowercase letters, numbers, and hyphens."
          error={errors.slug}
        >
          <Input
            id="tenant-slug"
            maxLength={63}
            minLength={2}
            pattern="[a-z0-9](?:[a-z0-9-]*[a-z0-9])?"
            required
            value={slug}
            onChange={(event) => {
              setSlug(event.target.value);
              setSlugEdited(true);
            }}
          />
        </FormField>
        <p className="text-xs text-slate-500">
          Your current platform administrator account ({ownerEmail}) will own this tenant.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending}>
            <Plus className="h-4 w-4" /> Create tenant
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default function TenantsPage() {
  const router = useRouter();
  const { session, switchTenant } = useSession();
  const allowed = session?.user.isPlatformAdmin && session.tenancyMode === 'multi';
  const [creating, setCreating] = useState(false);
  const tenants = useQuery({
    queryKey: tenantsKey,
    enabled: !!allowed,
    queryFn: async () => (await api.request<{ data: Tenant[] }>('/platform/tenants')).data,
  });

  if (!allowed) {
    return (
      <>
        <PageHeader title="Tenants" />
        <Alert>Tenant management requires a platform administrator in multi-tenant mode.</Alert>
      </>
    );
  }

  const memberships = new Set(session.memberships.map((membership) => membership.tenantId));

  return (
    <>
      <PageHeader
        title="Tenants"
        description="Manage the organizations hosted by this CMS instance."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> Add tenant
          </Button>
        }
      />
      <p className="mb-4 text-sm text-slate-600">
        New tenants are owned by your current platform administrator account. You’ll switch to the
        new tenant after it is created.
      </p>
      {tenants.isLoading ? (
        <Loading />
      ) : tenants.isError ? (
        <Alert>{errorMessage(tenants.error)}</Alert>
      ) : tenants.data === undefined || tenants.data.length === 0 ? (
        <Alert tone="info">No tenants were found.</Alert>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Tenant</Th>
              <Th>Slug</Th>
              <Th>Status</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {tenants.data.map((tenant) => {
              const isCurrent = tenant.id === session.activeTenant?.id;
              const canSwitch = memberships.has(tenant.id) && tenant.status === 'active';
              return (
                <tr key={tenant.id}>
                  <Td className="font-medium">
                    <span className="inline-flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-slate-400" /> {tenant.name}
                    </span>
                  </Td>
                  <Td className="font-mono text-xs">{tenant.slug}</Td>
                  <Td>
                    <Badge tone={tenant.status === 'active' ? 'green' : 'amber'}>
                      {tenant.status}
                    </Badge>
                  </Td>
                  <Td className="text-right">
                    {isCurrent ? (
                      <span className="text-xs text-slate-500">Current tenant</span>
                    ) : canSwitch ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={async () => {
                          await switchTenant(tenant.id);
                          router.push('/dashboard');
                        }}
                      >
                        <SwitchCamera className="h-3.5 w-3.5" /> Switch
                      </Button>
                    ) : (
                      <span className="text-xs text-slate-400">No membership</span>
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      {creating && session ? (
        <CreateTenantDialog ownerEmail={session.user.email} onClose={() => setCreating(false)} />
      ) : null}
    </>
  );
}
