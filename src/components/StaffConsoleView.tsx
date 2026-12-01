import React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Activity,
  BarChart3,
  BellRing,
  CalendarDays,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Download,
  LayoutDashboard,
  Menu,
  Play,
  QrCode,
  SkipForward,
  Stethoscope,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  AuthUser,
  DailyReportResponse,
  Department,
  Doctor,
  DoctorStatus,
  QueueItem,
  StaffPermission,
  SystemSettings,
} from '../types';
import { DoctorAvatar } from './DoctorAvatar';
import { ConfirmDialog, EmptyState, KpiCard, StatusBadge } from './ui/UiPrimitives';

interface StaffConsoleViewProps {
  user: AuthUser | null;
  token: string | null;
  onAuthSuccess: (token: string, user: AuthUser) => void;
  onSignOut: () => void;
  onSwitchTab: (tab: 'live' | 'patient' | 'staff' | 'admin' | 'ai-lab') => void;
  refreshSignal: number;
  onToast?: (type: 'ok' | 'err' | 'info', text: string) => void;
}

type StaffSection =
  | 'dashboard'
  | 'doctor-desk'
  | 'checkin'
  | 'queue'
  | 'appointments'
  | 'availability'
  | 'walkin'
  | 'reports';

const DOCTOR_STATUSES: DoctorStatus[] = [
  'Available',
  'In Consultation',
  'On break',
  'Away',
  'Offline',
];

