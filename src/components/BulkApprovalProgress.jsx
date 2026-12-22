// src/components/BulkApprovalProgress.jsx
//
// Progress of a bulk "approve all / approve selected" run. The approving
// itself happens in the scheduler (jobs/productBulkApprovalDrain.js), and
// its progress lives in the database, so this card shows the same thing
// after a reload, after closing the tab, or on another device. It stays
// until someone closes the finished run's summary.

import { useState } from "react";
import toast from "react-hot-toast";
import { ACTIVE_BULK_STATUSES, cancelBulkApproval, dismissBulkApproval } from "../api/productImports";
import { formatDateTime } from "../lib/format";

function formatEta(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const mins = Math.ceil(ms / 60000);
  if (mins < 60) return `about ${mins} min left`;
  const h = Math.floor(mins / 60);
  return `about ${h}h ${mins % 60}m left`;
}

const HEADLINE = {
  QUEUED: (j) => `Starting approval of ${j.totalCount} product${j.totalCount === 1 ? "" : "s"}…`,
  RUNNING: (j) =>
    j.cancelRequested
      ? "Stopping after the current product…"
      : `Approving and publishing ${j.totalCount} product${j.totalCount === 1 ? "" : "s"}`,
  DONE: () => "Bulk approval finished",
  CANCELLED: () => "Bulk approval stopped",
  FAILED: () => "Bulk approval stopped with an error",
};

// polledAt: when `job` was fetched — used for the time-left estimate.
export default function BulkApprovalProgress({ job, polledAt, onChanged, onOpenDraft }) {
  const [busy, setBusy] = useState(false);
  const [showIssues, setShowIssues] = useState(false);

  if (!job) return null;
  const active = ACTIVE_BULK_STATUSES.includes(job.status);
  const pct = job.totalCount ? Math.round((job.processedCount / job.totalCount) * 100) : 0;
  const elapsed = job.startedAt && polledAt ? polledAt - new Date(job.startedAt).getTime() : 0;
  const eta =
    job.status === "RUNNING" && job.processedCount > 0 && !job.cancelRequested
      ? formatEta((elapsed / job.processedCount) * (job.totalCount - job.processedCount))
      : null;
  const issues = job.failures || [];

  const run = async (fn, okMessage) => {
    setBusy(true);
    try {
      await fn(job.id);
      if (okMessage) toast.success(okMessage);
      onChanged();
    } catch (err) {
      toast.error(err.response?.data?.error || "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const barColor =
    job.status === "DONE" && job.failedCount === 0
      ? "bg-fairway-600"
      : job.status === "FAILED"
        ? "bg-red-500"
        : active
          ? "bg-fairway-600"
          : "bg-gold-500";

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-900">{(HEADLINE[job.status] || HEADLINE.RUNNING)(job)}</p>
          <p className="mt-0.5 text-xs text-gray-400">
            {job.scope === "ALL" ? "All pending" : "Selected products"} · started by {job.requestedBy} ·{" "}
            {formatDateTime(job.createdAt)}
            {job.finishedAt ? ` · finished ${formatDateTime(job.finishedAt)}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {active && !job.cancelRequested && (
            <button
              onClick={() => {
                if (window.confirm("Stop the bulk approval? Products already approved stay live on Shopify.")) {
                  run(cancelBulkApproval, "Stopping the bulk approval.");
                }
              }}
              disabled={busy}
              className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50"
            >
              Stop
            </button>
          )}
          {!active && (
            <button
              onClick={() => run(dismissBulkApproval)}
              disabled={busy}
              className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50"
            >
              Close
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100">
          <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
        </div>
        <span className="shrink-0 text-xs font-medium text-gray-600">
          {job.processedCount} / {job.totalCount} ({pct}%)
        </span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="text-fairway-700">{job.approvedCount} approved</span>
        {job.skippedCount > 0 && (
          <span className="text-gray-500" title="Someone approved or rejected these by hand while the run was going">
            {job.skippedCount} already decided
          </span>
        )}
        {job.failedCount > 0 && <span className="font-medium text-red-600">{job.failedCount} failed</span>}
        {active && <span className="text-gray-400">{job.totalCount - job.processedCount} remaining</span>}
        {eta && <span className="text-gray-400">{eta}</span>}
        {active && (
          <span className="text-gray-400">Runs in the background — you can close or reload this page.</span>
        )}
      </div>

      {job.status === "QUEUED" && (
        <p className="mt-2 text-xs text-gray-400">Waiting for the scheduler to pick this up (usually a few seconds).</p>
      )}
      {job.lastError && active && (
        <p className="mt-2 text-xs text-gold-600">Last problem: {job.lastError}. It will keep retrying.</p>
      )}

      {issues.length > 0 && (
        <div className="mt-3">
          <button onClick={() => setShowIssues((s) => !s)} className="text-xs font-medium text-gray-600 hover:text-gray-900">
            {showIssues ? "Hide" : "Show"} {issues.length} product{issues.length === 1 ? "" : "s"} needing attention
          </button>
          {showIssues && (
            <ul className="mt-2 max-h-64 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-100 text-xs">
              {issues.map((f) => (
                <li key={f.draftId} className="px-3 py-2">
                  <button
                    onClick={() => onOpenDraft(f.draftId)}
                    className="text-left font-medium text-gray-900 hover:text-fairway-700"
                  >
                    {f.title || "Untitled product"}
                  </button>
                  <span className={`ml-2 ${f.published ? "text-gold-600" : "text-red-600"}`}>
                    {f.published ? "Live, needs a check" : "Not approved"}
                  </span>
                  <p className="mt-0.5 break-words text-gray-500">{f.error}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
