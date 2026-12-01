import React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  QrCode,
  Search,
  Ticket,
  User as UserIcon,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  AuthUser,
  Department,
  Doctor,
  PatientAppointment,
  PatientNotification,
  PatientProfile,
} from '../types';
import { DoctorAvatar } from './DoctorAvatar';
import { ConfirmDialog, EmptyState, StatusBadge } from './ui/UiPrimitives';

interface PatientPortalViewProps {
  user: AuthUser | null;
  token: string | null;
  onAuthSuccess: (token: string, user: AuthUser) => void;
  onUserUpdate?: (token: string, user: AuthUser) => void;
  refreshSignal: number;
  onToast?: (type: 'ok' | 'err' | 'info', text: string) => void;
}

export function PatientPortalView({
  user,
  token,
  onAuthSuccess,
  onUserUpdate,
  refreshSignal,
  onToast,
}: PatientPortalViewProps) {
  const [authMode, setAuthMode] = React.useState<'login' | 'register' | 'forgot'>('register');
  const [resetStep, setResetStep] = React.useState<'request' | 'confirm'>('request');
  const [name, setName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [resetCode, setResetCode] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [authError, setAuthError] = React.useState('');
  const [authNotice, setAuthNotice] = React.useState('');
  const [authBusy, setAuthBusy] = React.useState(false);

  const [subTab, setSubTab] = React.useState<'queue' | 'book' | 'alerts' | 'profile'>('queue');
  const [queueFilter, setQueueFilter] = React.useState<'active' | 'history'>('active');

  const [departments, setDepartments] = React.useState<Department[]>([]);
  const [doctors, setDoctors] = React.useState<Doctor[]>([]);
  const [selectedDeptId, setSelectedDeptId] = React.useState<number | null>(null);
  const [doctorSearch, setDoctorSearch] = React.useState('');
  const [selectedDoctor, setSelectedDoctor] = React.useState<Doctor | null>(null);
  const [slots, setSlots] = React.useState<{ time: string; available: boolean }[]>([]);
  const [loadingSlots, setLoadingSlots] = React.useState(false);
  const [bookingBusy, setBookingBusy] = React.useState(false);

  const [appointments, setAppointments] = React.useState<PatientAppointment[]>([]);
  const [notifications, setNotifications] = React.useState<PatientNotification[]>([]);
  const [qrInputMap, setQrInputMap] = React.useState<Record<number, string>>({});
  const [feedback, setFeedback] = React.useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [cancelTarget, setCancelTarget] = React.useState<PatientAppointment | null>(null);
  const [cancelBusy, setCancelBusy] = React.useState(false);

  const [profileName, setProfileName] = React.useState('');
  const [profilePhone, setProfilePhone] = React.useState('');
  const [profileEmail, setProfileEmail] = React.useState('');
  const [profileBusy, setProfileBusy] = React.useState(false);

  const isPatient = Boolean(token && user?.role === 'patient');

  const loadCatalog = React.useCallback(async () => {
    const [deps, docs] = await Promise.all([
      apiRequest<Department[]>('/api/departments'),
      apiRequest<Doctor[]>('/api/doctors'),
    ]);
    setDepartments(deps);
    setDoctors(docs);
  }, []);

  const loadPatientData = React.useCallback(async () => {
    if (!token || user?.role !== 'patient') return;
    try {
      const [appts, notifs, prof] = await Promise.all([
        apiRequest<PatientAppointment[]>('/api/appointments/my', { token }),
        apiRequest<PatientNotification[]>('/api/notifications/my', { token }),
        apiRequest<PatientProfile>('/api/profile/my', { token }),
      ]);
      setAppointments(appts);
      setNotifications(notifs);
      setProfileName(prof.name);
      setProfilePhone(prof.phone || '');
      setProfileEmail(prof.email);
    } catch {
      // Handled silently on refresh
    }
  }, [token, user?.role]);

  React.useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  React.useEffect(() => {
    loadPatientData();
  }, [loadPatientData, refreshSignal]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setAuthBusy(true);
    try {
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        authMode === 'register'
          ? { name, phone, email, password }
          : { email, password, portal: 'patient' };
      const res = await apiRequest<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body,
      });
      if (res.user.role !== 'patient') {
        setAuthError('This account is a staff/admin account. Please use Staff Console or Admin Panel.');
        return;
      }
      onAuthSuccess(res.token, res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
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
          body: { email, code: resetCode, new_password: newPassword },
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

  const openSlotsForDoctor = async (doc: Doctor) => {
    setSelectedDoctor(doc);
    setLoadingSlots(true);
    setFeedback(null);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const data = await apiRequest<{ time: string; available: boolean }[]>(
        `/api/doctors/${doc.id}/slots?date=${today}`
      );
      setSlots(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load slots';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    } finally {
      setLoadingSlots(false);
    }
  };

  const bookAppointment = async (slotTime: string) => {
    if (!selectedDoctor || !token || bookingBusy) return;
    setFeedback(null);
    setBookingBusy(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const res = await apiRequest<{ token: { token_number: string; estimated_wait_min: number } }>(
        '/api/appointments',
        {
          method: 'POST',
          token,
          body: {
            doctor_id: selectedDoctor.id,
            appointment_date: today,
            slot_time: slotTime,
          },
        }
      );
      setSelectedDoctor(null);
      await loadPatientData();
      setQueueFilter('active');
      setSubTab('queue');
      const okMsg = `Token ${res.token.token_number} confirmed (AI est. wait: ${res.token.estimated_wait_min} min).`;
      setFeedback({ type: 'ok', text: okMsg });
      onToast?.('ok', okMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Booking failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    } finally {
      setBookingBusy(false);
    }
  };

  const verifyCheckIn = async (tokenId: number, qrCode: string) => {
    if (!token) return;
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string; token_number: string }>(
        '/api/checkin/verify',
        {
          method: 'POST',
          token,
          body: { token_id: tokenId, qr_code: qrCode },
        }
      );
      const okMsg = `${res.message} (${res.token_number})`;
      setFeedback({ type: 'ok', text: okMsg });
      onToast?.('ok', okMsg);
      await loadPatientData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'QR verification failed';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    }
  };

  const confirmCancelAppointment = async () => {
    if (!token || !cancelTarget) return;
    setFeedback(null);
    setCancelBusy(true);
    try {
      await apiRequest(`/api/appointments/${cancelTarget.id}/cancel`, { method: 'POST', token });
      setCancelTarget(null);
      const okMsg = 'Appointment cancelled and queue updated.';
      setFeedback({ type: 'ok', text: okMsg });
      onToast?.('ok', okMsg);
      await loadPatientData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to cancel appointment';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    } finally {
      setCancelBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setProfileBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser; phone: string }>(
        '/api/profile/my',
        {
          method: 'PATCH',
          token,
          body: { name: profileName, phone: profilePhone },
        }
      );
      onUserUpdate?.(res.token, res.user);
      setProfileName(res.user.name);
      setProfilePhone(res.phone);
      const okMsg = 'Patient profile updated.';
      setFeedback({ type: 'ok', text: okMsg });
      onToast?.('ok', okMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update profile';
      setFeedback({ type: 'err', text: msg });
      onToast?.('err', msg);
    } finally {
      setProfileBusy(false);
    }
  };

  if (!isPatient) {
    return (
      <div className="max-w-4xl mx-auto py-4 sm:py-8 grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
        {/* Mobile-friendly Onboarding Summary */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <p className="text-xs font-medium text-[#0F4C81]">Smart OPD · Patient Experience</p>
            <h2 className="text-xl font-bold text-slate-900 mt-1">
              Wait Remotely. Arrive Right on Time.
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">
              Skip crowded outpatient waiting rooms with live virtual tokens and AI-predicted arrival windows.
            </p>
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex items-start gap-3">
              <Calendar className="w-4 h-4 text-[#0F4C81] shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-slate-900">1. Book Your OPD Slot</div>
                <p className="text-xs text-slate-500">
                  Search doctors by department and reserve an instant consultation slot.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Clock className="w-4 h-4 text-[#0F4C81] shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-slate-900">2. Track Live AI Wait Time</div>
                <p className="text-xs text-slate-500">
                  See patients ahead, live queue position, and recommended hospital arrival time.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <QrCode className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-slate-900">3. QR Arrival Check-In</div>
                <p className="text-xs text-slate-500">
                  Scan or enter the reception QR upon arrival to confirm your spot in the bay.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Auth Card */}
        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div>
            <p className="text-xs font-medium text-slate-500">Modules 1, 2 &amp; 4 · Patient Portal</p>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">
              {authMode === 'register'
                ? 'Create Patient Account'
                : authMode === 'forgot'
                ? 'Reset Patient Password'
                : 'Patient Sign In'}
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              {authMode === 'forgot'
                ? 'Request a password reset and enter the 6-digit recovery code issued by the OPD Administrator.'
                : 'Book OPD appointments, receive your live virtual queue token, and verify arrival with QR check-in.'}
            </p>
          </div>

          {authMode !== 'forgot' ? (
            <>
              <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setAuthError('');
                    setAuthNotice('');
                  }}
                  className={`flex-1 min-h-[44px] sm:min-h-0 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    authMode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Register Patient
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setAuthError('');
                    setAuthNotice('');
                  }}
                  className={`flex-1 min-h-[44px] sm:min-h-0 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    authMode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Sign In
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-4">
                {authMode === 'register' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Full Name
                      </label>
                      <input
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g., Ali Raza"
                        className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Phone Number
                      </label>
                      <input
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="0300-1234567"
                        className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email Address
                  </label>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="patient@example.com"
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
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
                        className="text-xs font-medium text-[#0F4C81] hover:underline cursor-pointer"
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
                    placeholder="Minimum 6 characters"
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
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
                  {authBusy
                    ? 'Submitting...'
                    : authMode === 'register'
                    ? 'Create Account & Enter Portal'
                    : 'Sign In to Patient Portal'}
                </button>
              </form>
            </>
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
                  2. Enter Reset Code
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Registered Email Address
                </label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="patient@example.com"
                  className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
                />
              </div>

              {resetStep === 'confirm' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      6-Digit Recovery Code
                    </label>
                    <input
                      required
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value)}
                      placeholder="e.g., 482910"
                      className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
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
                      className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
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

  const activeAppointments = appointments.filter((a) =>
    ['Waiting', 'Checked-In', 'Serving'].includes(a.token_status)
  );
  const historyAppointments = appointments.filter(
    (a) => !['Waiting', 'Checked-In', 'Serving'].includes(a.token_status)
  );
  const displayedAppointments =
    queueFilter === 'active' ? activeAppointments : historyAppointments;

  const searchLower = doctorSearch.trim().toLowerCase();
  const filteredDoctors = doctors.filter((d) => {
    const matchesDept = selectedDeptId === null || d.department_id === selectedDeptId;
    const matchesQuery =
      !searchLower ||
      d.name.toLowerCase().includes(searchLower) ||
      d.department_name.toLowerCase().includes(searchLower) ||
      d.specialization.toLowerCase().includes(searchLower);
    return matchesDept && matchesQuery;
  });

  const tabs: {
    id: 'queue' | 'book' | 'alerts' | 'profile';
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    {
      id: 'queue',
      label: `My Queue (${activeAppointments.length})`,
      mobileLabel: 'Queue',
      icon: Ticket,
      badge: activeAppointments.length,
    },
    { id: 'book', label: 'Book Slot', mobileLabel: 'Book', icon: Calendar },
    {
      id: 'alerts',
      label: `Alerts (${notifications.length})`,
      mobileLabel: 'Alerts',
      icon: Bell,
      badge: notifications.length,
    },
    { id: 'profile', label: 'Profile', mobileLabel: 'Profile', icon: UserIcon },
  ];

  return (
    <div className="space-y-6 pb-20 md:pb-0">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500">Patient Portal · {user?.name}</p>
          <h1 className="text-2xl font-bold text-slate-900 mt-0.5">
            Appointments &amp; Live Queue Ticket
          </h1>
        </div>

        {/* Desktop Sub-Nav */}
        <div className="hidden md:flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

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

      {/* Sub-Tab 1: My Queue & History */}
      {subTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-fit">
              <button
                type="button"
                onClick={() => setQueueFilter('active')}
                className={`flex-1 sm:flex-initial px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  queueFilter === 'active'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Active Queue ({activeAppointments.length})
              </button>
              <button
                type="button"
                onClick={() => setQueueFilter('history')}
                className={`flex-1 sm:flex-initial px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  queueFilter === 'history'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Appointment History ({historyAppointments.length})
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSubTab('book')}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg cursor-pointer"
            >
              Book New Appointment
            </button>
          </div>

          {displayedAppointments.length === 0 ? (
            <EmptyState
              title={
                queueFilter === 'active'
                  ? 'No active queue tokens'
                  : 'No past appointment history yet'
              }
              description={
                queueFilter === 'active'
                  ? 'Book an outpatient slot to receive your virtual queue token and AI waiting-time forecast.'
                  : 'Completed and cancelled OPD appointments will appear here for your records.'
              }
              action={
                queueFilter === 'active' ? (
                  <button
                    type="button"
                    onClick={() => setSubTab('book')}
                    className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-medium text-white bg-[#0F4C81] rounded-lg hover:bg-[#0c3d68] cursor-pointer"
                  >
                    Browse Doctors &amp; Slots
                  </button>
                ) : undefined
              }
            />
          ) : (
            displayedAppointments.map((appt) => {
              const isActive =
                appt.token_status === 'Waiting' ||
                appt.token_status === 'Checked-In' ||
                appt.token_status === 'Serving';
              const enteredQr = qrInputMap[appt.token_id] ?? 'SMART_HOSP_OPD_CHECKIN_ATD';

              return (
                <div
                  key={appt.id}
                  className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-3 gap-6 items-center"
                >
                  <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <DoctorAvatar src={appt.avatar_url} name={appt.doctor_name} />
                        <div className="min-w-0">
                          <div className="text-xs text-slate-500">
                            {appt.department_name} · {appt.appointment_date} · {appt.slot_time}
                          </div>
                          <h3 className="text-base sm:text-lg font-semibold text-slate-900 truncate">
                            {appt.doctor_name}
                          </h3>
                          <div className="mt-1 flex items-center gap-2">
                            <span className="text-xs text-slate-500">Doctor:</span>
                            <StatusBadge status={appt.doctor_status} />
                          </div>
                        </div>
                      </div>

                      <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-start gap-2 border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-100 shrink-0">
                        <div>
                          <div className="text-xs text-slate-500 sm:text-right">Virtual Token</div>
                          <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#0F4C81]">
                            {appt.token_number}
                          </div>
                        </div>
                        <StatusBadge status={appt.token_status} />
                      </div>
                    </div>

                    {isActive && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 pt-4 border-t border-slate-100">
                        <div>
                          <div className="text-xs text-slate-500">Currently Serving</div>
                          <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900">
                            {appt.currently_serving_token}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Queue Position</div>
                          <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900">
                            {appt.token_status === 'Serving'
                              ? 'Your Turn'
                              : appt.queue_position
                              ? `#${appt.queue_position} (${appt.patients_ahead} ahead)`
                              : `${appt.patients_ahead} ahead`}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">AI Estimated Wait</div>
                          <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-[#0F4C81]">
                            {appt.token_status === 'Serving'
                              ? '0 min'
                              : `~${appt.estimated_wait_min} min`}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Recommended Arrival</div>
                          <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900">
                            {appt.recommended_arrival_time || '—'}
                          </div>
                        </div>
                      </div>
                    )}

                    {appt.token_status === 'Waiting' && (
                      <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                        <input
                          value={enteredQr}
                          onChange={(e) =>
                            setQrInputMap((prev) => ({
                              ...prev,
                              [appt.token_id]: e.target.value,
                            }))
                          }
                          placeholder="OPD Reception QR Code"
                          className="flex-1 min-h-[44px] sm:min-h-0 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                        />
                        <button
                          type="button"
                          onClick={() => verifyCheckIn(appt.token_id, enteredQr)}
                          className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>Verify OPD Check-In</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setCancelTarget(appt)}
                          className="min-h-[44px] sm:min-h-0 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-lg border border-rose-200 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )}

                    {appt.token_status === 'Checked-In' && (
                      <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          Checked in at OPD reception — wait near consultation room.
                        </span>
                        <button
                          type="button"
                          onClick={() => setCancelTarget(appt)}
                          className="text-rose-700 hover:underline font-medium text-left sm:text-right cursor-pointer"
                        >
                          Cancel Appointment
                        </button>
                      </div>
                    )}

                    {appt.token_status === 'Serving' && (
                      <div className="pt-3 border-t border-slate-100 text-xs font-medium text-[#0F4C81]">
                        Your token is currently being served. Please proceed inside the consultation room.
                      </div>
                    )}
                  </div>

                  {/* Personal Token QR */}
                  <div className="flex flex-col items-center justify-center p-4 bg-slate-50 border border-slate-200 rounded-lg">
                    <QRCodeSVG
                      value={appt.qr_secret}
                      size={124}
                      bgColor="#f8fafc"
                      fgColor="#0f172a"
                    />
                    <span className="mt-2 font-mono text-[11px] text-slate-600 break-all text-center">
                      {appt.qr_secret}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Sub-Tab 2: Book Appointment */}
      {subTab === 'book' && (
        <div className="space-y-5">
          <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={doctorSearch}
                onChange={(e) => setDoctorSearch(e.target.value)}
                placeholder="Search doctor, specialty, or department..."
                className="w-full min-h-[44px] sm:min-h-0 pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-[#0F4C81]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-full md:w-fit">
              <button
                type="button"
                onClick={() => setSelectedDeptId(null)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedDeptId === null ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                All Departments
              </button>
              {departments.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelectedDeptId(d.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedDeptId === d.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {d.name}
                </button>
              ))}
            </div>
          </div>

          {filteredDoctors.length === 0 ? (
            <EmptyState
              title="No matching doctors found"
              description="Try clearing your search filter or selecting a different hospital department."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setDoctorSearch('');
                    setSelectedDeptId(null);
                  }}
                  className="px-4 py-2 text-xs font-medium text-[#0F4C81] bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Reset Filters
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredDoctors.map((doc) => (
                <div
                  key={doc.id}
                  className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <DoctorAvatar src={doc.avatar_url} name={doc.name} sizeClass="w-14 h-14" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900 truncate">
                          {doc.name}
                        </h3>
                        <StatusBadge status={doc.status} />
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {doc.department_name} · {doc.specialization}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                        Avg {doc.avg_consult_min} min · {doc.schedule_start}–{doc.schedule_end}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openSlotsForDoctor(doc)}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Select Slot
                  </button>
                </div>
              ))}
            </div>
          )}

          {selectedDoctor && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Available Slots — {selectedDoctor.name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {selectedDoctor.department_name} · Today&apos;s OPD Schedule
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDoctor(null)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Close
                </button>
              </div>

              {loadingSlots ? (
                <p className="text-sm text-slate-500">Loading available time slots...</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                  {slots.map((s) => (
                    <button
                      key={s.time}
                      type="button"
                      disabled={!s.available || bookingBusy}
                      onClick={() => bookAppointment(s.time)}
                      className={`min-h-[44px] sm:min-h-0 py-2 px-3 text-xs font-mono rounded-lg border transition-colors ${
                        s.available
                          ? 'border-slate-200 bg-white hover:border-[#0F4C81] hover:text-[#0F4C81] text-slate-800 cursor-pointer'
                          : 'border-slate-100 bg-slate-100 text-slate-400 cursor-not-allowed line-through'
                      }`}
                    >
                      {s.time}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 3: Smart Alerts */}
      {subTab === 'alerts' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          {notifications.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No notifications yet. Live alerts appear when your appointment is booked, checked in,
              recalled, or approaching turn.
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4"
              >
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">{n.title}</h4>
                  <p className="text-xs text-slate-600 mt-1">{n.message}</p>
                </div>
                <span className="text-[11px] font-mono text-slate-400 shrink-0">
                  {n.created_at}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {/* Sub-Tab 4: Patient Profile */}
      {subTab === 'profile' && (
        <div className="max-w-xl bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Patient Profile</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Keep your contact information up to date for OPD queue notifications and check-in.
            </p>
          </div>

          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                required
                minLength={2}
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
              <input
                value={profilePhone}
                onChange={(e) => setProfilePhone(e.target.value)}
                placeholder="e.g., 0300-1234567"
                className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F4C81]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Registered Email
              </label>
              <input
                disabled
                value={profileEmail || user?.email || ''}
                className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-500"
              />
            </div>

            <button
              type="submit"
              disabled={profileBusy}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-5 py-2.5 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {profileBusy ? 'Saving...' : 'Save Profile Changes'}
            </button>
          </form>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Patient Portal Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-20 bg-white border-t border-slate-200 h-14 grid grid-cols-4"
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                active ? 'text-[#0F4C81]' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Cancel Appointment Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Cancel OPD Appointment?"
        message={
          cancelTarget
            ? `Are you sure you want to cancel token ${cancelTarget.token_number} with ${cancelTarget.doctor_name} (${cancelTarget.slot_time})?`
            : ''
        }
        confirmLabel="Yes, Cancel Appointment"
        cancelLabel="Keep Appointment"
        destructive
        busy={cancelBusy}
        onConfirm={confirmCancelAppointment}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