export function StaffConsoleView({
  user,
  token,
  onAuthSuccess,
  onSignOut,
  onSwitchTab,
  refreshSignal,
  onToast,
}: StaffConsoleViewProps) {
  const [authMode, setAuthMode] = React.useState<'login' | 'forgot'>('login');
  const [resetStep, setResetStep] = React.useState<'request' | 'confirm'>('request');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [resetCode, setResetCode] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [authError, setAuthError] = React.useState('');
  const [authNotice, setAuthNotice] = React.useState('');
  const [authBusy, setAuthBusy] = React.useState(false);

  const [section, setSection] = React.useState<StaffSection>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);

  const [departments, setDepartments] = React.useState<Department[]>([]);
  const [doctors, setDoctors] = React.useState<Doctor[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = React.useState<number | null>(null);
  const [queueData, setQueueData] = React.useState<{
    doctor: Doctor | null;
    serving: (QueueItem & { patient_name: string }) | null;
    waitingList: QueueItem[];
    todayAppointments?: (QueueItem & { patient_name: string })[];
    completedToday?: number;
  }>({ doctor: null, serving: null, waitingList: [], todayAppointments: [], completedToday: 0 });

  const [overviewDate, setOverviewDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [overview, setOverview] = React.useState<{
    stats: {
      total: number;
      walkins: number;
      waiting: number;
      checkedIn: number;
      serving: number;
      completed: number;
      avgWaitMin?: number;
    };
    appointments: {
      id: number;
      token_id: number;
      patient_name: string;
      patient_phone: string;
      is_walkin: number;
      doctor_name: string;
      department_name: string;
      slot_time: string;
      token_number: string;
      token_status: string;
      qr_secret: string;
      estimated_wait_min: number;
    }[];
  }>({
    stats: {
      total: 0,
      walkins: 0,
      waiting: 0,
      checkedIn: 0,
      serving: 0,
      completed: 0,
      avgWaitMin: 0,
    },
    appointments: [],
  });

  // Appointments filters & sorting
  const [apptSearch, setApptSearch] = React.useState('');
  const [apptStatusFilter, setApptStatusFilter] = React.useState<string>('All');
  const [apptDeptFilter, setApptDeptFilter] = React.useState<string>('All');
  const [apptSort, setApptSort] = React.useState<'recent' | 'token' | 'wait' | 'status'>('recent');

  // QR Scanner / Check-In state
  const [scanInput, setScanInput] = React.useState('');
  const [cameraActive, setCameraActive] = React.useState(false);
  const [cameraError, setCameraError] = React.useState('');
  const [verifiedReceipt, setVerifiedReceipt] = React.useState<{
    token_number: string;
    message: string;
    verifiedAt: string;
  } | null>(null);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);

  // Walk-In Registration state
  const [walkinDeptId, setWalkinDeptId] = React.useState<number | ''>('');
  const [walkinDoctorId, setWalkinDoctorId] = React.useState<number | ''>('');
  const [walkinName, setWalkinName] = React.useState('');
  const [walkinPhone, setWalkinPhone] = React.useState('');
  const [walkinAutoCheckIn, setWalkinAutoCheckIn] = React.useState(true);
  const [walkinBusy, setWalkinBusy] = React.useState(false);
  const [walkinReceipt, setWalkinReceipt] = React.useState<{
    patient_name: string;
    patient_phone: string;
    doctor_name: string;
    department_name: string;
    token: {
      token_number: string;
      qr_secret: string;
      status: string;
      estimated_wait_min: number;
      recommended_arrival_time: string;
    };
  } | null>(null);

  // Daily Reports state
  const [reportDate, setReportDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [dailyReport, setDailyReport] = React.useState<DailyReportResponse | null>(null);

  const [settings, setSettings] = React.useState<SystemSettings>({
    hospital_name: 'MedQueue General Hospital — Outpatient Department',
    opd_open_time: '09:00',
    opd_close_time: '16:00',
    slot_duration_min: '30',
    arrival_buffer_min: '10',
  });

  const [feedback, setFeedback] = React.useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [cancelConfirm, setCancelConfirm] = React.useState<{
    apptId: number;
    label: string;
  } | null>(null);
  const [cancelBusy, setCancelBusy] = React.useState(false);

  const isStaff = Boolean(token && user && ['staff', 'doctor'].includes(user.role));
  const hasPerm = (perm: StaffPermission) => Boolean(user?.permissions?.includes(perm));

  // Default doctor users straight to Doctor Desk
  const prevRoleRef = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    if (user?.role && user.role !== prevRoleRef.current) {
      prevRoleRef.current = user.role;
      if (user.role === 'doctor') {
        setSection('doctor-desk');
      } else if (user.role === 'staff') {
        setSection('dashboard');
      }
    }
  }, [user?.role]);

  const loadBase = React.useCallback(async () => {
    if (!isStaff || !token) return;
    const [deps, docs, ov, sys] = await Promise.all([
      apiRequest<Department[]>('/api/departments', { token }),
      apiRequest<Doctor[]>('/api/doctors', { token }),
      apiRequest<typeof overview>(`/api/dashboard/overview?date=${overviewDate}`, { token }),
      apiRequest<SystemSettings>('/api/settings', { token }),
    ]);
    setDepartments(deps);
    setDoctors(docs);
    setOverview(ov);
    setSettings(sys);

    if (docs.length > 0 && selectedDoctorId === null) {
      const matched =
        user?.role === 'doctor'
          ? docs.find((d) => d.name.toLowerCase().includes(user.name.toLowerCase())) || docs[0]
          : docs[0];
      setSelectedDoctorId(matched.id);
    }
    if (deps.length > 0 && walkinDeptId === '') {
      setWalkinDeptId(deps[0].id);
      const firstDoc = docs.find((d) => d.department_id === deps[0].id);
      if (firstDoc) setWalkinDoctorId(firstDoc.id);
    }
  }, [isStaff, token, overviewDate, selectedDoctorId, walkinDeptId, user?.role, user?.name]);

  const loadQueue = React.useCallback(async () => {
    if (!isStaff || !token || !selectedDoctorId) return;
    const q = await apiRequest<typeof queueData>(`/api/queue/doctor/${selectedDoctorId}`, {
      token,
    });
    setQueueData(q);
  }, [isStaff, token, selectedDoctorId]);

  const loadReports = React.useCallback(async () => {
    if (!isStaff || !token || !hasPerm('can_view_reports')) return;
    try {
      const rep = await apiRequest<DailyReportResponse>(`/api/reports/daily?date=${reportDate}`, {
        token,
      });
      setDailyReport(rep);
    } catch {
      // handled silently
    }
  }, [isStaff, token, reportDate]);

  React.useEffect(() => {
    loadBase();
  }, [loadBase, refreshSignal]);

  React.useEffect(() => {
    loadQueue();
  }, [loadQueue, refreshSignal]);

  React.useEffect(() => {
    if (section === 'reports') loadReports();
  }, [section, loadReports, refreshSignal]);

  const stopCamera = React.useCallback(() => {
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((t) => t.stop());
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  React.useEffect(() => {
    if (section !== 'checkin') stopCamera();
    return () => stopCamera();
  }, [section, stopCamera]);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setAuthBusy(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: { email, password, portal: 'staff' },
      });
      if (!['staff', 'doctor'].includes(res.user.role)) {
        setAuthError(
          res.user.role === 'admin'
            ? 'Administrator accounts must sign in on the separate Admin Panel tab.'
            : 'Patient accounts cannot access the Staff Console.'
        );
        return;
      }
      onAuthSuccess(res.token, res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setAuthBusy(true);
    try {
      if (resetStep === 'request') {
        const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: { email },
        });
        setAuthNotice(res.message);
        setResetStep('confirm');
      } else {
        const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: {
            email,
            code: resetCode,
            new_password: newPassword,
          },
        });
        setAuthNotice(res.message);
        setResetCode('');
        setNewPassword('');
        setPassword('');
        setResetStep('request');
        setAuthMode('login');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Password recovery failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleStatusChange = async (doctorId: number, status: DoctorStatus) => {
    if (!token) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/doctors/${doctorId}/status`, {
        method: 'PATCH',
        token,
        body: { status },
      });
      const msg = `Doctor status updated to "${status}". All queued wait times recalculated.`;
      setFeedback({ type: 'ok', text: msg });
      onToast?.('ok', msg);
      await Promise.all([loadBase(), loadQueue()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Update failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const handleCallNext = async () => {
    if (!token || !selectedDoctorId) return;
    setFeedback(null);
    try {
      const res = await apiRequest<{ called: { token_number: string } }>(
        `/api/queue/doctor/${selectedDoctorId}/call-next`,
        { method: 'POST', token, body: {} }
      );
      const msg = `Called Token ${res.called.token_number} into consultation room.`;
      setFeedback({ type: 'ok', text: msg });
      onToast?.('ok', msg);
      await Promise.all([loadBase(), loadQueue()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not call next patient';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const handleCompleteCurrent = async () => {
    if (!token || !selectedDoctorId) return;
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string; token_number: string }>(
        `/api/queue/doctor/${selectedDoctorId}/complete-current`,
        { method: 'POST', token, body: {} }
      );
      const msg = `Completed consultation for Token ${res.token_number}.`;
      setFeedback({ type: 'ok', text: msg });
      onToast?.('ok', msg);
      await Promise.all([loadBase(), loadQueue()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not complete consultation';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const handleRecallToken = async (tokenId: number) => {
    if (!token) return;
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string; token_number: string }>(
        `/api/queue/token/${tokenId}/recall`,
        { method: 'POST', token, body: {} }
      );
      setFeedback({ type: 'ok', text: res.message });
      onToast?.('info', res.message);
      await loadQueue();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Recall failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const handleSkipToken = async (tokenId: number) => {
    if (!token) return;
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string; token_number: string }>(
        `/api/queue/token/${tokenId}/skip`,
        { method: 'POST', token, body: {} }
      );
      setFeedback({ type: 'ok', text: res.message });
      onToast?.('info', res.message);
      await Promise.all([loadBase(), loadQueue()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Skip failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const handleVerifyCheckIn = async (payload: { token_id?: number; qr_code?: string }) => {
    if (!token) return;
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string; token_number: string }>(
        '/api/checkin/verify',
        {
          method: 'POST',
          token,
          body: payload,
        }
      );
      setScanInput('');
      setVerifiedReceipt({
        token_number: res.token_number,
        message: res.message,
        verifiedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      const msg = `Checked in patient token ${res.token_number}.`;
      setFeedback({ type: 'ok', text: msg });
      onToast?.('ok', msg);
      await Promise.all([loadBase(), loadQueue()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Check-in failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const startCameraScanner = async () => {
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });

      const DetectorCtor = (
        window as unknown as {
          BarcodeDetector?: new (opts?: { formats: string[] }) => {
            detect: (src: HTMLVideoElement) => Promise<{ rawValue?: string }[]>;
          };
        }
      ).BarcodeDetector;

      if (!DetectorCtor) {
        setCameraError(
          'Live camera preview started. Browser auto-decode is unavailable here; enter the token or QR secret below to check in.'
        );
        return;
      }

      const detector = new DetectorCtor({ formats: ['qr_code'] });
      const scanTick = async () => {
        if (!videoRef.current || !videoRef.current.srcObject) return;
        try {
          const codes = await detector.detect(videoRef.current);
          const first = codes.find((c) => c.rawValue)?.rawValue;
          if (first) {
            stopCamera();
            await handleVerifyCheckIn({ qr_code: first });
            return;
          }
        } catch {
          // continue scanning
        }
        if (videoRef.current && videoRef.current.srcObject) {
          setTimeout(scanTick, 450);
        }
      };
      setTimeout(scanTick, 500);
    } catch {
      setCameraError(
        'Camera access is blocked or unavailable in this browser. Use the QR / Token lookup field below.'
      );
    }
  };

  const handleWalkinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !walkinDoctorId) return;
    setFeedback(null);
    setWalkinBusy(true);
    try {
      const res = await apiRequest<NonNullable<typeof walkinReceipt>>('/api/walkins', {
        method: 'POST',
        token,
        body: {
          patient_name: walkinName,
          patient_phone: walkinPhone,
          doctor_id: Number(walkinDoctorId),
          auto_check_in: walkinAutoCheckIn,
        },
      });
      setWalkinReceipt(res);
      setWalkinName('');
      setWalkinPhone('');
      const msg = `Walk-in registered: Token ${res.token.token_number} added to ${res.doctor_name}'s queue.`;
      setFeedback({ type: 'ok', text: msg });
      onToast?.('ok', msg);
      await Promise.all([loadBase(), loadQueue()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Walk-in registration failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    } finally {
      setWalkinBusy(false);
    }
  };

  const confirmCancelAppointment = async () => {
    if (!token || !cancelConfirm) return;
    setFeedback(null);
    setCancelBusy(true);
    try {
      await apiRequest(`/api/appointments/${cancelConfirm.apptId}/cancel`, {
        method: 'POST',
        token,
      });
      setCancelConfirm(null);
      const msg = 'Appointment cancelled and queue recalculated.';
      setFeedback({ type: 'ok', text: msg });
      onToast?.('ok', msg);
      await Promise.all([loadBase(), loadQueue()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cancel failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    } finally {
      setCancelBusy(false);
    }
  };

  const exportDailyCsv = () => {
    if (!dailyReport) return;
    const lines = [
      'Department,Total,Walk-Ins,Checked-In,Completed,Avg Est Wait (min)',
      ...dailyReport.departmentBreakdown.map(
        (d) =>
          `${d.department_name},${d.total},${d.walkins},${d.checked_in},${d.completed},${d.avg_est_wait}`
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `opd_daily_report_${dailyReport.date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast?.('ok', 'Daily OPD CSV report downloaded.');
  };

  if (!isStaff) {
    if (token && user && !['staff', 'doctor'].includes(user.role)) {
      return (
        <div className="max-w-lg mx-auto py-8">
          <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
            <div>
              <p className="text-xs font-medium text-slate-500">Smart OPD · Staff &amp; Doctor Panel</p>
              <h1 className="text-2xl font-bold text-slate-900 mt-1">Staff Console Sign-In Required</h1>
              <p className="text-sm text-slate-600 mt-2">
                You are currently signed in as <span className="font-semibold">{user.name}</span> (
                <span className="font-mono text-xs">{user.email}</span> · {user.role}).
                {user.role === 'admin'
                  ? ' Use the dedicated Admin Panel for administration, or sign out to log in with a Staff or Doctor account.'
                  : ' Sign out to log in with a Staff or Doctor account.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onSwitchTab(user.role === 'admin' ? 'admin' : 'patient')}
                className="min-h-[44px] sm:min-h-0 px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap cursor-pointer"
              >
                {user.role === 'admin' ? 'Open Admin Panel' : 'Open Patient Portal'}
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="min-h-[44px] sm:min-h-0 px-4 py-2.5 text-xs font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg whitespace-nowrap cursor-pointer"
              >
                Sign Out &amp; Switch to Staff Login
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="max-w-lg mx-auto py-8">
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div>
            <p className="text-xs font-medium text-slate-500">Smart OPD · Staff &amp; Doctor Panel</p>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">
              {authMode === 'forgot' ? 'Staff Password Reset' : 'Staff & Doctor Sign In'}
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              {authMode === 'forgot'
                ? 'Request a password reset and enter the 6-digit recovery code issued by your Hospital Administrator.'
                : 'Sign in with your hospital OPD staff or doctor credentials. Administrators sign in separately on the Admin Panel.'}
            </p>
          </div>

          {authMode !== 'forgot' ? (
            <form onSubmit={handleAuth} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Staff Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@hospital.org"
                  className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700">Password</label>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('forgot');
                      setResetStep('request');
                      setAuthError('');
                      setAuthNotice('');
                    }}
                    className="text-xs font-medium text-[#0F4C81] hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  required
                  type="password"
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                />
              </div>

              {authNotice && (
                <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {authNotice}
                </p>
              )}
              {authError && <p className="text-xs font-medium text-rose-700">{authError}</p>}

              <button
                type="submit"
                disabled={authBusy}
                className="w-full min-h-[44px] py-2.5 px-4 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
              >
                {authBusy ? 'Authenticating...' : 'Sign In to Staff Console'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleForgotSubmit} className="space-y-4">
              <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setResetStep('request');
                    setAuthError('');
                  }}
                  className={`flex-1 min-h-[44px] sm:min-h-0 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    resetStep === 'request' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  1. Request Reset
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResetStep('confirm');
                    setAuthError('');
                  }}
                  className={`flex-1 min-h-[44px] sm:min-h-0 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    resetStep === 'confirm' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  2. Verify &amp; Reset
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Staff Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@hospital.org"
                  className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                />
              </div>

              {resetStep === 'confirm' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      6-Digit Recovery Code (Issued by Admin)
                    </label>
                    <input
                      required
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value)}
                      placeholder="e.g., 482910"
                      className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      New Password
                    </label>
                    <input
                      required
                      type="password"
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                    />
                  </div>
                </>
              )}

              {authNotice && (
                <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {authNotice}
                </p>
              )}
              {authError && <p className="text-xs font-medium text-rose-700">{authError}</p>}

              <button
                type="submit"
                disabled={authBusy}
                className="w-full min-h-[44px] py-2.5 px-4 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
              >
                {authBusy
                  ? 'Processing...'
                  : resetStep === 'request'
                  ? 'Submit Password Reset Request'
                  : 'Update Password'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError('');
                  setAuthNotice('');
                }}
                className="w-full min-h-[44px] py-2 px-4 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Back to Sign In
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const walkinDoctors =
    walkinDeptId === ''
      ? doctors
      : doctors.filter((d) => d.department_id === Number(walkinDeptId));

  const filteredAppointments = overview.appointments
    .filter((a) => {
      const matchesStatus = apptStatusFilter === 'All' || a.token_status === apptStatusFilter;
      const matchesDept = apptDeptFilter === 'All' || a.department_name === apptDeptFilter;
      const q = apptSearch.trim().toLowerCase();
      const matchesSearch =
        !q ||
        a.patient_name.toLowerCase().includes(q) ||
        a.token_number.toLowerCase().includes(q) ||
        a.doctor_name.toLowerCase().includes(q);
      return matchesStatus && matchesDept && matchesSearch;
    })
    .sort((a, b) => {
      if (apptSort === 'token') return a.token_number.localeCompare(b.token_number);
      if (apptSort === 'wait') return a.estimated_wait_min - b.estimated_wait_min;
      if (apptSort === 'status') return a.token_status.localeCompare(b.token_status);
      return b.id - a.id;
    });

  const staffNavItems: {
    id: StaffSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
  }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, visible: true },
    {
      id: 'doctor-desk',
      label: 'Doctor Consultation Desk',
      icon: ClipboardCheck,
      visible: hasPerm('can_manage_queue') || user?.role === 'doctor',
    },
    {
      id: 'checkin',
      label: 'Patient Check-in / QR',
      icon: QrCode,
      visible: hasPerm('can_scan_qr'),
    },
    { id: 'queue', label: 'Live Queue', icon: Activity, visible: hasPerm('can_manage_queue') },
    {
      id: 'appointments',
      label: 'Appointments',
      icon: CalendarDays,
      visible: hasPerm('can_manage_appointments'),
    },
    {
      id: 'availability',
      label: 'Doctor Availability',
      icon: Stethoscope,
      visible: hasPerm('can_update_doctor_status'),
    },
    {
      id: 'walkin',
      label: 'Walk-in Registration',
      icon: UserPlus,
      visible: hasPerm('can_register_walkin'),
    },
    {
      id: 'reports',
      label: 'Daily Reports',
      icon: BarChart3,
      visible: hasPerm('can_view_reports'),
    },
  ];

  const activeNavLabel = staffNavItems.find((i) => i.id === section)?.label || 'Dashboard';

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* Mobile/Tablet Collapsible Sidebar Header */}
      <div className="lg:hidden w-full bg-white border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-slate-500 truncate">
            {user?.role === 'doctor' ? 'Doctor Panel' : 'Staff Console'} · {user?.name}
          </div>
          <div className="text-sm font-semibold text-slate-900 truncate">{activeNavLabel}</div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen((v) => !v)}
          className="min-h-[44px] inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0 cursor-pointer"
        >
          {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          <span>{mobileNavOpen ? 'Close Menu' : 'Operations'}</span>
        </button>
      </div>

      {/* Sidebar Navigation (Drawer on mobile/tablet, sticky 256px sidebar on desktop) */}
      <aside
        className={`${
          mobileNavOpen ? 'block' : 'hidden'
        } lg:block w-full lg:w-64 shrink-0 bg-white border border-slate-200 rounded-xl p-4 space-y-5`}
      >
        <div className="px-2 hidden lg:block">
          <div className="text-sm font-bold text-slate-900">Smart OPD — Staff Panel</div>
          <div className="text-xs text-slate-500 mt-0.5 truncate">
            {user?.name} ({user?.role})
          </div>
        </div>

        <div className="space-y-1">
          <div className="px-2 pb-1 text-[11px] font-semibold text-slate-400">Operations</div>
          {staffNavItems
            .filter((item) => item.visible)
            .map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setFeedback(null);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full min-h-[44px] lg:min-h-0 flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors text-left whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#0F4C81] text-white'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 w-full space-y-6">
        {feedback && (
          <div
            className={`px-4 py-3 rounded-lg border text-xs sm:text-sm font-medium ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* 1. STAFF DASHBOARD */}
        {section === 'dashboard' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">OPD Operations Dashboard</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  {settings.hospital_name} · Hours {settings.opd_open_time}–{settings.opd_close_time}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {hasPerm('can_register_walkin') && (
                  <button
                    type="button"
                    onClick={() => setSection('walkin')}
                    className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Register Walk-In</span>
                  </button>
                )}
                {hasPerm('can_scan_qr') && (
                  <button
                    type="button"
                    onClick={() => setSection('checkin')}
                    className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>QR Check-In</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
              <KpiCard label="Total Today" value={overview.stats.total} />
              <KpiCard label="Waiting" value={overview.stats.waiting} tone="warning" />
              <KpiCard label="Checked-In" value={overview.stats.checkedIn} tone="primary" />
              <KpiCard label="In Consult" value={overview.stats.serving} tone="success" />
              <KpiCard label="Completed" value={overview.stats.completed} />
              <KpiCard
                label="Avg Est. Wait"
                value={`${overview.stats.avgWaitMin ?? 0}m`}
                tone="primary"
              />
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">Doctor Rooms Snapshot</h2>
                <button
                  type="button"
                  onClick={() => setSection('availability')}
                  className="text-xs font-medium text-[#0F4C81] hover:underline whitespace-nowrap cursor-pointer"
                >
                  Manage Availability
                </button>
              </div>
              <div className="divide-y divide-slate-200">
                {doctors.map((d) => (
                  <div
                    key={d.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <DoctorAvatar src={d.avatar_url} name={d.name} sizeClass="w-10 h-10" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">{d.name}</div>
                        <div className="text-xs text-slate-500">
                          {d.department_name} · {d.schedule_start}–{d.schedule_end} ·{' '}
                          <span className="font-mono tabular-nums">{d.avg_consult_min}m avg</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <StatusBadge status={d.status} />
                      {hasPerm('can_manage_queue') && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDoctorId(d.id);
                            setSection('queue');
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                        >
                          Open Queue
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 2. FOCUSED DOCTOR DASHBOARD / CONSULTATION DESK */}
        {section === 'doctor-desk' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Doctor Consultation Desk</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Manage active patient consultation, recall or defer patients, and update your room availability.
                </p>
              </div>

              <select
                value={selectedDoctorId ?? ''}
                onChange={(e) => setSelectedDoctorId(Number(e.target.value))}
                aria-label="Select Doctor Room"
                className="w-full sm:w-72 min-h-[44px] sm:min-h-0 px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg bg-white"
              >
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} — {d.department_name}
                  </option>
                ))}
              </select>
            </div>

            {queueData.doctor && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                  <KpiCard
                    label="Today's Appointments"
                    value={queueData.todayAppointments?.length ?? 0}
                  />
                  <KpiCard
                    label="Current Token"
                    value={queueData.serving ? queueData.serving.token_number : 'None'}
                    tone="primary"
                  />
                  <KpiCard
                    label="Waiting in Queue"
                    value={queueData.waitingList.length}
                    tone="warning"
                  />
                  <KpiCard
                    label="Completed Today"
                    value={queueData.completedToday ?? 0}
                    tone="success"
                  />
                </div>

                {/* Doctor Status & Break Controls */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <DoctorAvatar
                        src={queueData.doctor.avatar_url}
                        name={queueData.doctor.name}
                        sizeClass="w-12 h-12"
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <h2 className="text-base font-semibold text-slate-900">
                            {queueData.doctor.name}
                          </h2>
                          <StatusBadge status={queueData.doctor.status} />
                        </div>
                        <p className="text-xs text-slate-500">
                          {queueData.doctor.department_name} · Shift{' '}
                          {queueData.doctor.schedule_start}–{queueData.doctor.schedule_end}
                        </p>
                      </div>
                    </div>
                  </div>

                  {hasPerm('can_update_doctor_status') && (
                    <div className="pt-3 border-t border-slate-100">
                      <div className="text-xs font-medium text-slate-500 mb-2">
                        Availability &amp; Break Controls
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {DOCTOR_STATUSES.map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => handleStatusChange(queueData.doctor!.id, st)}
                            className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                              queueData.doctor?.status === st
                                ? 'bg-[#0F4C81] text-white border-[#0F4C81]'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Current Consultation Card + Upcoming Patients */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                  <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-slate-500">
                          Current Patient Consultation
                        </p>
                        {queueData.serving ? (
                          <>
                            <div className="text-4xl font-bold font-mono tabular-nums text-[#0F4C81] mt-1">
                              {queueData.serving.token_number}
                            </div>
                            <div className="text-base font-semibold text-slate-900 mt-1">
                              {queueData.serving.patient_name}
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {queueData.serving.is_walkin ? 'Walk-In' : 'Scheduled'} ·{' '}
                              {queueData.serving.slot_time}
                            </p>
                          </>
                        ) : (
                          <p className="text-sm text-slate-500 mt-2">
                            Room idle — call the next checked-in patient to begin consultation.
                          </p>
                        )}
                      </div>
                      {queueData.serving && <StatusBadge status="Serving" />}
                    </div>

                    <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={handleCallNext}
                        className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Call Next Patient</span>
                      </button>

                      {queueData.serving && (
                        <>
                          <button
                            type="button"
                            onClick={handleCompleteCurrent}
                            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Complete Consultation</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRecallToken(queueData.serving!.id)}
                            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                          >
                            <BellRing className="w-3.5 h-3.5" />
                            <span>Recall</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSkipToken(queueData.serving!.id)}
                            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer"
                          >
                            <SkipForward className="w-3.5 h-3.5" />
                            <span>Defer / Skip</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Upcoming Patients */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                      <h3 className="text-base font-semibold text-slate-900">
                        Upcoming Patients ({queueData.waitingList.length})
                      </h3>
                      <span className="text-xs text-slate-500">Checked-In prioritized</span>
                    </div>
                    {queueData.waitingList.length === 0 ? (
                      <div className="p-8 text-center text-sm text-slate-500">
                        No upcoming patients waiting in this room.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200 max-h-96 overflow-y-auto">
                        {queueData.waitingList.map((item, idx) => (
                          <div
                            key={item.id}
                            className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-mono text-slate-400">#{idx + 1}</span>
                                <span className="font-mono font-bold text-slate-900">
                                  {item.token_number}
                                </span>
                                <StatusBadge status={item.status} />
                              </div>
                              <div className="text-sm font-medium text-slate-800 truncate mt-0.5">
                                {item.patient_name}
                              </div>
                              <div className="text-xs text-slate-500 font-mono">
                                {item.slot_time} · ~{item.estimated_wait_min}m wait
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleRecallToken(item.id)}
                                className="px-2.5 py-1.5 text-xs font-medium text-[#0F4C81] bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                              >
                                Recall
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSkipToken(item.id)}
                                className="px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-md cursor-pointer"
                              >
                                Skip
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Today's Schedule for Doctor */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200">
                    <h3 className="text-base font-semibold text-slate-900">
                      Today&apos;s Room Schedule ({queueData.todayAppointments?.length ?? 0})
                    </h3>
                  </div>
                  {(queueData.todayAppointments?.length ?? 0) === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      No appointments scheduled for this doctor today.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {queueData.todayAppointments?.map((a) => (
                        <div
                          key={a.id}
                          className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="font-mono font-semibold text-slate-900">
                              {a.token_number}
                            </span>
                            <span className="font-medium text-slate-800 truncate">
                              {a.patient_name}
                            </span>
                            <span className="text-xs font-mono text-slate-500">{a.slot_time}</span>
                          </div>
                          <StatusBadge status={a.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* 3. PATIENT CHECK-IN / QR SCANNER */}
        {section === 'checkin' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Patient Check-in &amp; QR Scanner</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Scan a patient&apos;s appointment QR code or enter their token number (e.g. A-103) to
                verify arrival.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-slate-900">QR Code / Token Entry</h2>
                  {!cameraActive ? (
                    <button
                      type="button"
                      onClick={startCameraScanner}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F4C81] border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>Open Camera Scanner</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="px-3 py-1.5 text-xs font-medium text-rose-700 border border-rose-200 bg-rose-50 rounded-lg cursor-pointer"
                    >
                      Stop Camera
                    </button>
                  )}
                </div>

                {cameraActive && (
                  <div className="rounded-lg overflow-hidden border border-slate-200 bg-slate-950">
                    <video ref={videoRef} className="w-full h-56 object-cover" muted playsInline />
                  </div>
                )}

                {cameraError && <p className="text-xs text-amber-700">{cameraError}</p>}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (scanInput.trim()) handleVerifyCheckIn({ qr_code: scanInput.trim() });
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Patient QR Secret or Token Number
                    </label>
                    <input
                      required
                      value={scanInput}
                      onChange={(e) => setScanInput(e.target.value)}
                      placeholder="e.g., QR-A-103-SEED or A-103"
                      className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full min-h-[44px] py-2.5 px-4 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                  >
                    Verify &amp; Check In Patient
                  </button>
                </form>

                {verifiedReceipt && (
                  <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 space-y-1">
                    <div className="flex items-center justify-between text-xs text-emerald-800 font-semibold">
                      <span>Verified Check-In</span>
                      <span className="font-mono">{verifiedReceipt.verifiedAt}</span>
                    </div>
                    <div className="text-lg font-bold font-mono text-emerald-900">
                      Token {verifiedReceipt.token_number}
                    </div>
                    <p className="text-xs text-emerald-800">{verifiedReceipt.message}</p>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-base font-semibold text-slate-900">
                    Pending Arrival Check-In (
                    {overview.appointments.filter((a) => a.token_status === 'Waiting').length})
                  </h2>
                </div>
                <div className="divide-y divide-slate-200 max-h-96 overflow-y-auto">
                  {overview.appointments.filter((a) => a.token_status === 'Waiting').length ===
                  0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      All scheduled patients for today are already checked in or completed.
                    </div>
                  ) : (
                    overview.appointments
                      .filter((a) => a.token_status === 'Waiting')
                      .map((a) => (
                        <div
                          key={a.id}
                          className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-900">
                                {a.token_number}
                              </span>
                              <span className="text-sm font-medium text-slate-800 truncate">
                                {a.patient_name}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5 break-all">
                              {a.doctor_name} · {a.slot_time} ·{' '}
                              <span className="font-mono">{a.qr_secret}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleVerifyCheckIn({ token_id: a.token_id })}
                            className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Check In</span>
                          </button>
                        </div>
                      ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 4. LIVE QUEUE */}
        {section === 'queue' && (
          <div className="space-y-6">
            <h1 className="text-2xl font-bold text-slate-900">Live Queue Control</h1>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">
                    Select Doctor Queue
                  </label>
                  <select
                    value={selectedDoctorId ?? ''}
                    onChange={(e) => setSelectedDoctorId(Number(e.target.value))}
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-[#0F4C81]"
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} — {d.department_name} ({d.status})
                      </option>
                    ))}
                  </select>
                </div>

                {queueData.doctor && (
                  <div className="space-y-4 pt-3 border-t border-slate-100">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <DoctorAvatar
                          src={queueData.doctor.avatar_url}
                          name={queueData.doctor.name}
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {queueData.doctor.name}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">
                            {queueData.doctor.department_name} · {queueData.doctor.avg_consult_min}m
                            avg
                          </div>
                        </div>
                      </div>
                      <StatusBadge status={queueData.doctor.status} />
                    </div>

                    {hasPerm('can_update_doctor_status') && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {DOCTOR_STATUSES.map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => handleStatusChange(queueData.doctor!.id, st)}
                            className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              queueData.doctor?.status === st
                                ? 'bg-[#0F4C81] text-white border-[#0F4C81]'
                                : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-slate-500">Currently Serving</p>
                  {queueData.serving ? (
                    <>
                      <div className="text-4xl font-bold font-mono tabular-nums text-[#0F4C81] mt-1">
                        {queueData.serving.token_number}
                      </div>
                      <p className="text-sm text-slate-700 mt-1">
                        {queueData.serving.patient_name} · {queueData.serving.slot_time}
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-slate-500 mt-2">
                      No active consultation. Click Call Next to bring in the next checked-in
                      patient.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleCallNext}
                    className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    <span>Call Next Checked-In</span>
                  </button>
                  {queueData.serving && (
                    <>
                      <button
                        type="button"
                        onClick={handleCompleteCurrent}
                        className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Mark Completed</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRecallToken(queueData.serving!.id)}
                        className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                      >
                        <BellRing className="w-3.5 h-3.5" />
                        <span>Recall</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSkipToken(queueData.serving!.id)}
                        className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                        <span>Skip</span>
                      </button>
                    </>
                  )}
                </div>

                <p className="text-xs text-slate-500 pt-3 border-t border-slate-100">
                  Checked-In patients (including walk-ins) are prioritized ahead of remote Waiting
                  patients.
                </p>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">
                  Waiting Queue ({queueData.waitingList.length})
                </h2>
                <span className="text-xs text-slate-500">Auto-synced via WebSocket</span>
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left font-medium px-5 py-3">Pos</th>
                      <th className="text-left font-medium px-5 py-3">Token</th>
                      <th className="text-left font-medium px-5 py-3">Patient</th>
                      <th className="text-left font-medium px-5 py-3">Type / Slot</th>
                      <th className="text-left font-medium px-5 py-3">Status</th>
                      <th className="text-right font-medium px-5 py-3">AI Est. Wait</th>
                      <th className="text-right font-medium px-5 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {queueData.waitingList.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-6 py-8 text-center text-sm text-slate-500">
                          Queue is empty for this doctor.
                        </td>
                      </tr>
                    ) : (
                      queueData.waitingList.map((item, idx) => (
                        <tr key={item.id} className="hover:bg-slate-50/60">
                          <td className="px-5 py-3 font-mono text-xs text-slate-500">
                            #{idx + 1}
                          </td>
                          <td className="px-5 py-3 font-mono font-semibold text-slate-900">
                            {item.token_number}
                          </td>
                          <td className="px-5 py-3">
                            <div className="text-slate-900 font-medium">{item.patient_name}</div>
                            {item.patient_phone && (
                              <div className="text-xs font-mono text-slate-500">
                                {item.patient_phone}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-3 text-xs text-slate-600">
                            {item.is_walkin ? 'Walk-In · ' : 'Online · '}
                            <span className="font-mono">{item.slot_time}</span>
                          </td>
                          <td className="px-5 py-3">
                            <StatusBadge status={item.status} />
                          </td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-800">
                            {item.estimated_wait_min} min
                          </td>
                          <td className="px-5 py-3 text-right space-x-1.5 whitespace-nowrap">
                            {item.status === 'Waiting' && hasPerm('can_scan_qr') && (
                              <button
                                type="button"
                                onClick={() => handleVerifyCheckIn({ token_id: item.id })}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Check In</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRecallToken(item.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F4C81] bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                            >
                              <span>Recall</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSkipToken(item.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-md cursor-pointer"
                            >
                              <span>Skip</span>
                            </button>
                            {hasPerm('can_manage_appointments') && (
                              <button
                                type="button"
                                onClick={() =>
                                  setCancelConfirm({
                                    apptId: item.appointment_id,
                                    label: `${item.token_number} (${item.patient_name})`,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-md cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Cancel</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile Queue Cards */}
              <div className="md:hidden divide-y divide-slate-200">
                {queueData.waitingList.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    Queue is empty for this doctor.
                  </div>
                ) : (
                  queueData.waitingList.map((item, idx) => (
                    <div key={item.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono text-slate-400">#{idx + 1}</span>
                            <span className="font-mono font-bold text-slate-900">
                              {item.token_number}
                            </span>
                            <StatusBadge status={item.status} />
                          </div>
                          <div className="text-sm font-medium text-slate-900 mt-1">
                            {item.patient_name}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {item.is_walkin ? 'Walk-In' : 'Online'} ·{' '}
                            <span className="font-mono">{item.slot_time}</span>
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums text-xs">
                          <div className="text-slate-500">Est. Wait</div>
                          <div className="text-sm font-bold text-[#0F4C81]">
                            ~{item.estimated_wait_min}m
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {item.status === 'Waiting' && hasPerm('can_scan_qr') && (
                          <button
                            type="button"
                            onClick={() => handleVerifyCheckIn({ token_id: item.id })}
                            className="px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 rounded-md cursor-pointer"
                          >
                            Check In
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRecallToken(item.id)}
                          className="px-3 py-1.5 text-xs font-medium text-[#0F4C81] bg-slate-100 rounded-md cursor-pointer"
                        >
                          Recall
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSkipToken(item.id)}
                          className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 rounded-md cursor-pointer"
                        >
                          Skip
                        </button>
                        {hasPerm('can_manage_appointments') && (
                          <button
                            type="button"
                            onClick={() =>
                              setCancelConfirm({
                                apptId: item.appointment_id,
                                label: `${item.token_number} (${item.patient_name})`,
                              })
                            }
                            className="px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 rounded-md cursor-pointer"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* 5. APPOINTMENTS */}
        {section === 'appointments' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Daily Appointments</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Search, filter by department or status, sort, check in, or cancel appointments.
                </p>
              </div>
              <input
                type="date"
                value={overviewDate}
                onChange={(e) => setOverviewDate(e.target.value)}
                className="min-h-[44px] sm:min-h-0 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white w-full sm:w-fit"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                value={apptSearch}
                onChange={(e) => setApptSearch(e.target.value)}
                placeholder="Search patient, token, or doctor..."
                className="min-h-[44px] sm:min-h-0 px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              />
              <select
                value={apptDeptFilter}
                onChange={(e) => setApptDeptFilter(e.target.value)}
                aria-label="Filter by department"
                className="min-h-[44px] sm:min-h-0 px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="All">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                value={apptStatusFilter}
                onChange={(e) => setApptStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="min-h-[44px] sm:min-h-0 px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                {['All', 'Waiting', 'Checked-In', 'Serving', 'Completed', 'Cancelled'].map((st) => (
                  <option key={st} value={st}>
                    Status: {st}
                  </option>
                ))}
              </select>
              <select
                value={apptSort}
                onChange={(e) =>
                  setApptSort(e.target.value as 'recent' | 'token' | 'wait' | 'status')
                }
                aria-label="Sort appointments"
                className="min-h-[44px] sm:min-h-0 px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="recent">Sort: Most Recent</option>
                <option value="token">Sort: Token Number</option>
                <option value="wait">Sort: Est. Wait Time</option>
                <option value="status">Sort: Queue Status</option>
              </select>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left font-medium px-5 py-3">Token</th>
                      <th className="text-left font-medium px-5 py-3">Patient</th>
                      <th className="text-left font-medium px-5 py-3">Doctor &amp; Dept</th>
                      <th className="text-left font-medium px-5 py-3">Source / Slot</th>
                      <th className="text-right font-medium px-5 py-3">Est. Wait</th>
                      <th className="text-left font-medium px-5 py-3">Status</th>
                      <th className="text-right font-medium px-5 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredAppointments.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-5 py-8 text-center text-sm text-slate-500">
                          No appointments match the selected filters.
                        </td>
                      </tr>
                    ) : (
                      filteredAppointments.map((a) => (
                        <tr key={a.id}>
                          <td className="px-5 py-3 font-mono font-semibold text-slate-900">
                            {a.token_number}
                          </td>
                          <td className="px-5 py-3">
                            <div className="text-slate-900 font-medium">{a.patient_name}</div>
                            {a.patient_phone && (
                              <div className="text-xs font-mono text-slate-500">
                                {a.patient_phone}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-3 text-xs text-slate-700">
                            {a.doctor_name} · {a.department_name}
                          </td>
                          <td className="px-5 py-3 text-xs text-slate-600">
                            {a.is_walkin ? 'Walk-In · ' : 'App · '}
                            <span className="font-mono">{a.slot_time}</span>
                          </td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-800">
                            {a.estimated_wait_min} min
                          </td>
                          <td className="px-5 py-3">
                            <StatusBadge status={a.token_status} />
                          </td>
                          <td className="px-5 py-3 text-right space-x-2 whitespace-nowrap">
                            {a.token_status === 'Waiting' && hasPerm('can_scan_qr') && (
                              <button
                                type="button"
                                onClick={() => handleVerifyCheckIn({ token_id: a.token_id })}
                                className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                              >
                                Check In
                              </button>
                            )}
                            {(a.token_status === 'Waiting' || a.token_status === 'Checked-In') && (
                              <button
                                type="button"
                                onClick={() =>
                                  setCancelConfirm({
                                    apptId: a.id,
                                    label: `${a.token_number} (${a.patient_name})`,
                                  })
                                }
                                className="text-xs font-medium text-rose-700 hover:underline cursor-pointer"
                              >
                                Cancel
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-200">
                {filteredAppointments.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    No appointments match the selected filters.
                  </div>
                ) : (
                  filteredAppointments.map((a) => (
                    <div key={a.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">
                              {a.token_number}
                            </span>
                            <StatusBadge status={a.token_status} />
                          </div>
                          <div className="text-sm font-medium text-slate-900 mt-1">
                            {a.patient_name}
                          </div>
                          <div className="text-xs text-slate-500">
                            {a.doctor_name} · {a.department_name}
                          </div>
                        </div>
                        <div className="text-right text-xs font-mono tabular-nums">
                          <div className="text-slate-500">{a.slot_time}</div>
                          <div className="font-semibold text-[#0F4C81] mt-0.5">
                            ~{a.estimated_wait_min}m
                          </div>
                        </div>
                      </div>

                      {(a.token_status === 'Waiting' || a.token_status === 'Checked-In') && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {a.token_status === 'Waiting' && hasPerm('can_scan_qr') && (
                            <button
                              type="button"
                              onClick={() => handleVerifyCheckIn({ token_id: a.token_id })}
                              className="px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 rounded-md cursor-pointer"
                            >
                              Check In
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setCancelConfirm({
                                apptId: a.id,
                                label: `${a.token_number} (${a.patient_name})`,
                              })
                            }
                            className="px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 rounded-md cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* 6. DOCTOR AVAILABILITY */}
        {section === 'availability' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Doctor Availability</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Update doctor status across Available, In Consultation, On break, Away, or Offline.
                AI waiting times recalculate automatically.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {doctors.map((d) => (
                <div
                  key={d.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <DoctorAvatar src={d.avatar_url} name={d.name} sizeClass="w-12 h-12" />
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-slate-900 truncate">{d.name}</h3>
                        <p className="text-xs text-slate-500">
                          {d.department_name} · {d.specialization}
                        </p>
                        <p className="text-xs font-mono text-slate-500 mt-0.5">
                          Shift {d.schedule_start}–{d.schedule_end} · {d.avg_consult_min} min avg
                        </p>
                      </div>
                    </div>
                    <StatusBadge status={d.status} />
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-1.5">
                    {DOCTOR_STATUSES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleStatusChange(d.id, st)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          d.status === st
                            ? 'bg-[#0F4C81] text-white border-[#0F4C81]'
                            : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 7. WALK-IN REGISTRATION */}
        {section === 'walkin' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Walk-in Patient Registration</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Register patients arriving at the hospital desk without a mobile app booking,
                generate their queue token, and add them directly to the live queue.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
              <form
                onSubmit={handleWalkinSubmit}
                className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
              >
                <h2 className="text-base font-semibold text-slate-900">Walk-In Intake Form</h2>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Patient Full Name
                  </label>
                  <input
                    required
                    minLength={2}
                    value={walkinName}
                    onChange={(e) => setWalkinName(e.target.value)}
                    placeholder="e.g., Muhammad Tariq"
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone Number (Optional)
                  </label>
                  <input
                    value={walkinPhone}
                    onChange={(e) => setWalkinPhone(e.target.value)}
                    placeholder="e.g., 0300-5551234"
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                  <select
                    value={walkinDeptId}
                    onChange={(e) => {
                      const nextDept = Number(e.target.value);
                      setWalkinDeptId(nextDept);
                      const firstDoc = doctors.find((d) => d.department_id === nextDept);
                      setWalkinDoctorId(firstDoc ? firstDoc.id : '');
                    }}
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {departments.map((dep) => (
                      <option key={dep.id} value={dep.id}>
                        {dep.name} (Prefix {dep.token_prefix})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Select Doctor
                  </label>
                  <select
                    required
                    value={walkinDoctorId}
                    onChange={(e) => setWalkinDoctorId(Number(e.target.value))}
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {walkinDoctors.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.name} — {doc.status} ({doc.avg_consult_min} min avg)
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                  <input
                    type="checkbox"
                    checked={walkinAutoCheckIn}
                    onChange={(e) => setWalkinAutoCheckIn(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Mark immediately as Checked-In (patient is present at OPD)</span>
                </label>

                <button
                  type="submit"
                  disabled={walkinBusy || walkinDoctors.length === 0}
                  className="w-full min-h-[44px] py-2.5 px-4 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {walkinBusy ? 'Issuing Queue Token...' : 'Generate Token & Add to Queue'}
                </button>
              </form>

              {/* Issued Walk-In Token Slip */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
                {walkinReceipt ? (
                  <div className="space-y-5">
                    <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
                      <div>
                        <p className="text-xs text-slate-500">Issued Walk-In OPD Slip</p>
                        <h3 className="text-xl font-bold text-slate-900 mt-0.5">
                          {walkinReceipt.patient_name}
                        </h3>
                        <p className="text-xs text-slate-500">
                          {walkinReceipt.department_name} · {walkinReceipt.doctor_name}
                        </p>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-slate-500">Token</div>
                        <div className="text-3xl font-bold font-mono text-[#0F4C81]">
                          {walkinReceipt.token.token_number}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3 text-xs">
                      <div>
                        <div className="text-slate-500">Queue Status</div>
                        <div className="mt-1">
                          <StatusBadge status={walkinReceipt.token.status} />
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">AI Est. Wait</div>
                        <div className="font-mono font-semibold text-slate-900 mt-1">
                          ~{walkinReceipt.token.estimated_wait_min} min
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Est. Turn Time</div>
                        <div className="font-mono font-semibold text-slate-900 mt-1">
                          {walkinReceipt.token.recommended_arrival_time}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-center py-4 bg-slate-50 border border-slate-200 rounded-lg">
                      <QRCodeSVG
                        value={walkinReceipt.token.qr_secret}
                        size={136}
                        bgColor="#f8fafc"
                        fgColor="#0f172a"
                      />
                      <span className="mt-2 font-mono text-[11px] text-slate-600 break-all text-center px-2">
                        {walkinReceipt.token.qr_secret}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="w-full min-h-[44px] sm:min-h-0 py-2 px-4 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      Print Token Slip
                    </button>
                  </div>
                ) : (
                  <EmptyState
                    title="No Walk-In Slip Issued Yet"
                    description="Submit the walk-in intake form to generate a queue token slip and QR code for the patient."
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {/* 8. DAILY REPORTS */}
        {section === 'reports' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Daily OPD Reports</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Department throughput, walk-in vs online breakdown, and consultation durations.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="min-h-[44px] sm:min-h-0 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                />
                <button
                  type="button"
                  onClick={exportDailyCsv}
                  disabled={!dailyReport}
                  className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {dailyReport && (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
                  <KpiCard label="Total Visits" value={dailyReport.totals.total_appointments} />
                  <KpiCard
                    label="Walk-Ins / Online"
                    value={`${dailyReport.totals.walkin_count} / ${dailyReport.totals.online_count}`}
                  />
                  <KpiCard label="Completed" value={dailyReport.totals.completed} tone="success" />
                  <KpiCard
                    label="Avg Actual Wait"
                    value={`${dailyReport.totals.avg_wait_min}m`}
                    tone="primary"
                  />
                  <KpiCard label="Avg Consult" value={`${dailyReport.totals.avg_consult_min}m`} />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 font-semibold text-sm text-slate-900">
                      Department Breakdown
                    </div>
                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="text-left font-medium px-4 py-2.5">Department</th>
                            <th className="text-right font-medium px-4 py-2.5">Total</th>
                            <th className="text-right font-medium px-4 py-2.5">Walk-Ins</th>
                            <th className="text-right font-medium px-4 py-2.5">Completed</th>
                            <th className="text-right font-medium px-4 py-2.5">Avg Wait</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {dailyReport.departmentBreakdown.map((row) => (
                            <tr key={row.department_name}>
                              <td className="px-4 py-2.5 font-medium text-slate-900">
                                {row.department_name}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                {row.total}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                {row.walkins}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                {row.completed}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                {row.avg_est_wait}m
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="sm:hidden divide-y divide-slate-100">
                      {dailyReport.departmentBreakdown.map((row) => (
                        <div key={row.department_name} className="p-4 space-y-1.5 text-xs">
                          <div className="font-semibold text-slate-900">{row.department_name}</div>
                          <div className="grid grid-cols-4 gap-2 font-mono tabular-nums text-slate-600">
                            <div>Tot: {row.total}</div>
                            <div>Walk: {row.walkins}</div>
                            <div>Done: {row.completed}</div>
                            <div>{row.avg_est_wait}m</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 font-semibold text-sm text-slate-900">
                      Doctor Throughput
                    </div>
                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="text-left font-medium px-4 py-2.5">Doctor</th>
                            <th className="text-left font-medium px-4 py-2.5">Status</th>
                            <th className="text-right font-medium px-4 py-2.5">Waiting</th>
                            <th className="text-right font-medium px-4 py-2.5">Done</th>
                            <th className="text-right font-medium px-4 py-2.5">Avg Dur</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {dailyReport.doctorThroughput.map((row) => (
                            <tr key={row.doctor_name}>
                              <td className="px-4 py-2.5 font-medium text-slate-900">
                                {row.doctor_name}
                              </td>
                              <td className="px-4 py-2.5">
                                <StatusBadge status={row.status} />
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                {row.waiting_now}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                {row.completed_today}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                {row.avg_actual_duration}m
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="sm:hidden divide-y divide-slate-100">
                      {dailyReport.doctorThroughput.map((row) => (
                        <div key={row.doctor_name} className="p-4 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{row.doctor_name}</span>
                            <StatusBadge status={row.status} />
                          </div>
                          <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-slate-600">
                            <div>Wait: {row.waiting_now}</div>
                            <div>Done: {row.completed_today}</div>
                            <div>Avg: {row.avg_actual_duration}m</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Cancel Appointment Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(cancelConfirm)}
        title="Cancel Patient Appointment?"
        message={
          cancelConfirm
            ? `Are you sure you want to cancel queue token ${cancelConfirm.label}? All remaining wait times will be recalculated.`
            : ''
        }
        confirmLabel="Cancel Appointment"
        cancelLabel="Keep Active"
        destructive
        busy={cancelBusy}
        onConfirm={confirmCancelAppointment}
        onCancel={() => setCancelConfirm(null)}
      />
    </div>
  );
}
