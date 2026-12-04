'use client';

import type { ConfigDocument, ConfigPlan, Member, Tenant } from '@byterings-dev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, Button, Card, Loading, PageHeader } from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage } from '@/lib/errors';
import { useSession } from '@/lib/session';

type DistributionPreview = {
  tenantId: string;
  tenantName: string;
  plan: ConfigPlan;
};

export default function TenantAdministrationPage() {
  const queryClient = useQueryClient();
  const { session, can } = useSession();
  const allowed = can('tenant:manage');
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [document, setDocument] = useState<ConfigDocument | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const owned = useQuery({
    queryKey: ['owned-tenants'],
    enabled: allowed,
    queryFn: async () => (await api.request<{ data: Tenant[] }>('/tenant/owned')).data,
  });
  const sourceMembers = useQuery({
    queryKey: ['members'],
    enabled: allowed,
    queryFn: async () => (await api.request<{ data: Member[] }>('/admin/members')).data,
  });
  const preview = useMutation({
    mutationFn: async (sourceDocument: ConfigDocument) => {
      return (
        await api.request<{ data: DistributionPreview[] }>('/admin/config/distribute/preview', {
          method: 'POST',
          body: { targetTenantIds: selected, document: sourceDocument },
        })
      ).data;
    },
  });
  const apply = useMutation({
    mutationFn: async () => {
      if (!document) throw new Error('Load the current schema before applying.');
      return (
        await api.request<{ data: DistributionPreview[] }>('/admin/config/distribute/apply', {
          method: 'POST',
          body: { targetTenantIds: selected, document, confirm: true },
        })
      ).data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['entities'] });
    },
  });
  const importMembers = useMutation({
    mutationFn: async () =>
      (
        await api.request<{
          data: {
            targets: Array<{
              tenantId: string;
              tenantName: string;
              imported: number;
              skipped: number;
            }>;
            imported: number;
            skipped: number;
          };
        }>('/tenant/access/import', {
          method: 'POST',
          body: { targetTenantIds: selected, memberIds: selectedMembers },
        })
      ).data,
  });

  if (!allowed) {
    return (
      <>
        <PageHeader title="Tenant administration" />
        <Alert>Only a tenant owner can manage access and distribute configuration.</Alert>
      </>
    );
  }

  const destinations = (owned.data ?? []).filter(
    (tenant) => tenant.id !== session?.activeTenant?.id,
  );
  const hasConflicts = (preview.data ?? []).some((item) => item.plan.conflicts.length > 0);
  const toggleTenant = (id: string) => {
    setSelected((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
    preview.reset();
    apply.reset();
  };

  return (
    <>
      <PageHeader
        title="Tenant administration"
        description="Manage tenant access from Members and safely distribute schema to tenants you own."
      />
      {owned.isLoading ? (
        <Loading />
      ) : owned.isError ? (
        <Alert>{errorMessage(owned.error)}</Alert>
      ) : destinations.length === 0 ? (
        <Alert tone="info">
          This account owns only the current tenant. Own another tenant to enable cross-tenant
          tools.
        </Alert>
      ) : (
        <div className="max-w-3xl space-y-5">
          <Card className="space-y-4 p-5">
            <div>
              <h2 className="font-semibold">Copy schema to owned tenants</h2>
              <p className="mt-1 text-sm text-slate-600">
                Copies entities, fields, validation, permissions, and display settings. It does not
                copy records or media. Existing fields are updated; extra destination fields and
                entities are preserved.
              </p>
            </div>
            <div className="space-y-2">
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSelected((current) =>
                      current.length === destinations.length
                        ? []
                        : destinations.map((tenant) => tenant.id),
                    );
                    preview.reset();
                    apply.reset();
                  }}
                >
                  {selected.length === destinations.length
                    ? 'Clear selection'
                    : 'Select all owned tenants'}
                </Button>
              </div>
              {destinations.map((tenant) => (
                <label key={tenant.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selected.includes(tenant.id)}
                    onChange={() => toggleTenant(tenant.id)}
                  />
                  <span>{tenant.name}</span>
                  <span className="font-mono text-xs text-slate-500">{tenant.slug}</span>
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                loading={preview.isPending}
                onClick={async () => {
                  try {
                    setLoadError(null);
                    const result = (
                      await api.request<{ data: ConfigDocument }>('/admin/config/export')
                    ).data;
                    setDocument(result);
                    apply.reset();
                    preview.mutate(result);
                  } catch (error) {
                    preview.reset();
                    setLoadError(errorMessage(error));
                  }
                }}
                disabled={selected.length === 0}
              >
                Preview schema changes
              </Button>
              {preview.data && !hasConflicts ? (
                <Button
                  loading={apply.isPending}
                  disabled={selected.length === 0}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Apply the schema changes to ${preview.data!.length} tenant(s)? Existing records will be kept.`,
                      )
                    ) {
                      apply.mutate();
                    }
                  }}
                >
                  Apply to selected tenants
                </Button>
              ) : null}
            </div>
            {loadError ? <Alert>{loadError}</Alert> : null}
            {preview.isError ? <Alert>{errorMessage(preview.error)}</Alert> : null}
            {apply.isError ? <Alert>{errorMessage(apply.error)}</Alert> : null}
            {apply.isSuccess ? (
              <Alert tone="success">Schema changes were applied to the selected tenants.</Alert>
            ) : null}
          </Card>
          {(apply.data ?? preview.data)?.map(({ tenantId, tenantName, plan }) => (
            <Card key={tenantId} className="p-5">
              <h3 className="font-medium">{tenantName}</h3>
              {plan.conflicts.length > 0 ? (
                <div className="mt-3 space-y-2">
                  <Alert>Resolve these conflicts in the destination before applying.</Alert>
                  {plan.conflicts.map((conflict, index) => (
                    <p
                      key={`${conflict.entity}-${conflict.field ?? ''}-${index}`}
                      className="text-sm text-red-700"
                    >
                      {conflict.entity}
                      {conflict.field ? `.${conflict.field}` : ''}: {conflict.message}
                    </p>
                  ))}
                </div>
              ) : plan.changes.length === 0 ? (
                <p className="mt-2 text-sm text-slate-600">Already matches the source schema.</p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm text-slate-600">
                  {plan.changes.map((change, index) => (
                    <li key={`${change.action}-${change.entity}-${change.field ?? ''}-${index}`}>
                      {change.action}: {change.entity}
                      {change.field ? `.${change.field}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
          <Card className="space-y-4 p-5">
            <div>
              <h2 className="font-semibold">Copy member access</h2>
              <p className="mt-1 text-sm text-slate-600">
                Selected members are added to every selected tenant with the same role. Their
                current-tenant access stays in place. Members who already belong to a destination
                are skipped. Selecting an owner also grants that person owner access there.
              </p>
            </div>
            {sourceMembers.isLoading ? (
              <Loading />
            ) : sourceMembers.isError ? (
              <Alert>{errorMessage(sourceMembers.error)}</Alert>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto">
                {sourceMembers.data
                  ?.filter((member) => member.userId !== session?.user.id)
                  .map((member) => (
                    <label key={member.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={selectedMembers.includes(member.id)}
                        onChange={() => {
                          setSelectedMembers((current) =>
                            current.includes(member.id)
                              ? current.filter((id) => id !== member.id)
                              : [...current, member.id],
                          );
                          importMembers.reset();
                        }}
                      />
                      <span>{member.name}</span>
                      <span className="text-slate-500">{member.email}</span>
                      <span className="ml-auto text-xs capitalize text-slate-500">
                        {member.role}
                      </span>
                    </label>
                  ))}
              </div>
            )}
            <Button
              loading={importMembers.isPending}
              disabled={selected.length === 0 || selectedMembers.length === 0}
              onClick={() => {
                const ownersSelected = sourceMembers.data?.some(
                  (member) => selectedMembers.includes(member.id) && member.role === 'owner',
                );
                const ownerNotice = ownersSelected
                  ? ' Selected owners will become owners of each destination tenant.'
                  : '';
                if (
                  window.confirm(
                    `Copy ${selectedMembers.length} member(s) to ${selected.length} tenant(s)?${ownerNotice}`,
                  )
                ) {
                  importMembers.mutate();
                }
              }}
            >
              Copy selected members
            </Button>
            {importMembers.isError ? <Alert>{errorMessage(importMembers.error)}</Alert> : null}
            {importMembers.isSuccess ? (
              <Alert tone="success">
                Added {importMembers.data.imported} member access grant(s); skipped{' '}
                {importMembers.data.skipped} existing grant(s).
              </Alert>
            ) : null}
          </Card>
        </div>
      )}
    </>
  );
}
