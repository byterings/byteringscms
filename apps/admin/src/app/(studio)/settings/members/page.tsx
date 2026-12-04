'use client';

import {
  ROLES,
  type Member,
  type MemberInvitation,
  type CustomRole,
  type Role,
  type Tenant,
} from '@byterings-dev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  FormField,
  Input,
  Loading,
  PageHeader,
  Select,
  Table,
  Td,
  Th,
} from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage, fieldErrors } from '@/lib/errors';
import { formatTenantDateTime } from '@/lib/format';
import { keys } from '@/lib/queries';
import { useSession } from '@/lib/session';

function MoveMemberDialog({
  member,
  currentTenantId,
  onClose,
}: {
  member: Member;
  currentTenantId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [targetTenantId, setTargetTenantId] = useState('');
  const [removeFromSource, setRemoveFromSource] = useState(false);
  const owned = useQuery({
    queryKey: ['owned-tenants'],
    queryFn: async () => (await api.request<{ data: Tenant[] }>('/tenant/owned')).data,
  });
  const targets = (owned.data ?? []).filter((tenant) => tenant.id !== currentTenantId);
  const mutation = useMutation({
    mutationFn: () =>
      api.request(`/tenant/members/${member.id}/move`, {
        method: 'POST',
        body: { targetTenantId, removeFromSource },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.members });
      await queryClient.invalidateQueries({ queryKey: ['session'] });
      onClose();
    },
  });

  return (
    <Dialog open onClose={onClose} title={`Manage ${member.email} access`}>
      {owned.isLoading ? (
        <Loading />
      ) : owned.isError ? (
        <Alert>{errorMessage(owned.error)}</Alert>
      ) : targets.length === 0 ? (
        <Alert tone="info">You need to own another active tenant before moving access.</Alert>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate();
          }}
        >
          {mutation.isError ? <Alert>{errorMessage(mutation.error)}</Alert> : null}
          <FormField label="Destination tenant" htmlFor="move-member-target" required>
            <Select
              id="move-member-target"
              required
              value={targetTenantId}
              onChange={(event) => setTargetTenantId(event.target.value)}
            >
              <option value="">Choose a tenant</option>
              {targets.map((tenant) => (
                <option key={tenant.id} value={tenant.id}>
                  {tenant.name}
                </option>
              ))}
            </Select>
          </FormField>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={removeFromSource}
              onChange={(event) => setRemoveFromSource(event.target.checked)}
              className="mt-0.5"
            />
            Remove access from the current tenant after adding the destination access.
          </label>
          <p className="text-xs text-slate-500">
            The member keeps the same role in the destination tenant. If access is removed here,
            existing records and ownership data stay in the source tenant.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={mutation.isPending} disabled={!targetTenantId}>
              Apply access change
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function AddMemberDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('editor');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: () =>
      api.request('/admin/members', {
        method: 'POST',
        body: { email, role, name: name || undefined, password: password || undefined },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.members });
      onClose();
    },
    onError: (e) => setErrors(fieldErrors(e)),
  });
  return (
    <Dialog open onClose={onClose} title="Add member">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setErrors({});
          mutation.mutate();
        }}
      >
        {mutation.isError ? <Alert>{errorMessage(mutation.error)}</Alert> : null}
        <FormField label="Email" htmlFor="m-email" required error={errors.email}>
          <Input
            id="m-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </FormField>
        <FormField label="Role" htmlFor="m-role">
          <Select id="m-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </FormField>
        <p className="text-xs text-slate-500">
          For a new user, also set a name and an initial password (min. 12 characters).
        </p>
        <FormField label="Name" htmlFor="m-name" error={errors.name}>
          <Input id="m-name" value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label="Initial password" htmlFor="m-password" error={errors.password}>
          <Input
            id="m-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </FormField>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending}>
            Add member
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function InviteMemberDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('editor');
  const mutation = useMutation({
    mutationFn: () =>
      api.request<{ data: MemberInvitation }>('/admin/members/invitations', {
        method: 'POST',
        body: { email, role },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.invitations });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} title="Invite member">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate();
        }}
      >
        {mutation.isError ? <Alert>{errorMessage(mutation.error)}</Alert> : null}
        <p className="text-sm text-slate-600">
          We will email a single-use invitation link that expires in 7 days. New members choose
          their name and password when accepting.
        </p>
        <FormField label="Email" htmlFor="invite-email" required>
          <Input
            id="invite-email"
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </FormField>
        <FormField label="Role" htmlFor="invite-role">
          <Select
            id="invite-role"
            value={role}
            onChange={(event) => setRole(event.target.value as Role)}
          >
            {ROLES.filter((candidate) => candidate !== 'owner').map((candidate) => (
              <option key={candidate} value={candidate}>
                {candidate}
              </option>
            ))}
          </Select>
        </FormField>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending}>
            Send invitation
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default function MembersPage() {
  const queryClient = useQueryClient();
  const { session, can } = useSession();
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [moving, setMoving] = useState<Member | null>(null);
  const [error, setError] = useState<string | null>(null);
  const members = useQuery({
    queryKey: keys.members,
    queryFn: async () => (await api.request<{ data: Member[] }>('/admin/members')).data,
  });
  const invitations = useQuery({
    queryKey: keys.invitations,
    queryFn: async () =>
      (await api.request<{ data: MemberInvitation[] }>('/admin/members/invitations')).data,
  });
  const customRoles = useQuery({
    queryKey: keys.customRoles,
    enabled: can('roles:manage'),
    queryFn: async () => (await api.request<{ data: CustomRole[] }>('/admin/roles')).data,
  });
  const update = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) =>
      api.request(`/admin/members/${id}`, { method: 'PATCH', body: { role } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.members }),
    onError: (e) => setError(errorMessage(e)),
  });
  const assignCustomRole = useMutation({
    mutationFn: ({ id, customRoleId }: { id: string; customRoleId: string | null }) =>
      api.request(`/admin/members/${id}/custom-role`, { method: 'PATCH', body: { customRoleId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.members }),
    onError: (e) => setError(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.request(`/admin/members/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.members }),
    onError: (e) => setError(errorMessage(e)),
  });
  const revokeInvitation = useMutation({
    mutationFn: (id: string) =>
      api.request(`/admin/members/invitations/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.invitations }),
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <>
      <PageHeader
        title="Members"
        description="Roles apply only to this tenant. Admins can manage its content and members; only owners can grant owner access or change tenant settings."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setInviting(true)}>
              <Plus className="h-4 w-4" /> Invite by email
            </Button>
            <Button onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" /> Add member
            </Button>
          </div>
        }
      />
      {error ? (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      ) : null}
      {members.isLoading ? (
        <Loading />
      ) : members.isError ? (
        <Alert>{errorMessage(members.error)}</Alert>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Email</Th>
              <Th>Role</Th>
              <Th>Tenant access</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {members.data!.map((m) => (
              <tr key={m.id}>
                <Td className="font-medium">{m.name}</Td>
                <Td>{m.email}</Td>
                <Td>
                  <Select
                    aria-label={`Role of ${m.email}`}
                    className="w-32 py-1"
                    value={m.role}
                    disabled={m.userId === session?.user.id}
                    onChange={(e) => {
                      setError(null);
                      update.mutate({ id: m.id, role: e.target.value as Role });
                    }}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </Select>
                  {can('roles:manage') ? (
                    <Select
                      aria-label={`Custom role of ${m.email}`}
                      className="mt-1 w-36 py-1"
                      value={m.customRoleId ?? ''}
                      disabled={m.userId === session?.user.id || customRoles.isLoading}
                      onChange={(event) =>
                        assignCustomRole.mutate({
                          id: m.id,
                          customRoleId: event.target.value || null,
                        })
                      }
                    >
                      <option value="">Built-in role</option>
                      {customRoles.data?.map((role) => (
                        <option key={role.id} value={role.id}>
                          {role.name}
                        </option>
                      ))}
                    </Select>
                  ) : m.customRoleName ? (
                    <p className="text-xs text-slate-500">Custom: {m.customRoleName}</p>
                  ) : null}
                </Td>
                <Td>
                  {can('tenant:manage') && m.userId !== session?.user.id ? (
                    <Button variant="secondary" size="sm" onClick={() => setMoving(m)}>
                      <ArrowRightLeft className="h-3.5 w-3.5" /> Manage
                    </Button>
                  ) : null}
                </Td>
                <Td className="text-right">
                  {m.userId !== session?.user.id ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${m.email}`}
                      onClick={() => {
                        if (window.confirm(`Remove ${m.email} from this workspace?`)) {
                          setError(null);
                          remove.mutate(m.id);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-600" />
                    </Button>
                  ) : null}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <section className="mt-8 space-y-3">
        <h2 className="text-lg font-semibold">Pending invitations</h2>
        {invitations.isLoading ? (
          <Loading />
        ) : invitations.isError ? (
          <Alert>{errorMessage(invitations.error)}</Alert>
        ) : invitations.data?.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Email</Th>
                <Th>Role</Th>
                <Th>Expires</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invitations.data.map((invite) => (
                <tr key={invite.id}>
                  <Td className="font-medium">{invite.email}</Td>
                  <Td>{invite.role}</Td>
                  <Td>
                    {formatTenantDateTime(
                      invite.expiresAt,
                      session?.activeTenant?.locale,
                      session?.activeTenant?.timeZone,
                    )}
                  </Td>
                  <Td className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Revoke invitation for ${invite.email}`}
                      onClick={() => revokeInvitation.mutate(invite.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-600" />
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <p className="text-sm text-slate-500">No pending invitations.</p>
        )}
      </section>
      {adding ? <AddMemberDialog onClose={() => setAdding(false)} /> : null}
      {inviting ? <InviteMemberDialog onClose={() => setInviting(false)} /> : null}
      {moving && session?.activeTenant ? (
        <MoveMemberDialog
          member={moving}
          currentTenantId={session.activeTenant.id}
          onClose={() => setMoving(null)}
        />
      ) : null}
    </>
  );
}
