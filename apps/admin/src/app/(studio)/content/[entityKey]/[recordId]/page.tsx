'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import type { RecordItem } from '@byterings-dev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RecordForm } from '@/components/record-form';
import { Alert, Button, Loading, PageHeader } from '@/components/ui';
import { api } from '@/lib/api-client';
import { errorMessage } from '@/lib/errors';
import { keys, useEntityByKey, useRecord } from '@/lib/queries';
import { useSession } from '@/lib/session';

export default function EditRecordPage() {
  const { entityKey, recordId } = useParams<{ entityKey: string; recordId: string }>();
  const entity = useEntityByKey(entityKey);
  const record = useRecord(entityKey, recordId);
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [saved, setSaved] = useState(false);
  const publication = useMutation({
    mutationFn: async (action: 'publish' | 'unpublish') =>
      (
        await api.request<{ data: RecordItem }>(
          `/entities/${entityKey}/records/${recordId}/${action}`,
          { method: 'POST' },
        )
      ).data,
    onSuccess: async (updated) => {
      queryClient.setQueryData(keys.record(entityKey, recordId), updated);
      await queryClient.invalidateQueries({ queryKey: keys.records(entityKey) });
    },
  });

  if (entity.isLoading || record.isLoading) return <Loading />;
  if (!entity.data) return <Alert>Entity not found.</Alert>;
  if (record.isError || !record.data) return <Alert>{errorMessage(record.error)}</Alert>;

  const hasUnpublishedChanges =
    record.data.publishedAt != null &&
    record.data.publishedVersion != null &&
    record.data.publishedVersion < record.data.version;
  const publicationAction =
    !record.data.publishedAt || hasUnpublishedChanges ? 'publish' : 'unpublish';
  const publicationLabel = hasUnpublishedChanges
    ? 'Republish'
    : record.data.publishedAt
      ? 'Unpublish'
      : 'Publish';
  const title = entity.data.titleField ? record.data.data[entity.data.titleField] : null;
  return (
    <div className="max-w-3xl">
      <p className="mb-2 text-sm">
        <Link href={`/content/${entityKey}`} className="text-brand-600 hover:underline">
          {entity.data.pluralName}
        </Link>{' '}
        / {title ? String(title) : record.data.id}
      </p>
      <PageHeader
        title={title ? String(title) : `${entity.data.name} record`}
        description={
          <span className="font-mono text-xs">
            {record.data.id} · version {record.data.version} · updated{' '}
            {new Date(record.data.updatedAt).toLocaleString()}
          </span>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="text-sm text-slate-500">
          {!record.data.publishedAt
            ? 'Unpublished content is only visible in the Admin Studio.'
            : hasUnpublishedChanges
              ? `Working changes are not public. Live since ${new Date(record.data.publishedAt).toLocaleString()}.`
              : `Published ${new Date(record.data.publishedAt).toLocaleString()}`}
        </span>
        {can('records:write') ? (
          <Button
            variant={publicationAction === 'unpublish' ? 'secondary' : 'primary'}
            disabled={publication.isPending}
            onClick={() => publication.mutate(publicationAction)}
          >
            {publication.isPending ? 'Saving…' : publicationLabel}
          </Button>
        ) : null}
      </div>
      {publication.isError ? (
        <div className="mb-4">
          <Alert>{errorMessage(publication.error)}</Alert>
        </div>
      ) : null}
      {saved ? (
        <div className="mb-4">
          <Alert tone="success">Saved.</Alert>
        </div>
      ) : null}
      <RecordForm
        key={`${record.data.id}-${record.data.version}`}
        entity={entity.data}
        record={record.data}
        onSaved={() => setSaved(true)}
      />
    </div>
  );
}
