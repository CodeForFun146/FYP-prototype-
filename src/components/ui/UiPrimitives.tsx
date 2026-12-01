import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  type: 'ok' | 'err' | 'info';
  text: string;
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-50 flex flex-col gap-2 pointer-events-none"
    >
      {toasts.map((t) => {
        const tone =
          t.type === 'ok'
            ? 'bg-white border-emerald-200 text-emerald-900'
            : t.type === 'err'
            ? 'bg-white border-rose-200 text-rose-900'
            : 'bg-white border-slate-200 text-slate-900';

        const Icon =
          t.type === 'ok' ? CheckCircle2 : t.type === 'err' ? AlertCircle : Info;
        const iconColor =
          t.type === 'ok'
            ? 'text-emerald-600'
            : t.type === 'err'
            ? 'text-rose-600'
            : 'text-[#0F4C81]';

        return (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-xl border shadow-lg transition-all ${tone}`}
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
            <p className="text-xs sm:text-sm font-medium flex-1 leading-snug">{t.text}</p>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="p-1 -m-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-[calc(100vw-2rem)] sm:max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-6 space-y-4">
        <div className="space-y-1.5">
          <h2 id="confirm-dialog-title" className="text-lg font-semibold text-slate-900">
            {title}
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-[44px] sm:min-h-0 px-4 py-2 text-xs sm:text-sm font-medium text-white rounded-lg transition-colors disabled:opacity-50 cursor-pointer ${
              destructive
                ? 'bg-rose-700 hover:bg-rose-800'
                : 'bg-[#0F4C81] hover:bg-[#0c3d68]'
            }`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    Available: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    'In Consultation': 'bg-sky-50 text-[#0F4C81] border-sky-200',
    'On break': 'bg-amber-50 text-amber-800 border-amber-200',
    Away: 'bg-rose-50 text-rose-800 border-rose-200',
    Offline: 'bg-slate-100 text-slate-600 border-slate-200',
    'Checked-In': 'bg-emerald-50 text-emerald-800 border-emerald-200',
    Waiting: 'bg-amber-50 text-amber-800 border-amber-200',
    Serving: 'bg-sky-50 text-[#0F4C81] border-sky-200',
    'In-Consultation': 'bg-sky-50 text-[#0F4C81] border-sky-200',
    Completed: 'bg-slate-100 text-slate-700 border-slate-200',
    Cancelled: 'bg-rose-50 text-rose-800 border-rose-200',
    Booked: 'bg-slate-100 text-slate-700 border-slate-200',
  };

  const cls = map[status] || 'bg-slate-100 text-slate-700 border-slate-200';

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium border rounded-md whitespace-nowrap ${cls}`}
    >
      {status}
    </span>
  );
}

export function KpiCard({
  label,
  value,
  sublabel,
  tone = 'default',
  icon,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  tone?: 'default' | 'primary' | 'success' | 'warning';
  icon?: React.ReactNode;
}) {
  const valColor =
    tone === 'primary'
      ? 'text-[#0F4C81]'
      : tone === 'success'
      ? 'text-emerald-700'
      : tone === 'warning'
      ? 'text-amber-700'
      : 'text-slate-900';

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
        <span className="truncate">{label}</span>
        {icon}
      </div>
      <div className={`mt-2 text-2xl font-bold font-mono tabular-nums ${valColor}`}>{value}</div>
      {sublabel && <p className="mt-1 text-xs text-slate-500 truncate">{sublabel}</p>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-8 sm:p-10 text-center space-y-3">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="bg-rose-50 border border-rose-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-2.5 text-rose-800">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        <p className="text-xs sm:text-sm font-medium">{message}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1.5 text-xs font-medium text-rose-800 bg-white border border-rose-200 hover:bg-rose-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function CardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse"
        />
      ))}
    </div>
  );
}
