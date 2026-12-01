import React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { ArrowRight, CheckCircle2, Clock, QrCode, Users } from 'lucide-react';
import { LiveBoardResponse } from '../types';
import { DoctorAvatar } from './DoctorAvatar';
import { KpiCard, StatusBadge } from './ui/UiPrimitives';

interface LiveBoardViewProps {
  board: LiveBoardResponse | null;
  loading: boolean;
  onNavigate: (tab: 'live' | 'patient' | 'staff' | 'admin' | 'ai-lab') => void;
  onToast?: (type: 'ok' | 'err' | 'info', text: string) => void;
}

export function LiveBoardView({ board, loading, onNavigate, onToast }: LiveBoardViewProps) {
  const [deptFilter, setDeptFilter] = React.useState<string>('All');
  const [copiedQr, setCopiedQr] = React.useState(false);

  if (loading || !board) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
          <div className="h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  const departments = ['All', ...Array.from(new Set(board.boards.map((b) => b.doctor.department_name)))];
  const visibleBoards =
    deptFilter === 'All'
      ? board.boards
      : board.boards.filter((b) => b.doctor.department_name === deptFilter);

  const copyReceptionQr = async () => {
    try {
      await navigator.clipboard.writeText(board.receptionQr);
      setCopiedQr(true);
      onToast?.('ok', 'OPD Reception QR code copied to clipboard.');
      setTimeout(() => setCopiedQr(false), 1800);
    } catch {
      onToast?.('err', 'Clipboard access is blocked in this browser.');
    }
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Header & Quick CTA */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs sm:text-sm text-slate-500">Outpatient Department · {board.date}</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mt-1 text-balance">
            Live OPD Queue &amp; AI Wait Estimates
          </h1>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('patient')}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#0F4C81] rounded-lg hover:bg-[#0c3d68] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Book Appointment</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label="Waiting Remotely"
          value={board.stats.waiting}
          sublabel="Pending arrival scan"
          tone="warning"
          icon={<Clock className="w-4 h-4 text-amber-600 shrink-0" />}
        />
        <KpiCard
          label="Checked In at OPD"
          value={board.stats.checkedIn}
          sublabel="Verified in waiting bay"
          tone="primary"
          icon={<QrCode className="w-4 h-4 text-[#0F4C81] shrink-0" />}
        />
        <KpiCard
          label="In Consultation"
          value={board.stats.serving}
          sublabel="Active rooms"
          tone="success"
          icon={<Users className="w-4 h-4 text-emerald-600 shrink-0" />}
        />
        <KpiCard
          label="Completed Today"
          value={board.stats.completed}
          sublabel="Logged to AI history"
          icon={<CheckCircle2 className="w-4 h-4 text-slate-600 shrink-0" />}
        />
      </div>

      {/* Main Split: Doctor Queues (left 2 cols) + OPD Reception Check-In Stand (right 1 col) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 space-y-4 min-w-0">
          {/* Functional Department Filter */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-fit">
            {departments.map((dep) => (
              <button
                key={dep}
                type="button"
                onClick={() => setDeptFilter(dep)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  deptFilter === dep
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {dep}
              </button>
            ))}
          </div>

          {/* Flat Clinic Queue Rows */}
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            {visibleBoards.map((entry) => (
              <div key={entry.doctor.id} className="p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <DoctorAvatar
                      src={entry.doctor.avatar_url}
                      name={entry.doctor.name}
                      sizeClass="w-12 h-12 sm:w-14 sm:h-14"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900 truncate">
                          {entry.doctor.name}
                        </h3>
                        <StatusBadge status={entry.doctor.status} />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                        <span>{entry.doctor.department_name}</span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.doctor.specialization}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {entry.doctor.avg_consult_min} min avg
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-5 sm:gap-6 shrink-0 border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-100">
                    <div>
                      <div className="text-xs text-slate-500">Now Serving</div>
                      <div className="text-xl font-bold font-mono tabular-nums text-[#0F4C81]">
                        {entry.servingToken}
                      </div>
                    </div>
                    <div className="h-8 w-px bg-slate-200" />
                    <div>
                      <div className="text-xs text-slate-500">Next Est. Wait</div>
                      <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                        {entry.queuedCount > 0 ? `${entry.nextWaitMin}m` : '0m'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Upcoming Queue Line */}
                {entry.upcomingTokens.length > 0 ? (
                  <div className="pt-2 border-t border-slate-100">
                    {/* Desktop Table */}
                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-slate-500">
                            <th className="text-left font-medium py-1.5 pr-4">Token</th>
                            <th className="text-left font-medium py-1.5 pr-4">Check-In State</th>
                            <th className="text-right font-medium py-1.5 pr-4">AI Est. Wait</th>
                            <th className="text-right font-medium py-1.5">Recommended Arrival</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {entry.upcomingTokens.map((t) => (
                            <tr key={t.token_number} className="h-9">
                              <td className="font-mono font-semibold text-slate-900 pr-4">
                                {t.token_number}
                              </td>
                              <td className="pr-4">
                                <StatusBadge status={t.status} />
                              </td>
                              <td className="text-right font-mono tabular-nums text-slate-800 pr-4">
                                ~{t.estimated_wait_min} min
                              </td>
                              <td className="text-right font-mono tabular-nums text-slate-500">
                                {t.recommended_arrival_time || '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="sm:hidden grid grid-cols-1 gap-2">
                      {entry.upcomingTokens.map((t) => (
                        <div
                          key={t.token_number}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-100 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">
                              {t.token_number}
                            </span>
                            <StatusBadge status={t.status} />
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <span className="font-semibold text-slate-900">
                              ~{t.estimated_wait_min}m
                            </span>
                            <span className="text-slate-500 ml-2">
                              {t.recommended_arrival_time || '—'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
                    No pending patients in this doctor&apos;s queue.
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Right Column: OPD Reception QR Stand */}
        <aside className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          <div>
            <p className="text-xs font-medium text-slate-500">Module 4 · Reception Check-In</p>
            <h2 className="text-lg font-semibold text-slate-900 mt-1">
              OPD Arrival Verification QR
            </h2>
            <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
              Patients arriving at the hospital verify this reception code inside the Patient
              Portal to move from <span className="font-medium text-slate-900">Waiting</span> to{' '}
              <span className="font-medium text-emerald-700">Checked-In</span>.
            </p>
          </div>

          <div className="flex flex-col items-center justify-center py-6 bg-slate-50 border border-slate-200 rounded-lg">
            <QRCodeSVG value={board.receptionQr} size={160} bgColor="#f8fafc" fgColor="#0f172a" />
            <div className="mt-4 font-mono text-xs text-slate-700 select-all break-all px-3 text-center">
              {board.receptionQr}
            </div>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={copyReceptionQr}
              className="w-full min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              {copiedQr ? 'Copied Reception QR Code' : 'Copy Reception QR Code'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ai-lab')}
              className="w-full min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-medium text-[#0F4C81] border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
            >
              Inspect AI Wait-Time Training Lab
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
