import React from 'react';
import {
  BarChart3,
  ClipboardList,
  Download,
  KeyRound,
  LayoutDashboard,
  Menu,
  Settings,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  AuthUser,
  DailyReportResponse,
  Department,
  Doctor,
  PasswordResetRequest,
  StaffAccount,
  StaffPermission,
  SystemSettings,
} from '../types';
import { DoctorAvatar } from './DoctorAvatar';
import { ConfirmDialog, KpiCard, StatusBadge } from './ui/UiPrimitives';

interface AdminPanelViewProps {
  user: AuthUser | null;
  token: string | null;
  onAuthSuccess: (token: string, user: AuthUser) => void;
  onSignOut: () => void;
  onSwitchTab: (tab: 'live' | 'patient' | 'staff' | 'admin' | 'ai-lab') => void;
  refreshSignal: number;
  onToast?: (type: 'ok' | 'err' | 'info', text: string) => void;
}

type AdminSection = 'overview' | 'catalog' | 'staff' | 'reports' | 'settings';

const PERMISSION_LABELS: { key: StaffPermission; label: string }[] = [
  { key: 'can_scan_qr', label: 'Scan QR & Check In' },
  { key: 'can_register_walkin', label: 'Register Walk-In' },
  { key: 'can_manage_queue', label: 'Call Next / Manage Queue' },
  { key: 'can_update_doctor_status', label: 'Update Doctor Status' },
  { key: 'can_manage_appointments', label: 'Manage Appointments' },
  { key: 'can_view_reports', label: 'View Daily Reports' },
];

