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
import { keys, useEntityByKey, useRecord, useRecordRevisions } from '@/lib/queries';
import { useSession } from '@/lib/session';

export default function EditRecordPage() {
  const { entityKey, recordId } = useParams<{ entityKey: string; recordId: string }>();
  const entity = useEntityByKey(entityKey);
  const record = useRecord(entityKey, recordId);
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [saved, setSaved] = useState(false);
  const revisions = useRecordRevisions(entityKey, recordId);
  const restore = useMutation({
    mutationFn: async (version: number) =>
      (
        await api.request<{ data: RecordItem }>(
          `/entities/${entityKey}/records/${recordId}/revisions/${version}/restore`,
          { method: 'POST' },
        )
      ).data,
    onSuccess: async (updated) => {
      queryClient.setQueryData(keys.record(entityKey, recordId), updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.recordRevisions(entityKey, recordId) }),
        queryClient.invalidateQueries({ queryKey: keys.records(entityKey) }),
      ]);
    },
  });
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
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.records(entityKey) }),
        queryClient.invalidateQueries({ queryKey: keys.recordRevisions(entityKey, recordId) }),
      ]);
    },
  });

  if (entity.isLoading || record.isLoading) return <Loading />;
  if (!entity.data) return <Alert>Entity not found.</Alert>;
  if (record.isError || !record.data) return <Alert>{errorMessage(record.error)}</Alert>;

  const hasUnpublishedChanges = record.data.hasUnpublishedChanges === true;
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
      <section className="mt-8 border-t border-slate-200 pt-6">
        <h2 className="text-lg font-semibold">Revision history</h2>
        <p className="mb-4 text-sm text-slate-500">
          The latest {revisions.data?.meta.pageSize ?? 20} saved versions are shown.
        </p>
        {revisions.isError ? <Alert>{errorMessage(revisions.error)}</Alert> : null}
        {restore.isError ? <Alert>{errorMessage(restore.error)}</Alert> : null}
        {revisions.isLoading ? (
          <Loading />
        ) : (
          <ol className="space-y-3">
            {revisions.data?.data.map((revision) => (
              <li key={revision.id} className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-medium">
                      Version {revision.version} · {revision.action}
                    </p>
                    <p className="text-sm text-slate-500">
                      {new Date(revision.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {can('records:write') && revision.version !== record.data.version ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={restore.isPending}
                      onClick={() =>
                        window.confirm(`Restore version ${revision.version} as a new version?`) &&
                        restore.mutate(revision.version)
                      }
                    >
                      Restore this version
                    </Button>
                  ) : null}
                </div>
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-brand-700">View saved values</summary>
                  <pre className="mt-2 max-h-72 overflow-auto rounded bg-slate-50 p-3 text-xs">
                    {JSON.stringify(revision.data, null, 2)}
                  </pre>
                </details>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
