import { useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { X, ShieldAlert, Check } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from './AuthContext';
import type { ReportReason, ReportTargetType } from '../types/models';

interface ReportModalProps {
  targetType: ReportTargetType;
  targetId: string;
  targetLabel: string;
  onClose: () => void;
}

const REASONS: { value: ReportReason; label: string }[] = [
  { value: 'spam', label: 'Spam or misleading promotion' },
  { value: 'harassment', label: 'Harassment or abusive conduct' },
  { value: 'misinformation', label: 'Harmful misinformation' },
  { value: 'inappropriate', label: 'Inappropriate or unsafe content' },
  { value: 'copyright', label: 'Copyright or attribution issue' },
  { value: 'safety', label: 'Child or community safety concern' },
];

export function ReportModal({ targetType, targetId, targetLabel, onClose }: ReportModalProps) {
  const { user, signInWithGoogle } = useAuth();
  const [reason, setReason] = useState<ReportReason>('safety');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const safeTargetId = targetId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'unknown';
      await addDoc(collection(db, 'reports'), {
        reporterId: user.uid,
        targetType,
        targetId: safeTargetId,
        reason,
        details: details.trim().slice(0, 600),
        status: 'open',
        createdAt: serverTimestamp(),
      });
      setSubmitted(true);
    } catch (err) {
      setError('Could not submit report. Please ensure you are signed in and try again.');
      try {
        handleFirestoreError(err, OperationType.CREATE, 'reports');
      } catch {
        // Already logged
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div
        className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-5"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-modal-title"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0" />
            <div>
              <h2 id="report-modal-title" className="text-base font-semibold">
                Report {targetType}
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate max-w-[260px]">
                {targetLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report dialog"
            className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submitted ? (
          <div className="space-y-4 py-3 text-center">
            <div className="w-11 h-11 rounded-full bg-emerald-600/10 text-emerald-600 flex items-center justify-center mx-auto">
              <Check className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium">Report recorded for moderation review.</p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Your report is stored securely and visible only to you and platform moderators.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-sm font-medium cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="report-reason" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Reason
              </label>
              <select
                id="report-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value as ReportReason)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600"
              >
                {REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="report-details" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Additional context (optional)
              </label>
              <textarea
                id="report-details"
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                maxLength={600}
                rows={3}
                placeholder="Describe what happened so moderators can review accurately."
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600 resize-none"
              />
            </div>

            {error && <p className="text-xs text-rose-600">{error}</p>}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-sm font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {user ? (submitting ? 'Submitting...' : 'Submit report') : 'Sign in to report'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