export function AdminPanelView({
  user,
  token,
  onAuthSuccess,
  onSignOut,
  onSwitchTab,
  refreshSignal,
  onToast,
}: AdminPanelViewProps) {
  const [setupStatus, setSetupStatus] = React.useState<{
    hasAdmin: boolean;
    passcodeRequired: boolean;
  } | null>(null);
  const [authMode, setAuthMode] = React.useState<'login' | 'claim' | 'forgot'>('login');
  const [resetStep, setResetStep] = React.useState<'request' | 'confirm'>('request');
  const [adminName, setAdminName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [passcode, setPasscode] = React.useState('');
  const [resetCode, setResetCode] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [authError, setAuthError] = React.useState('');
  const [authNotice, setAuthNotice] = React.useState('');
  const [authBusy, setAuthBusy] = React.useState(false);

  const [section, setSection] = React.useState<AdminSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [confirmAction, setConfirmAction] = React.useState<{
    type: 'dept' | 'doctor' | 'staff';
    id: number;
    label: string;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = React.useState(false);
  const [departments, setDepartments] = React.useState<Department[]>([]);
  const [doctors, setDoctors] = React.useState<Doctor[]>([]);
  const [staffAccounts, setStaffAccounts] = React.useState<StaffAccount[]>([]);
  const [resetRequests, setResetRequests] = React.useState<PasswordResetRequest[]>([]);
  const [issuedCodes, setIssuedCodes] = React.useState<
    Record<number, { code: string; expires_at: string; email: string; name: string }>
  >({});

  const [reportDate, setReportDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [dailyReport, setDailyReport] = React.useState<DailyReportResponse | null>(null);

  const [settings, setSettings] = React.useState<SystemSettings>({
    hospital_name: 'MedQueue General Hospital — Outpatient Department',
    opd_open_time: '09:00',
    opd_close_time: '16:00',
    slot_duration_min: '30',
    arrival_buffer_min: '10',
  });

  const [deptForm, setDeptForm] = React.useState({ name: '', token_prefix: '', description: '' });
  const [docForm, setDocForm] = React.useState({
    department_id: '',
    name: '',
    specialization: '',
    avg_consult_min: '8',
    schedule_start: '09:00',
    schedule_end: '16:00',
  });
  const [staffForm, setStaffForm] = React.useState<{
    name: string;
    email: string;
    password: string;
    phone: string;
    role: 'staff' | 'doctor' | 'admin';
    permissions: StaffPermission[];
  }>({
    name: '',
    email: '',
    password: '',
    phone: '',
    role: 'staff',
    permissions: PERMISSION_LABELS.map((p) => p.key),
  });

  const [feedback, setFeedback] = React.useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isAdmin = Boolean(token && user?.role === 'admin');

  React.useEffect(() => {
    apiRequest<{ hasAdmin: boolean; passcodeRequired: boolean }>('/api/auth/setup-status')
      .then((s) => {
        setSetupStatus(s);
        if (!s.hasAdmin) setAuthMode('claim');
      })
      .catch(() => setSetupStatus({ hasAdmin: true, passcodeRequired: false }));
  }, []);

  const loadAdminData = React.useCallback(async () => {
    if (!isAdmin || !token) return;
    const [deps, docs, staff, resets, sys, rep] = await Promise.all([
      apiRequest<Department[]>('/api/departments', { token }),
      apiRequest<Doctor[]>('/api/doctors', { token }),
      apiRequest<StaffAccount[]>('/api/staff', { token }),
      apiRequest<PasswordResetRequest[]>('/api/auth/reset-requests', { token }),
      apiRequest<SystemSettings>('/api/settings', { token }),
      apiRequest<DailyReportResponse>(`/api/reports/daily?date=${reportDate}`, { token }),
    ]);
    setDepartments(deps);
    setDoctors(docs);
    setStaffAccounts(staff);
    setResetRequests(resets);
    setSettings(sys);
    setDailyReport(rep);
    if (deps.length > 0 && !docForm.department_id) {
      setDocForm((f) => ({ ...f, department_id: String(deps[0].id) }));
    }
  }, [isAdmin, token, reportDate, docForm.department_id]);

  React.useEffect(() => {
    loadAdminData();
  }, [loadAdminData, refreshSignal]);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setAuthBusy(true);
    try {
      const endpoint = authMode === 'claim' ? '/api/auth/claim-admin' : '/api/auth/login';
      const body =
        authMode === 'claim'
          ? { name: adminName, email, password, passcode }
          : { email, password, portal: 'admin' };
      const res = await apiRequest<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body,
      });
      if (res.user.role !== 'admin') {
        setAuthError('Administrator access required. Staff and doctors should sign in via Staff Console.');
        return;
      }
      onAuthSuccess(res.token, res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Administrator sign in failed');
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
            passcode,
            new_password: newPassword,
          },
        });
        setAuthNotice(res.message);
        setResetCode('');
        setPasscode('');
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

  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setFeedback(null);
    try {
      await apiRequest('/api/departments', { method: 'POST', token, body: deptForm });
      setDeptForm({ name: '', token_prefix: '', description: '' });
      setFeedback({ type: 'ok', text: 'Department added.' });
      onToast?.('ok', 'Department added.');
      await loadAdminData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const handleDeleteDepartment = async (deptId: number) => {
    if (!token) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/departments/${deptId}`, { method: 'DELETE', token });
      setFeedback({ type: 'ok', text: 'Department removed.' });
      onToast?.('ok', 'Department removed.');
      await loadAdminData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const handleAddDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setFeedback(null);
    try {
      await apiRequest('/api/doctors', {
        method: 'POST',
        token,
        body: {
          ...docForm,
          department_id: Number(docForm.department_id),
          avg_consult_min: Number(docForm.avg_consult_min),
        },
      });
      setDocForm((f) => ({ ...f, name: '', specialization: '', avg_consult_min: '8' }));
      setFeedback({ type: 'ok', text: 'Doctor added to clinic roster.' });
      await loadAdminData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed' });
    }
  };

  const handleUpdateDoctorSchedule = async (doc: Doctor) => {
    if (!token) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/doctors/${doc.id}`, {
        method: 'PATCH',
        token,
        body: {
          schedule_start: doc.schedule_start,
          schedule_end: doc.schedule_end,
          avg_consult_min: doc.avg_consult_min,
        },
      });
      setFeedback({ type: 'ok', text: `Updated schedule for ${doc.name}.` });
      await loadAdminData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Schedule update failed' });
    }
  };

  const handleDeleteDoctor = async (doctorId: number) => {
    if (!token) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/doctors/${doctorId}`, { method: 'DELETE', token });
      setFeedback({ type: 'ok', text: 'Doctor removed from roster.' });
      onToast?.('ok', 'Doctor removed from roster.');
      await loadAdminData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setFeedback(null);
    try {
      await apiRequest('/api/staff', { method: 'POST', token, body: staffForm });
      setStaffForm({
        name: '',
        email: '',
        password: '',
        phone: '',
        role: 'staff',
        permissions: PERMISSION_LABELS.map((p) => p.key),
      });
      setFeedback({ type: 'ok', text: 'Staff account provisioned.' });
      onToast?.('ok', 'Staff account provisioned.');
      await loadAdminData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const handleToggleStaffPerm = async (account: StaffAccount, perm: StaffPermission) => {
    if (!token) return;
    const has = account.permissions.includes(perm);
    const nextPerms = has
      ? account.permissions.filter((p) => p !== perm)
      : [...account.permissions, perm];
    try {
      await apiRequest(`/api/staff/${account.id}`, {
        method: 'PATCH',
        token,
        body: { permissions: nextPerms },
      });
      await loadAdminData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Update failed' });
    }
  };

  const handleToggleStaffActive = async (account: StaffAccount) => {
    if (!token) return;
    try {
      await apiRequest(`/api/staff/${account.id}`, {
        method: 'PATCH',
        token,
        body: { is_active: !account.is_active },
      });
      onToast?.('info', `Account ${account.is_active ? 'disabled' : 'activated'}.`);
      await loadAdminData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Update failed' });
    }
  };

  const handleDeleteStaff = async (id: number) => {
    if (!token) return;
    try {
      await apiRequest(`/api/staff/${id}`, { method: 'DELETE', token });
      setFeedback({ type: 'ok', text: 'Staff account removed.' });
      onToast?.('ok', 'Staff account removed.');
      await loadAdminData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const executeConfirmedDelete = async () => {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      if (confirmAction.type === 'dept') await handleDeleteDepartment(confirmAction.id);
      if (confirmAction.type === 'doctor') await handleDeleteDoctor(confirmAction.id);
      if (confirmAction.type === 'staff') await handleDeleteStaff(confirmAction.id);
      setConfirmAction(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleIssueResetCode = async (userId: number) => {
    if (!token) return;
    setFeedback(null);
    try {
      const res = await apiRequest<{
        user_id: number;
        name: string;
        email: string;
        code: string;
        expires_at: string;
      }>(`/api/auth/reset-requests/${userId}/issue-code`, {
        method: 'POST',
        token,
        body: {},
      });
      setIssuedCodes((prev) => ({
        ...prev,
        [userId]: {
          code: res.code,
          expires_at: res.expires_at,
          email: res.email,
          name: res.name,
        },
      }));
      setFeedback({
        type: 'ok',
        text: `One-time 6-digit reset code issued for ${res.name} (${res.email}).`,
      });
      await loadAdminData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to issue recovery code',
      });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setFeedback(null);
    try {
      const updated = await apiRequest<SystemSettings>('/api/settings', {
        method: 'PATCH',
        token,
        body: settings,
      });
      setSettings(updated);
      setFeedback({ type: 'ok', text: 'Hospital schedule & system settings saved.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save' });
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
  };

  if (!isAdmin) {
    if (token && user && user.role !== 'admin') {
      return (
        <div className="max-w-lg mx-auto py-8">
          <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-5">
            <div>
              <p className="text-xs font-medium text-slate-500">Smart OPD · Hospital Administration</p>
              <h1 className="text-2xl font-bold text-slate-900 mt-1">Administrator Access Only</h1>
              <p className="text-sm text-slate-600 mt-2">
                You are currently signed in as <span className="font-semibold">{user.name}</span> (
                <span className="font-mono text-xs">{user.email}</span> · {user.role}). Sign out
                to log in with a Hospital Administrator account.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onSwitchTab(user.role === 'patient' ? 'patient' : 'staff')}
                className="px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                {user.role === 'patient' ? 'Open Patient Portal' : 'Open Staff Console'}
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="px-4 py-2.5 text-xs font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg whitespace-nowrap"
              >
                Sign Out & Switch to Admin Login
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="max-w-lg mx-auto py-8">
        <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          <div>
            <p className="text-xs font-medium text-slate-500">Smart OPD · Separate Admin Portal</p>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">
              {authMode === 'claim'
                ? 'Initial Hospital Admin Setup'
                : authMode === 'forgot'
                ? 'Administrator Password Reset'
                : 'Hospital Administrator Sign In'}
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              {authMode === 'claim'
                ? 'Claim the initial administrator account to manage departments, doctors, staff accounts, and hospital settings.'
                : authMode === 'forgot'
                ? 'Reset the Administrator password using a 6-digit recovery code or the configured Admin Setup Passcode.'
                : 'Dedicated sign-in for Hospital Administrators. Staff and doctors sign in separately under Staff Console.'}
            </p>
          </div>

          {setupStatus && !setupStatus.hasAdmin && authMode !== 'forgot' && (
            <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('claim');
                  setAuthError('');
                  setAuthNotice('');
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                  authMode === 'claim' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Claim Initial Admin
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError('');
                  setAuthNotice('');
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                  authMode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Admin Sign In
              </button>
            </div>
          )}

          {authMode !== 'forgot' ? (
            <form onSubmit={handleAuth} className="space-y-4">
              {authMode === 'claim' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Administrator Name
                  </label>
                  <input
                    required
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    placeholder="e.g., Hospital Administrator"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admin Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@gmail.com"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700">Password</label>
                  {authMode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('forgot');
                        setResetStep('request');
                        setAuthError('');
                        setAuthNotice('');
                      }}
                      className="text-xs font-medium text-[#0F4C81] hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  required
                  type="password"
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter admin password"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                />
              </div>

              {authMode === 'claim' && setupStatus?.passcodeRequired && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Hospital Setup Passcode
                  </label>
                  <input
                    required
                    type="password"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Configured ADMIN_PASSCODE"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                  />
                </div>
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
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors disabled:opacity-60"
              >
                {authBusy
                  ? 'Authenticating...'
                  : authMode === 'claim'
                  ? 'Claim Admin & Open Admin Panel'
                  : 'Sign In as Administrator'}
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
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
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
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                    resetStep === 'confirm' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  2. Verify & Reset
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admin Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@gmail.com"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                />
              </div>

              {resetStep === 'confirm' && (
                <>
                  {setupStatus?.passcodeRequired ? (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Admin Setup Passcode
                      </label>
                      <input
                        type="password"
                        value={passcode}
                        onChange={(e) => setPasscode(e.target.value)}
                        placeholder="Configured ADMIN_PASSCODE"
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                      />
                    </div>
                  ) : null}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      6-Digit Recovery Code {setupStatus?.passcodeRequired ? '(or use passcode above)' : ''}
                    </label>
                    <input
                      required={!setupStatus?.passcodeRequired || !passcode}
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value)}
                      placeholder="e.g., 482910"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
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
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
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
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors disabled:opacity-60"
              >
                {authBusy
                  ? 'Processing...'
                  : resetStep === 'request'
                  ? 'Submit Password Reset Request'
                  : 'Update Administrator Password'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError('');
                  setAuthNotice('');
                }}
                className="w-full py-2 px-4 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Back to Admin Sign In
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const adminNavItems: {
    id: AdminSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'overview', label: 'Admin Overview', icon: LayoutDashboard },
    { id: 'catalog', label: 'Departments & Doctors', icon: ClipboardList },
    { id: 'staff', label: 'Staff & Permissions', icon: ShieldCheck },
    { id: 'reports', label: 'System Reports', icon: BarChart3 },
    { id: 'settings', label: 'Hospital Settings', icon: Settings },
  ];

  const activeAdminLabel = adminNavItems.find((i) => i.id === section)?.label || 'Admin Overview';

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* Mobile/Tablet Collapsible Sidebar Header */}
      <div className="lg:hidden w-full bg-white border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-slate-500 truncate">Admin Panel · {user?.name}</div>
          <div className="text-sm font-semibold text-slate-900 truncate">{activeAdminLabel}</div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen((v) => !v)}
          className="min-h-[44px] inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0 cursor-pointer"
        >
          {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          <span>{mobileNavOpen ? 'Close Menu' : 'Admin Menu'}</span>
        </button>
      </div>

      <aside
        className={`${
          mobileNavOpen ? 'block' : 'hidden'
        } lg:block w-full lg:w-64 shrink-0 bg-white border border-slate-200 rounded-xl p-4 space-y-5`}
      >
        <div className="px-2 hidden lg:block">
          <div className="text-sm font-bold text-slate-900">Smart OPD — Admin Panel</div>
          <div className="text-xs text-slate-500 mt-0.5 truncate">
            {user?.name} · {user?.email}
          </div>
        </div>

        <div className="space-y-1">
          <div className="px-2 pb-1 text-[11px] font-semibold text-slate-400">Administration</div>
          {adminNavItems.map((item) => {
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

        {section === 'overview' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Hospital Administration Overview</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {settings.hospital_name} · Hours {settings.opd_open_time}–{settings.opd_close_time}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
              <KpiCard label="Departments" value={departments.length} />
              <KpiCard label="Active Doctors" value={doctors.length} />
              <KpiCard label="Staff Accounts" value={staffAccounts.length} />
              <KpiCard
                label="Today's Visits"
                value={dailyReport?.totals.total_appointments ?? 0}
                tone="primary"
              />
              <KpiCard
                label="Password Requests"
                value={resetRequests.length}
                tone="warning"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
                <h2 className="text-base font-semibold text-slate-900">Administrator Tasks</h2>
                <div className="space-y-2 text-sm text-slate-600">
                  <div className="flex items-center justify-between gap-2 py-2 border-b border-slate-100">
                    <span>Create and manage staff &amp; doctor accounts</span>
                    <button
                      type="button"
                      onClick={() => setSection('staff')}
                      className="text-xs font-medium text-[#0F4C81] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Open Staff
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-2 border-b border-slate-100">
                    <span>Add or remove departments and doctors</span>
                    <button
                      type="button"
                      onClick={() => setSection('catalog')}
                      className="text-xs font-medium text-[#0F4C81] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Manage Catalog
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-2 border-b border-slate-100">
                    <span>Manage hospital schedules &amp; settings</span>
                    <button
                      type="button"
                      onClick={() => setSection('settings')}
                      className="text-xs font-medium text-[#0F4C81] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Open Settings
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-2">
                    <span>View system-wide OPD reports &amp; export CSV</span>
                    <button
                      type="button"
                      onClick={() => setSection('reports')}
                      className="text-xs font-medium text-[#0F4C81] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      View Reports
                    </button>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-3">
                <h2 className="text-base font-semibold text-slate-900">Clinical Roster Summary</h2>
                <div className="divide-y divide-slate-100">
                  {doctors.map((d) => (
                    <div key={d.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <DoctorAvatar src={d.avatar_url} name={d.name} sizeClass="w-9 h-9" />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">{d.name}</div>
                          <div className="text-xs text-slate-500">
                            {d.department_name} · {d.schedule_start}–{d.schedule_end}
                          </div>
                        </div>
                      </div>
                      <StatusBadge status={d.status} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'catalog' && (
          <div className="space-y-6">
            <h1 className="text-2xl font-bold text-slate-900">
              Manage Departments, Doctors &amp; Schedules
            </h1>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <h2 className="text-base font-semibold text-slate-900">Hospital Departments</h2>
                <div className="divide-y divide-slate-100">
                  {departments.map((d) => (
                    <div key={d.id} className="py-2.5 flex items-center justify-between text-sm">
                      <div>
                        <span className="font-medium text-slate-900">{d.name}</span>
                        <span className="ml-2 font-mono text-xs text-slate-500">
                          Prefix {d.token_prefix}
                        </span>
                        {d.description && (
                          <p className="text-xs text-slate-500 mt-0.5">{d.description}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({ type: 'dept', id: d.id, label: d.name })
                        }
                        className="p-1.5 text-slate-400 hover:text-rose-700 rounded cursor-pointer"
                        title="Remove department"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={handleAddDepartment}
                  className="pt-4 border-t border-slate-200 space-y-3"
                >
                  <h3 className="text-xs font-semibold text-slate-700">Add Department</h3>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      required
                      placeholder="Department name"
                      value={deptForm.name}
                      onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
                      className="col-span-2 px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                    <input
                      required
                      maxLength={2}
                      placeholder="Prefix (E)"
                      value={deptForm.token_prefix}
                      onChange={(e) => setDeptForm({ ...deptForm, token_prefix: e.target.value })}
                      className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <input
                    placeholder="Short description"
                    value={deptForm.description}
                    onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium text-white bg-[#0F4C81] rounded-lg"
                  >
                    Add Department
                  </button>
                </form>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <h2 className="text-base font-semibold text-slate-900">
                  Doctors &amp; Shift Schedules
                </h2>
                <div className="divide-y divide-slate-100">
                  {doctors.map((d) => (
                    <div key={d.id} className="py-3 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <DoctorAvatar src={d.avatar_url} name={d.name} sizeClass="w-10 h-10" />
                          <div>
                            <div className="text-sm font-medium text-slate-900">{d.name}</div>
                            <div className="text-xs text-slate-500">
                              {d.department_name} · {d.specialization}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({ type: 'doctor', id: d.id, label: d.name })
                          }
                          className="p-1.5 text-slate-400 hover:text-rose-700 rounded cursor-pointer"
                          title="Remove doctor"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <input
                          type="time"
                          value={d.schedule_start}
                          onChange={(e) =>
                            setDoctors((prev) =>
                              prev.map((x) =>
                                x.id === d.id ? { ...x, schedule_start: e.target.value } : x
                              )
                            )
                          }
                          className="px-2 py-1 font-mono border border-slate-200 rounded"
                        />
                        <span className="text-slate-400">to</span>
                        <input
                          type="time"
                          value={d.schedule_end}
                          onChange={(e) =>
                            setDoctors((prev) =>
                              prev.map((x) =>
                                x.id === d.id ? { ...x, schedule_end: e.target.value } : x
                              )
                            )
                          }
                          className="px-2 py-1 font-mono border border-slate-200 rounded"
                        />
                        <input
                          type="number"
                          step="0.5"
                          min="3"
                          max="30"
                          value={d.avg_consult_min}
                          onChange={(e) =>
                            setDoctors((prev) =>
                              prev.map((x) =>
                                x.id === d.id
                                  ? { ...x, avg_consult_min: Number(e.target.value) }
                                  : x
                              )
                            )
                          }
                          className="w-16 px-2 py-1 font-mono border border-slate-200 rounded"
                        />
                        <span className="text-slate-500">min</span>
                        <button
                          type="button"
                          onClick={() => handleUpdateDoctorSchedule(d)}
                          className="px-2.5 py-1 font-medium text-[#0F4C81] bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={handleAddDoctor}
                  className="pt-4 border-t border-slate-200 space-y-3"
                >
                  <h3 className="text-xs font-semibold text-slate-700">Add Doctor</h3>
                  <select
                    value={docForm.department_id}
                    onChange={(e) => setDocForm({ ...docForm, department_id: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    placeholder="Doctor full name"
                    value={docForm.name}
                    onChange={(e) => setDocForm({ ...docForm, name: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      required
                      placeholder="Specialization"
                      value={docForm.specialization}
                      onChange={(e) => setDocForm({ ...docForm, specialization: e.target.value })}
                      className="col-span-2 px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                    <input
                      type="number"
                      step="0.5"
                      min="3"
                      max="30"
                      placeholder="Avg min"
                      value={docForm.avg_consult_min}
                      onChange={(e) => setDocForm({ ...docForm, avg_consult_min: e.target.value })}
                      className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="time"
                      value={docForm.schedule_start}
                      onChange={(e) => setDocForm({ ...docForm, schedule_start: e.target.value })}
                      className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                    <input
                      type="time"
                      value={docForm.schedule_end}
                      onChange={(e) => setDocForm({ ...docForm, schedule_end: e.target.value })}
                      className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium text-white bg-[#0F4C81] rounded-lg"
                  >
                    Add Doctor
                  </button>
                </form>
              </div>
            </div>
          </div>
        )}

        {section === 'staff' && (
          <div className="space-y-6">
            <h1 className="text-2xl font-bold text-slate-900">
              Staff Accounts &amp; Role Permissions
            </h1>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                {staffAccounts.map((acc) => (
                  <div key={acc.id} className="p-5 space-y-3">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          {acc.name}{' '}
                          <span className="font-mono text-xs text-slate-500 capitalize">
                            ({acc.role})
                          </span>
                        </div>
                        <div className="text-xs text-slate-500">{acc.email}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        {acc.id !== user?.id && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleIssueResetCode(acc.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F4C81] bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                              title="Issue one-time 6-digit password recovery code"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>Reset Code</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleStaffActive(acc)}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                                acc.is_active
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {acc.is_active ? 'Active' : 'Disabled'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmAction({
                                  type: 'staff',
                                  id: acc.id,
                                  label: `${acc.name} (${acc.email})`,
                                })
                              }
                              className="p-1.5 text-slate-400 hover:text-rose-700 cursor-pointer"
                              title="Remove account"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {issuedCodes[acc.id] && (
                      <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-xs">
                        <span className="text-slate-600">
                          One-time reset code (valid 15 min):
                        </span>
                        <span className="font-mono font-bold text-[#0F4C81] text-sm tracking-wider">
                          {issuedCodes[acc.id].code}
                        </span>
                      </div>
                    )}

                    {acc.role !== 'admin' ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                        {PERMISSION_LABELS.map((p) => (
                          <label
                            key={p.key}
                            className="inline-flex items-center gap-1.5 text-xs text-slate-700"
                          >
                            <input
                              type="checkbox"
                              checked={acc.permissions.includes(p.key)}
                              onChange={() => handleToggleStaffPerm(acc, p.key)}
                              className="rounded border-slate-300"
                            />
                            <span>{p.label}</span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Administrator has full system permissions.
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="text-base font-semibold text-slate-900">Create Staff Account</h2>
                <form onSubmit={handleCreateStaff} className="space-y-3">
                  <input
                    required
                    placeholder="Full name"
                    value={staffForm.name}
                    onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                  <input
                    required
                    type="email"
                    placeholder="Staff email"
                    value={staffForm.email}
                    onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                  <input
                    required
                    type="password"
                    minLength={6}
                    placeholder="Initial password (min 6)"
                    value={staffForm.password}
                    onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                  <select
                    value={staffForm.role}
                    onChange={(e) =>
                      setStaffForm({
                        ...staffForm,
                        role: e.target.value as 'staff' | 'doctor' | 'admin',
                      })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="staff">OPD Desk Staff / Nurse</option>
                    <option value="doctor">Doctor</option>
                    <option value="admin">Administrator</option>
                  </select>

                  {staffForm.role !== 'admin' && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-100">
                      <div className="text-xs font-medium text-slate-700">Assigned Permissions</div>
                      {PERMISSION_LABELS.map((p) => (
                        <label
                          key={p.key}
                          className="flex items-center gap-2 text-xs text-slate-600"
                        >
                          <input
                            type="checkbox"
                            checked={staffForm.permissions.includes(p.key)}
                            onChange={() =>
                              setStaffForm((prev) => ({
                                ...prev,
                                permissions: prev.permissions.includes(p.key)
                                  ? prev.permissions.filter((x) => x !== p.key)
                                  : [...prev.permissions, p.key],
                              }))
                            }
                            className="rounded border-slate-300"
                          />
                          <span>{p.label}</span>
                        </label>
                      ))}
                    </div>
                  )}

                  <button
                    type="submit"
                    className="w-full py-2 px-4 text-xs font-medium text-white bg-[#0F4C81] rounded-lg"
                  >
                    Create Account
                  </button>
                </form>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Password Recovery Requests ({resetRequests.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Pending forgot-password requests from patients and staff. Issue a one-time
                    6-digit recovery code valid for 15 minutes.
                  </p>
                </div>
              </div>
              {resetRequests.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">
                  No pending password reset requests right now.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {resetRequests.map((req) => {
                    const issued = issuedCodes[req.user_id];
                    return (
                      <div
                        key={req.id}
                        className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div>
                          <div className="text-sm font-semibold text-slate-900">
                            {req.name}{' '}
                            <span className="font-mono text-xs text-slate-500 capitalize">
                              ({req.role})
                            </span>
                          </div>
                          <div className="text-xs text-slate-500">{req.email}</div>
                        </div>

                        <div className="flex items-center gap-3">
                          {issued && (
                            <span className="px-3 py-1.5 text-xs font-mono font-bold text-[#0F4C81] bg-slate-100 border border-slate-200 rounded-md tracking-wider">
                              Code: {issued.code}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleIssueResetCode(req.user_id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-md whitespace-nowrap"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>{issued ? 'Regenerate Code' : 'Issue 6-Digit Code'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'reports' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">System-Wide OPD Reports</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Department throughput, walk-in vs online breakdown, and consultation durations.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                />
                <button
                  type="button"
                  onClick={exportDailyCsv}
                  disabled={!dailyReport}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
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

        {section === 'settings' && (
          <div className="max-w-2xl space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                Hospital Schedules &amp; System Settings
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure OPD operating hours, appointment slot duration, and AI arrival buffer.
              </p>
            </div>

            <form
              onSubmit={handleSaveSettings}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Hospital / Clinic Name
                </label>
                <input
                  required
                  value={settings.hospital_name}
                  onChange={(e) => setSettings({ ...settings, hospital_name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    OPD Opening Time
                  </label>
                  <input
                    type="time"
                    value={settings.opd_open_time}
                    onChange={(e) => setSettings({ ...settings, opd_open_time: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    OPD Closing Time
                  </label>
                  <input
                    type="time"
                    value={settings.opd_close_time}
                    onChange={(e) => setSettings({ ...settings, opd_close_time: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Default Slot Duration (minutes)
                  </label>
                  <input
                    type="number"
                    min="10"
                    max="60"
                    value={settings.slot_duration_min}
                    onChange={(e) =>
                      setSettings({ ...settings, slot_duration_min: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    AI Arrival Buffer (minutes)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="30"
                    value={settings.arrival_buffer_min}
                    onChange={(e) =>
                      setSettings({ ...settings, arrival_buffer_min: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="px-5 py-2.5 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg"
              >
                Save System Settings
              </button>
            </form>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'dept'
            ? 'Remove Hospital Department?'
            : confirmAction?.type === 'doctor'
            ? 'Remove Doctor From Roster?'
            : 'Remove Staff Account?'
        }
        message={
          confirmAction
            ? `Are you sure you want to permanently remove "${confirmAction.label}"? This action cannot be undone.`
            : ''
        }
        confirmLabel="Yes, Remove"
        cancelLabel="Cancel"
        destructive
        busy={confirmBusy}
        onConfirm={executeConfirmedDelete}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
