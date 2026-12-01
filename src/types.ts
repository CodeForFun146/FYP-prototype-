export type UserRole = 'patient' | 'doctor' | 'staff' | 'admin';

export type StaffPermission =
  | 'can_scan_qr'
  | 'can_register_walkin'
  | 'can_manage_queue'
  | 'can_update_doctor_status'
  | 'can_manage_appointments'
  | 'can_view_reports';

export type DoctorStatus = 'Available' | 'On break' | 'Away' | 'In Consultation' | 'Offline';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  permissions?: StaffPermission[];
}

export interface PatientProfile {
  id: number;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  created_at: string;
}

export interface StaffAccount {
  id: number;
  name: string;
  email: string;
  phone: string;
  role: 'staff' | 'doctor' | 'admin';
  permissions: StaffPermission[];
  is_active: boolean;
  created_at: string;
}

export interface PasswordResetRequest {
  id: number;
  user_id: number;
  name: string;
  email: string;
  role: UserRole;
  expires_at: string;
  created_at: string;
}

export interface SystemSettings {
  hospital_name: string;
  opd_open_time: string;
  opd_close_time: string;
  slot_duration_min: string;
  arrival_buffer_min: string;
}

export interface Department {
  id: number;
  name: string;
  token_prefix: string;
  description: string;
}

export interface Doctor {
  id: number;
  department_id: number;
  department_name: string;
  token_prefix: string;
  name: string;
  specialization: string;
  avatar_url: string;
  avg_consult_min: number;
  status: DoctorStatus;
  schedule_start: string;
  schedule_end: string;
}

export interface LiveBoardCard {
  doctor: Doctor;
  servingToken: string;
  nextWaitMin: number;
  queuedCount: number;
  upcomingTokens: {
    token_number: string;
    status: string;
    estimated_wait_min: number;
    recommended_arrival_time: string;
  }[];
}

export interface LiveBoardResponse {
  date: string;
  receptionQr: string;
  stats: {
    waiting: number;
    checkedIn: number;
    serving: number;
    completed: number;
  };
  boards: LiveBoardCard[];
}

export interface PatientAppointment {
  id: number;
  doctor_id: number;
  doctor_name: string;
  specialization: string;
  doctor_status: string;
  avatar_url: string;
  department_name: string;
  appointment_date: string;
  slot_time: string;
  status: string;
  token_id: number;
  token_number: string;
  seq_num: number;
  token_status: string;
  qr_secret: string;
  estimated_wait_min: number;
  recommended_arrival_time: string;
  currently_serving_token: string;
  patients_ahead: number;
  queue_position: number | null;
}

export interface PatientNotification {
  id: number;
  patient_id: number;
  title: string;
  message: string;
  created_at: string;
}

export interface QueueItem {
  id: number;
  appointment_id: number;
  patient_name: string;
  patient_phone: string;
  is_walkin?: number;
  token_number: string;
  seq_num: number;
  status: string;
  slot_time: string;
  qr_secret?: string;
  estimated_wait_min: number;
  recommended_arrival_time: string;
}

export interface DailyReportResponse {
  date: string;
  totals: {
    total_appointments: number;
    walkin_count: number;
    online_count: number;
    waiting: number;
    checked_in: number;
    serving: number;
    completed: number;
    cancelled: number;
    avg_wait_min: number;
    avg_consult_min: number;
  };
  departmentBreakdown: {
    department_name: string;
    total: number;
    walkins: number;
    checked_in: number;
    completed: number;
    avg_est_wait: number;
  }[];
  doctorThroughput: {
    doctor_name: string;
    department_name: string;
    status: string;
    completed_today: number;
    waiting_now: number;
    avg_actual_duration: number;
  }[];
}

export interface ModelMetric {
  name: string;
  mae: number;
  rmse: number;
  r2: number;
  trainTimeMs: number;
  isBest: boolean;
}

export interface FeatureImportance {
  feature: string;
  importance: number;
}

export interface OpdDatasetRow {
  department: string;
  doctor_avg_consult_min: number;
  patients_ahead: number;
  current_consult_elapsed_min: number;
  doctor_status: string;
  hour_of_day: number;
  day_of_week: number;
  waiting_time_minutes: number;
  source?: string;
}

export interface MlStatusResponse {
  trainedAt: string;
  datasetSize: number;
  realLogCount: number;
  bestModelName: string;
  metrics: ModelMetric[];
  featureImportances: FeatureImportance[];
  datasetPreview: OpdDatasetRow[];
  recentHospitalLogs?: {
    id: number;
    doctor_name: string;
    department_name: string;
    actual_duration_min: number;
    actual_wait_min: number;
    patients_ahead: number;
    doctor_status: string;
    recorded_at: string;
  }[];
}
