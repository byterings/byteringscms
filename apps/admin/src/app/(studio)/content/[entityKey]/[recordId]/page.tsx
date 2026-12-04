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
import { formatTenantDateTime } from '@/lib/format';
import {
  keys,
  useEntityByKey,
  useRecord,
  useRecordRevisions,
  useRecordWorkflow,
} from '@/lib/queries';
import { useSession } from '@/lib/session';

export default function EditRecordPage() {
  const { entityKey, recordId } = useParams<{ entityKey: string; recordId: string }>();
  const entity = useEntityByKey(entityKey);
  const record = useRecord(entityKey, recordId);
  const queryClient = useQueryClient();
  const { can, session } = useSession();
  const [saved, setSaved] = useState(false);
  const [publishAt, setPublishAt] = useState('');
  const revisions = useRecordRevisions(entityKey, recordId);
  const workflow = useRecordWorkflow(entityKey, recordId, Boolean(entity.data?.approvalRequired));
  const refreshWorkflow = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.recordWorkflow(entityKey, recordId) }),
      queryClient.invalidateQueries({ queryKey: keys.records(entityKey) }),
    ]);
  };
  const workflowAction = useMutation({
    mutationFn: async (action: 'review' | 'approve' | 'reject') =>
      api.request(
        `/entities/${entityKey}/records/${recordId}/review${action === 'review' ? '' : `/${action}`}`,
        {
          method: 'POST',
          ...(action === 'approve' || action === 'reject' ? { body: {} } : {}),
        },
      ),
    onSuccess: refreshWorkflow,
  });
  const schedule = useMutation({
    mutationFn: () =>
      api.request(`/entities/${entityKey}/records/${recordId}/publish-schedule`, {
        method: 'POST',
        body: { publishAt: new Date(publishAt).toISOString() },
      }),
    onSuccess: async () => {
      setPublishAt('');
      await refreshWorkflow();
    },
  });
  const cancelSchedule = useMutation({
    mutationFn: () =>
      api.request(`/entities/${entityKey}/records/${recordId}/publish-schedule`, {
        method: 'DELETE',
      }),
    onSuccess: refreshWorkflow,
  });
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
    <div className="w-full max-w-screen-2xl">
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
            {formatTenantDateTime(
              record.data.updatedAt,
              session?.activeTenant?.locale,
              session?.activeTenant?.timeZone,
            )}
          </span>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="text-sm text-slate-500">
          {!record.data.publishedAt
            ? 'Unpublished content is only visible in the Admin Studio.'
            : hasUnpublishedChanges
              ? `Working changes are not public. Live since ${formatTenantDateTime(record.data.publishedAt, session?.activeTenant?.locale, session?.activeTenant?.timeZone)}.`
              : `Published ${formatTenantDateTime(record.data.publishedAt, session?.activeTenant?.locale, session?.activeTenant?.timeZone)}`}
        </span>
        {can('records:write') ? (
          <Button
            variant={publicationAction === 'unpublish' ? 'secondary' : 'primary'}
            disabled={
              publication.isPending ||
              Boolean(
                entity.data.approvalRequired &&
                (!workflow.data?.review ||
                  workflow.data.review.status !== 'approved' ||
                  workflow.data.review.decidedBy === session?.user.id),
              )
            }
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
      {entity.data.approvalRequired ? (
        <section className="mb-5 rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="font-semibold">Review and scheduling</h2>
          {workflow.isError ? <Alert>{errorMessage(workflow.error)}</Alert> : null}
          <p className="my-2 text-sm text-slate-600">
            Current version review: {workflow.data?.review?.status ?? 'not submitted'}
            {workflow.data?.review?.note ? ` · ${workflow.data.review.note}` : ''}
          </p>
          {can('records:write') && workflow.data?.review?.status !== 'approved' ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={workflowAction.isPending}
              onClick={() => workflowAction.mutate('review')}
            >
              Submit for review
            </Button>
          ) : null}
          {can('records:approve') &&
          workflow.data?.review?.status === 'pending' &&
          workflow.data.review.requestedBy !== session?.user.id ? (
            <span className="ml-2 inline-flex gap-2">
              <Button
                size="sm"
                disabled={workflowAction.isPending}
                onClick={() => workflowAction.mutate('approve')}
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={workflowAction.isPending}
                onClick={() => workflowAction.mutate('reject')}
              >
                Reject
              </Button>
            </span>
          ) : null}
          {workflow.data?.review?.status === 'approved' &&
          workflow.data.review.decidedBy === session?.user.id ? (
            <p className="mt-2 text-xs text-amber-700">
              A different admin or owner must publish content you approved.
            </p>
          ) : null}
          {workflow.data?.scheduledPublishAt ? (
            <div className="mt-3 flex items-center gap-3 text-sm">
              <span>
                Scheduled for{' '}
                {formatTenantDateTime(
                  workflow.data.scheduledPublishAt,
                  session?.activeTenant?.locale,
                  session?.activeTenant?.timeZone,
                )}
              </span>
              {can('records:write') ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={cancelSchedule.isPending}
                  onClick={() => cancelSchedule.mutate()}
                >
                  Cancel schedule
                </Button>
              ) : null}
            </div>
          ) : can('records:write') && workflow.data?.review?.status === 'approved' ? (
            <form
              className="mt-3 flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                schedule.mutate();
              }}
            >
              <label className="text-sm">
                Publish at
                <input
                  aria-label="Publish at"
                  className="ml-2 rounded border px-2 py-1"
                  type="datetime-local"
                  required
                  value={publishAt}
                  onChange={(event) => setPublishAt(event.target.value)}
                />
              </label>
              <Button size="sm" variant="secondary" loading={schedule.isPending}>
                Schedule publish
              </Button>
            </form>
          ) : null}
          {workflowAction.isError ? (
            <div className="mt-2">
              <Alert>{errorMessage(workflowAction.error)}</Alert>
            </div>
          ) : null}
          {schedule.isError ? (
            <div className="mt-2">
              <Alert>{errorMessage(schedule.error)}</Alert>
            </div>
          ) : null}
          {cancelSchedule.isError ? (
            <div className="mt-2">
              <Alert>{errorMessage(cancelSchedule.error)}</Alert>
            </div>
          ) : null}
        </section>
      ) : null}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)]">
        <div className="min-w-0">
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
        <aside aria-label="Record details" className="min-w-0 space-y-6">
          <section
            data-testid="record-revision-history"
            className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="text-lg font-semibold">Revision history</h2>
            <p className="mb-4 mt-1 text-sm text-slate-500">
              The latest {revisions.data?.meta.pageSize ?? 20} saved versions are shown.
            </p>
            {revisions.isError ? <Alert>{errorMessage(revisions.error)}</Alert> : null}
            {restore.isError ? <Alert>{errorMessage(restore.error)}</Alert> : null}
            {revisions.isLoading ? (
              <Loading />
            ) : (
              <ol className="space-y-3">
                {revisions.data?.data.map((revision) => (
                  <li key={revision.id} className="rounded-lg border border-slate-200 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-medium">
                          Version {revision.version} · {revision.action}
                        </p>
                        <p className="text-sm text-slate-500">
                          {formatTenantDateTime(
                            revision.createdAt,
                            session?.activeTenant?.locale,
                            session?.activeTenant?.timeZone,
                          )}
                        </p>
                      </div>
                      {can('records:write') && revision.version !== record.data.version ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={restore.isPending}
                          onClick={() =>
                            window.confirm(
                              `Restore version ${revision.version} as a new version?`,
                            ) && restore.mutate(revision.version)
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
          <section
            data-testid="record-api-response"
            className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="text-lg font-semibold">API response</h2>
            <p className="mb-3 mt-1 text-sm text-slate-500">
              Current record returned by the read endpoint.
            </p>
            <code className="mb-2 block break-all text-xs text-slate-600">
              GET /api/v1/entities/{entityKey}/records/{recordId}
            </code>
            <pre
              aria-label="API response JSON"
              className="max-h-[32rem] overflow-auto rounded bg-slate-50 p-3 text-xs"
            >
              {JSON.stringify({ data: record.data }, null, 2)}
            </pre>
          </section>
        </aside>
      </div>
    </div>
  );
}
