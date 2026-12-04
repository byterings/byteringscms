'use client';

import { PERMISSIONS, type CustomRole } from '@byterings-dev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Dialog,
  FormField,
  Input,
  Loading,
  PageHeader,
  Select,
} from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage } from '@/lib/errors';
import { useSession } from '@/lib/session';

const grantablePermissions = PERMISSIONS.filter(
  (permission) => permission !== 'tenant:manage' && permission !== 'roles:manage',
);

function RoleDialog({ role, onClose }: { role: CustomRole | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(role?.name ?? '');
  const [key, setKey] = useState(role?.key ?? '');
  const [baseRole, setBaseRole] = useState(role?.baseRole ?? 'viewer');
  const [permissions, setPermissions] = useState<string[]>(role?.permissions ?? []);
  const mutation = useMutation({
    mutationFn: () =>
      role
        ? api.request(`/admin/roles/${role.id}`, { method: 'PATCH', body: { name, permissions } })
        : api.request('/admin/roles', {
            method: 'POST',
            body: { name, key, baseRole, permissions },
          }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['custom-roles'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} title={role ? 'Edit custom role' : 'Create custom role'} wide>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate();
        }}
      >
        {mutation.isError ? <Alert>{errorMessage(mutation.error)}</Alert> : null}
        <FormField label="Name" htmlFor="role-name" required>
          <Input
            id="role-name"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
        {!role ? (
          <FormField
            label="Key"
            htmlFor="role-key"
            hint="Stable identifier; lowercase letters, digits, hyphens or underscores."
            required
          >
            <Input
              id="role-key"
              required
              pattern="[a-z][a-z0-9_-]{1,62}"
              value={key}
              onChange={(event) => setKey(event.target.value)}
            />
          </FormField>
        ) : null}
        {!role ? (
          <FormField label="Field access baseline" htmlFor="role-base">
            <Select
              id="role-base"
              value={baseRole}
              onChange={(event) => setBaseRole(event.target.value as typeof baseRole)}
            >
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
              <option value="admin">Admin</option>
            </Select>
          </FormField>
        ) : null}
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-semibold">Allowed actions</legend>
          {grantablePermissions.map((permission) => (
            <Checkbox
              key={permission}
              label={permission}
              checked={permissions.includes(permission)}
              onChange={(event) =>
                setPermissions((current) =>
                  event.target.checked
                    ? [...current, permission]
                    : current.filter((item) => item !== permission),
                )
              }
            />
          ))}
        </fieldset>
        <p className="text-xs text-slate-500">
          Custom roles cannot manage tenant ownership or create other custom roles. Field access
          still follows the selected baseline role.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending}>
            {role ? 'Save role' : 'Create role'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default function RolesPage() {
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [dialog, setDialog] = useState<CustomRole | null | false>(false);
  const roles = useQuery({
    queryKey: ['custom-roles'],
    queryFn: async () => (await api.request<{ data: CustomRole[] }>('/admin/roles')).data,
    enabled: can('roles:manage'),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.request(`/admin/roles/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['custom-roles'] }),
  });
  if (!can('roles:manage')) return <Alert>Only tenant owners can manage custom roles.</Alert>;
  return (
    <>
      <PageHeader
        title="Custom roles"
        description="Define tenant-scoped permission bundles and assign them from Members."
        actions={
          <Button onClick={() => setDialog(null)}>
            <Plus className="h-4 w-4" /> New role
          </Button>
        }
      />
      {roles.isLoading ? (
        <Loading />
      ) : roles.isError ? (
        <Alert>{errorMessage(roles.error)}</Alert>
      ) : roles.data?.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {roles.data.map((role) => (
            <Card key={role.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">{role.name}</h2>
                  <p className="font-mono text-xs text-slate-500">
                    {role.key} · {role.baseRole} baseline · {role.membersCount} member(s)
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete ${role.name}`}
                  disabled={role.membersCount > 0 || remove.isPending}
                  onClick={() =>
                    window.confirm(`Delete the ${role.name} role?`) && remove.mutate(role.id)
                  }
                >
                  <Trash2 className="h-4 w-4 text-red-600" />
                </Button>
              </div>
              <p className="mt-3 text-sm text-slate-600">
                {role.permissions.length ? role.permissions.join(', ') : 'No permissions'}
              </p>
              <Button
                className="mt-4"
                variant="secondary"
                size="sm"
                onClick={() => setDialog(role)}
              >
                Edit role
              </Button>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="p-6 text-sm text-slate-500">No custom roles have been created.</Card>
      )}
      {remove.isError ? (
        <div className="mt-4">
          <Alert>{errorMessage(remove.error)}</Alert>
        </div>
      ) : null}
      {dialog !== false ? <RoleDialog role={dialog} onClose={() => setDialog(false)} /> : null}
    </>
  );
}
