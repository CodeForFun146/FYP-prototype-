import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import bcrypt from 'bcryptjs';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { initDatabase, queryAll, queryOne, runSql } from './server/db.ts';
import {
  ensureModelLoaded,
  getDatasetCsv,
  hasPretrainedModelArtifact,
  predictWaitingTime,
  trainAndEvaluateModels,
} from './server/mlModel.ts';
import type { OpdRecord } from './server/mlModel.ts';

const PORT = Number(process.env.PORT) || 3000;
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const RECEPTION_QR_CODE = 'SMART_HOSP_OPD_CHECKIN_ATD';

type StaffPermission =
  | 'can_scan_qr'
  | 'can_register_walkin'
  | 'can_manage_queue'
  | 'can_update_doctor_status'
  | 'can_manage_appointments'
  | 'can_view_reports';

const ALL_STAFF_PERMISSIONS: StaffPermission[] = [
  'can_scan_qr',
  'can_register_walkin',
  'can_manage_queue',
  'can_update_doctor_status',
  'can_manage_appointments',
  'can_view_reports',
];

function parsePermissions(raw: string | null | undefined, role: string): StaffPermission[] {
  if (role === 'admin') return [...ALL_STAFF_PERMISSIONS];
  if (role === 'patient') return [];
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((p): p is StaffPermission =>
        ALL_STAFF_PERMISSIONS.includes(p as StaffPermission)
      );
    }
  } catch {
    // fallback
  }
  return [...ALL_STAFF_PERMISSIONS];
}

interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: 'patient' | 'doctor' | 'staff' | 'admin';
  permissions?: StaffPermission[];
}

interface AuthedRequest extends Request {
  user?: AuthUser;
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (process.env.APP_URL && origin.startsWith(process.env.APP_URL)) return true;
  try {
    const parsed = new URL(origin);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname.endsWith('.run.app')
    );
  } catch {
    return false;
  }
}

function authenticate(roles: AuthUser['role'][] = [], requiredPerm?: StaffPermission) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    try {
      const payload = jwt.verify(token, JWT_SECRET) as AuthUser;
      const dbUser = queryOne<{ role: AuthUser['role']; permissions: string; is_active: number }>(
        `SELECT role, permissions, is_active FROM users WHERE id = ?`,
        [payload.id]
      );
      if (!dbUser || dbUser.is_active === 0) {
        res.status(401).json({ error: 'Account is disabled or no longer exists' });
        return;
      }

      const activeRole = dbUser.role;
      const perms = parsePermissions(dbUser.permissions, activeRole);

      if (roles.length > 0 && !roles.includes(activeRole)) {
        res.status(403).json({ error: 'Insufficient permissions for this action' });
        return;
      }

      if (requiredPerm && activeRole !== 'admin' && !perms.includes(requiredPerm)) {
        res.status(403).json({ error: `Permission "${requiredPerm}" is disabled for your account` });
        return;
      }

      req.user = { ...payload, role: activeRole, permissions: perms };
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired session token' });
    }
  };
}

function loadRealLogsForTraining(): OpdRecord[] {
  const rows = queryAll<{
    department_name: string;
    avg_consult_min: number;
    patients_ahead: number;
    actual_duration_min: number;
    actual_wait_min: number;
    doctor_status: string;
    hour_of_day: number;
    day_of_week: number;
  }>(
    `SELECT dep.name AS department_name, d.avg_consult_min,
            ch.patients_ahead, ch.actual_duration_min, ch.actual_wait_min,
            ch.doctor_status, ch.hour_of_day, ch.day_of_week
     FROM consultation_history ch
     JOIN doctors d ON ch.doctor_id = d.id
     JOIN departments dep ON ch.department_id = dep.id`
  );

  return rows.map((r) => ({
    department: r.department_name,
    doctor_avg_consult_min: Number(r.avg_consult_min || 8.0),
    patients_ahead: Number(r.patients_ahead || 0),
    current_consult_elapsed_min: Number((r.actual_duration_min * 0.4).toFixed(1)),
    doctor_status: r.doctor_status || 'Available',
    hour_of_day: Number(r.hour_of_day || 10),
    day_of_week: Number(r.day_of_week || 1),
    waiting_time_minutes: Math.max(1, Number(r.actual_wait_min || 5)),
    source: 'hospital_log',
  }));
}

async function startServer() {
  await initDatabase();
  if (hasPretrainedModelArtifact()) {
    ensureModelLoaded(loadRealLogsForTraining());
  }

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Origin-checked CORS (never wildcard '*' on authenticated endpoints)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: (origin, cb) => {
        cb(null, isAllowedOrigin(origin));
      },
    },
  });

  function recalculateDoctorQueue(
    doctorId: number,
    queueDate = new Date().toISOString().slice(0, 10)
  ): void {
    const doctor = queryOne<{
      id: number;
      department_name: string;
      avg_consult_min: number;
      status: string;
    }>(
      `SELECT d.id, d.avg_consult_min, d.status, dep.name AS department_name
       FROM doctors d JOIN departments dep ON d.department_id = dep.id
       WHERE d.id = ?`,
      [doctorId]
    );
    if (!doctor) return;

    const serving = queryOne<{ called_at: string | null }>(
      `SELECT called_at FROM queue_tokens
       WHERE doctor_id = ? AND queue_date = ? AND status = 'Serving' LIMIT 1`,
      [doctorId, queueDate]
    );

    let elapsedMin = 0;
    if (serving?.called_at) {
      elapsedMin = Math.max(0, (Date.now() - new Date(serving.called_at).getTime()) / 60000);
    }

    const activeTokens = queryAll<{
      id: number;
      patient_id: number | null;
      token_number: string;
      status: string;
    }>(
      `SELECT id, patient_id, token_number, status FROM queue_tokens
       WHERE doctor_id = ? AND queue_date = ? AND status IN ('Waiting', 'Checked-In')
       ORDER BY CASE WHEN status = 'Checked-In' THEN 0 ELSE 1 END, seq_num ASC`,
      [doctorId, queueDate]
    );

    const now = new Date();
    const hourOfDay = Math.min(23, Math.max(0, now.getHours()));
    const dayOfWeek = (now.getDay() + 6) % 7;

    for (let i = 0; i < activeTokens.length; i++) {
      const token = activeTokens[i];
      const pred = predictWaitingTime({
        department: doctor.department_name,
        doctor_avg_consult_min: doctor.avg_consult_min,
        patients_ahead: i,
        current_consult_elapsed_min: Number(elapsedMin.toFixed(1)),
        doctor_status: doctor.status,
        hour_of_day: hourOfDay,
        day_of_week: dayOfWeek,
      });

      runSql(
        `UPDATE queue_tokens SET estimated_wait_min = ?, recommended_arrival_time = ? WHERE id = ?`,
        [pred.predicted_waiting_time_min, pred.recommended_arrival_time, token.id]
      );

      if (i <= 1 && token.status === 'Waiting' && token.patient_id) {
        const recentNotif = queryOne<{ id: number }>(
          `SELECT id FROM notifications
           WHERE patient_id = ? AND title LIKE ? AND created_at >= datetime('now', '-10 minutes')
           LIMIT 1`,
          [token.patient_id, `%${token.token_number}%`]
        );
        if (!recentNotif) {
          runSql(
            `INSERT INTO notifications (patient_id, title, message) VALUES (?, ?, ?)`,
            [
              token.patient_id,
              `Turn Approaching (${token.token_number})`,
              `Token ${token.token_number} is nearly ready (~${pred.predicted_waiting_time_min} min wait). Please proceed to OPD and scan the reception QR code.`,
            ]
          );
          io.emit('notification:new', { patientId: token.patient_id });
        }
      }
    }

    io.emit('queue:updated', { doctorId: Number(doctorId), queueDate });
  }

  // --- Auth & Initial Admin Setup Routes ---
  app.get('/api/auth/setup-status', (_req, res) => {
    const adminRow = queryOne<{ count: number }>(
      `SELECT COUNT(*) AS count FROM users WHERE role = 'admin'`
    );
    const hasAdmin = (adminRow?.count ?? 0) > 0;
    const passcodeRequired = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim());
    res.json({ hasAdmin, passcodeRequired });
  });

  app.post('/api/auth/claim-admin', (req, res) => {
    const existingAdmin = queryOne<{ count: number }>(
      `SELECT COUNT(*) AS count FROM users WHERE role = 'admin'`
    );
    if ((existingAdmin?.count ?? 0) > 0) {
      res.status(403).json({ error: 'Hospital admin has already been claimed. Please sign in.' });
      return;
    }

    const { name, email, password, passcode } = req.body ?? {};
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode && passcode !== envPasscode) {
      res.status(403).json({ error: 'Invalid admin setup passcode' });
      return;
    }

    if (
      typeof name !== 'string' ||
      name.trim().length < 2 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 6
    ) {
      res.status(400).json({ error: 'Valid name, email, and password (min 6 chars) are required' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const existingEmail = queryOne<{ id: number }>(`SELECT id FROM users WHERE email = ?`, [
      cleanEmail,
    ]);
    if (existingEmail) {
      res.status(409).json({ error: 'Email already registered' });
      return;
    }

    const hash = bcrypt.hashSync(password, 10);
    const created = runSql(
      `INSERT INTO users (name, email, password_hash, role, permissions, is_active) VALUES (?, ?, ?, 'admin', ?, 1)`,
      [name.trim(), cleanEmail, hash, JSON.stringify(ALL_STAFF_PERMISSIONS)]
    );
    const user: AuthUser = {
      id: created.lastInsertRowid,
      name: name.trim(),
      email: cleanEmail,
      role: 'admin',
      permissions: [...ALL_STAFF_PERMISSIONS],
    };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '12h' });
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/register', (req, res) => {
    const { name, email, password, phone } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      name.trim().length < 2 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 6
    ) {
      res.status(400).json({ error: 'Name, valid email, and password (min 6 chars) are required' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const existing = queryOne<{ id: number }>('SELECT id FROM users WHERE email = ?', [cleanEmail]);
    if (existing) {
      res.status(409).json({ error: 'Email already registered' });
      return;
    }

    const hash = bcrypt.hashSync(password, 10);
    const result = runSql(
      `INSERT INTO users (name, email, password_hash, phone, role) VALUES (?, ?, ?, ?, 'patient')`,
      [name.trim(), cleanEmail, hash, typeof phone === 'string' ? phone.trim() : '']
    );

    const user: AuthUser = {
      id: result.lastInsertRowid,
      name: name.trim(),
      email: cleanEmail,
      role: 'patient',
    };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '12h' });
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password, portal } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const userRow = queryOne<{
      id: number;
      name: string;
      email: string;
      password_hash: string;
      role: AuthUser['role'];
      permissions: string;
      is_active: number;
    }>('SELECT id, name, email, password_hash, role, permissions, is_active FROM users WHERE email = ?', [
      email.trim().toLowerCase(),
    ]);

    if (!userRow || !bcrypt.compareSync(password, userRow.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    if (userRow.is_active === 0) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator' });
      return;
    }

    if (portal === 'admin' && userRow.role !== 'admin') {
      res.status(403).json({
        error: 'Administrator login requires an admin account. Use Staff Console or Patient Portal.',
      });
      return;
    }
    if (portal === 'staff' && !['staff', 'doctor'].includes(userRow.role)) {
      res.status(403).json({
        error:
          userRow.role === 'admin'
            ? 'Administrator accounts must sign in through the separate Admin Panel.'
            : 'Patient accounts cannot access the Staff Console.',
      });
      return;
    }
    if (portal === 'patient' && userRow.role !== 'patient') {
      res.status(403).json({
        error:
          userRow.role === 'admin'
            ? 'Administrator accounts must use the Admin Panel.'
            : 'Staff accounts must use the Staff Console.',
      });
      return;
    }

    const user: AuthUser = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      role: userRow.role,
      permissions: parsePermissions(userRow.permissions, userRow.role),
    };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '12h' });
    res.json({ token, user });
  });

  app.get('/api/auth/me', authenticate(), (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  app.get('/api/profile/my', authenticate(), (req: AuthedRequest, res) => {
    const profile = queryOne<{
      id: number;
      name: string;
      email: string;
      phone: string;
      role: AuthUser['role'];
      created_at: string;
    }>(`SELECT id, name, email, phone, role, created_at FROM users WHERE id = ?`, [req.user!.id]);
    if (!profile) {
      res.status(404).json({ error: 'Profile not found' });
      return;
    }
    res.json(profile);
  });

  app.patch('/api/profile/my', authenticate(['patient']), (req: AuthedRequest, res) => {
    const { name, phone } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters' });
      return;
    }
    const cleanName = name.trim();
    const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
    runSql(`UPDATE users SET name = ?, phone = ? WHERE id = ?`, [
      cleanName,
      cleanPhone,
      req.user!.id,
    ]);
    const updatedUser: AuthUser = {
      id: req.user!.id,
      name: cleanName,
      email: req.user!.email,
      role: req.user!.role,
    };
    const token = jwt.sign(updatedUser, JWT_SECRET, { expiresIn: '12h' });
    res.json({ user: updatedUser, token, phone: cleanPhone });
  });

  function hashResetSecret(value: string): string {
    return crypto.createHash('sha256').update(value.trim()).digest('hex');
  }

  function safeHexMatch(hexA: string, hexB: string): boolean {
    if (hexA.length !== hexB.length || hexA.length === 0) return false;
    return crypto.timingSafeEqual(Buffer.from(hexA, 'hex'), Buffer.from(hexB, 'hex'));
  }

  app.post('/api/auth/forgot-password', (req, res) => {
    const { email } = req.body ?? {};
    if (typeof email !== 'string' || !email.includes('@')) {
      res.status(400).json({ error: 'Please enter a valid email address' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const userRow = queryOne<{ id: number; is_active: number }>(
      `SELECT id, is_active FROM users WHERE email = ?`,
      [cleanEmail]
    );

    if (userRow && userRow.is_active !== 0) {
      runSql(`UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0`, [userRow.id]);
      const rawCode = String(crypto.randomInt(100000, 1000000));
      const tokenHash = hashResetSecret(rawCode);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      runSql(
        `INSERT INTO password_resets (user_id, token_hash, expires_at, used) VALUES (?, ?, ?, 0)`,
        [userRow.id, tokenHash, expiresAt]
      );
    }

    res.json({
      message:
        'If an active account matches that email, a password reset request has been logged. Enter the 6-digit recovery code issued by the OPD Administrator (or use the Admin Setup Passcode for administrator recovery).',
    });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const { email, code, passcode, new_password } = req.body ?? {};
    if (
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof new_password !== 'string' ||
      new_password.length < 6
    ) {
      res.status(400).json({
        error: 'Valid email and new password (minimum 6 characters) are required',
      });
      return;
    }

    const cleanCode = typeof code === 'string' ? code.trim() : '';
    const cleanPasscode = typeof passcode === 'string' ? passcode.trim() : '';
    if (!cleanCode && !cleanPasscode) {
      res.status(400).json({
        error: 'Enter the 6-digit recovery code or administrator setup passcode',
      });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const userRow = queryOne<{ id: number; role: AuthUser['role']; is_active: number }>(
      `SELECT id, role, is_active FROM users WHERE email = ?`,
      [cleanEmail]
    );

    if (!userRow || userRow.is_active === 0) {
      res.status(400).json({ error: 'Invalid or expired password recovery credentials' });
      return;
    }

    let verified = false;
    if (cleanCode) {
      const resetRow = queryOne<{ id: number; token_hash: string; expires_at: string }>(
        `SELECT id, token_hash, expires_at FROM password_resets
         WHERE user_id = ? AND used = 0 ORDER BY id DESC LIMIT 1`,
        [userRow.id]
      );
      if (
        resetRow &&
        new Date(resetRow.expires_at).getTime() > Date.now() &&
        safeHexMatch(hashResetSecret(cleanCode), resetRow.token_hash)
      ) {
        verified = true;
      }
    }

    if (!verified && cleanPasscode && userRow.role === 'admin') {
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      if (envPasscode && safeHexMatch(hashResetSecret(cleanPasscode), hashResetSecret(envPasscode))) {
        verified = true;
      }
    }

    if (!verified) {
      res.status(400).json({ error: 'Invalid or expired password recovery credentials' });
      return;
    }

    const passwordHash = bcrypt.hashSync(new_password, 10);
    runSql(`UPDATE users SET password_hash = ? WHERE id = ?`, [passwordHash, userRow.id]);
    runSql(`UPDATE password_resets SET used = 1 WHERE user_id = ?`, [userRow.id]);

    res.json({ message: 'Password updated successfully. You may now sign in.' });
  });

  app.get('/api/auth/reset-requests', authenticate(['admin']), (_req, res) => {
    const nowIso = new Date().toISOString();
    const rows = queryAll<{
      id: number;
      user_id: number;
      name: string;
      email: string;
      role: AuthUser['role'];
      expires_at: string;
      created_at: string;
    }>(
      `SELECT pr.id, pr.user_id, u.name, u.email, u.role, pr.expires_at, pr.created_at
       FROM password_resets pr
       JOIN users u ON pr.user_id = u.id
       WHERE pr.used = 0 AND pr.expires_at > ? AND u.is_active = 1
       ORDER BY pr.id DESC`,
      [nowIso]
    );
    res.json(rows);
  });

  app.post('/api/auth/reset-requests/:userId/issue-code', authenticate(['admin']), (req, res) => {
    const targetId = Number(req.params.userId);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Invalid user ID' });
      return;
    }

    const target = queryOne<{
      id: number;
      name: string;
      email: string;
      role: AuthUser['role'];
      is_active: number;
    }>(`SELECT id, name, email, role, is_active FROM users WHERE id = ?`, [targetId]);

    if (!target || target.is_active === 0) {
      res.status(404).json({ error: 'Active account not found' });
      return;
    }

    runSql(`UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0`, [target.id]);
    const rawCode = String(crypto.randomInt(100000, 1000000));
    const tokenHash = hashResetSecret(rawCode);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    runSql(
      `INSERT INTO password_resets (user_id, token_hash, expires_at, used) VALUES (?, ?, ?, 0)`,
      [target.id, tokenHash, expiresAt]
    );

    res.json({
      user_id: target.id,
      name: target.name,
      email: target.email,
      role: target.role,
      code: rawCode,
      expires_at: expiresAt,
    });
  });

  // --- Admin Staff Account & Permission Management ---
  app.get('/api/staff', authenticate(['admin']), (_req, res) => {
    const staffRows = queryAll<{
      id: number;
      name: string;
      email: string;
      phone: string;
      role: 'staff' | 'doctor' | 'admin';
      permissions: string;
      is_active: number;
      created_at: string;
    }>(
      `SELECT id, name, email, phone, role, permissions, is_active, created_at
       FROM users WHERE role IN ('admin', 'staff', 'doctor') ORDER BY id ASC`
    );
    res.json(
      staffRows.map((s) => ({
        ...s,
        is_active: s.is_active !== 0,
        permissions: parsePermissions(s.permissions, s.role),
      }))
    );
  });

  app.post('/api/staff', authenticate(['admin']), (req, res) => {
    const { name, email, password, role, phone, permissions } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      name.trim().length < 2 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 6 ||
      !['staff', 'doctor', 'admin'].includes(role)
    ) {
      res.status(400).json({ error: 'Valid name, email, password (min 6), and role required' });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    const existing = queryOne('SELECT id FROM users WHERE email = ?', [cleanEmail]);
    if (existing) {
      res.status(409).json({ error: 'Email already exists' });
      return;
    }
    const cleanPerms =
      role === 'admin'
        ? ALL_STAFF_PERMISSIONS
        : Array.isArray(permissions)
        ? permissions.filter((p: unknown): p is StaffPermission =>
            ALL_STAFF_PERMISSIONS.includes(p as StaffPermission)
          )
        : ALL_STAFF_PERMISSIONS;

    const hash = bcrypt.hashSync(password, 10);
    const created = runSql(
      `INSERT INTO users (name, email, password_hash, phone, role, permissions, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)`,
      [
        name.trim(),
        cleanEmail,
        hash,
        typeof phone === 'string' ? phone.trim() : '',
        role,
        JSON.stringify(cleanPerms),
      ]
    );
    res.status(201).json({
      id: created.lastInsertRowid,
      name: name.trim(),
      email: cleanEmail,
      role,
      permissions: cleanPerms,
      is_active: true,
    });
  });

  app.patch('/api/staff/:id', authenticate(['admin']), (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const existing = queryOne<{ id: number; role: string; permissions: string; is_active: number }>(
      `SELECT id, role, permissions, is_active FROM users WHERE id = ? AND role IN ('staff', 'doctor', 'admin')`,
      [targetId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Staff account not found' });
      return;
    }
    const { role, permissions, is_active } = req.body ?? {};
    const nextRole = ['staff', 'doctor', 'admin'].includes(role) ? role : existing.role;
    const nextActive = typeof is_active === 'boolean' ? (is_active ? 1 : 0) : existing.is_active;
    if (targetId === req.user!.id && nextActive === 0) {
      res.status(400).json({ error: 'You cannot deactivate your own active admin session' });
      return;
    }
    const nextPerms =
      nextRole === 'admin'
        ? ALL_STAFF_PERMISSIONS
        : Array.isArray(permissions)
        ? permissions.filter((p: unknown): p is StaffPermission =>
            ALL_STAFF_PERMISSIONS.includes(p as StaffPermission)
          )
        : parsePermissions(existing.permissions, nextRole);

    runSql(`UPDATE users SET role = ?, permissions = ?, is_active = ? WHERE id = ?`, [
      nextRole,
      JSON.stringify(nextPerms),
      nextActive,
      targetId,
    ]);
    res.json({ id: targetId, role: nextRole, permissions: nextPerms, is_active: nextActive === 1 });
  });

  app.delete('/api/staff/:id', authenticate(['admin']), (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    if (targetId === req.user!.id) {
      res.status(400).json({ error: 'Cannot delete your own active administrator account' });
      return;
    }
    runSql(`DELETE FROM users WHERE id = ? AND role IN ('staff', 'doctor', 'admin')`, [targetId]);
    res.json({ message: 'Staff account removed' });
  });

  // --- Public Live OPD Board (sanitized: token numbers & clinical wait metrics only, zero patient PII) ---
  app.get('/api/public/live-board', (_req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const doctors = queryAll<{
      id: number;
      department_id: number;
      department_name: string;
      token_prefix: string;
      name: string;
      specialization: string;
      avatar_url: string;
      avg_consult_min: number;
      status: string;
    }>(
      `SELECT d.*, dep.name AS department_name, dep.token_prefix
       FROM doctors d JOIN departments dep ON d.department_id = dep.id
       ORDER BY d.id ASC`
    );

    const boards = doctors.map((doc) => {
      const serving = queryOne<{ token_number: string; called_at: string | null }>(
        `SELECT token_number, called_at FROM queue_tokens
         WHERE doctor_id = ? AND queue_date = ? AND status = 'Serving' LIMIT 1`,
        [doc.id, today]
      );
      const upcoming = queryAll<{
        token_number: string;
        status: string;
        estimated_wait_min: number;
        recommended_arrival_time: string;
      }>(
        `SELECT token_number, status, estimated_wait_min, recommended_arrival_time
         FROM queue_tokens
         WHERE doctor_id = ? AND queue_date = ? AND status IN ('Waiting', 'Checked-In')
         ORDER BY CASE WHEN status = 'Checked-In' THEN 0 ELSE 1 END, seq_num ASC
         LIMIT 6`,
        [doc.id, today]
      );
      const nextWait = upcoming.length > 0 ? upcoming[0].estimated_wait_min : 0;

      return {
        doctor: doc,
        servingToken: serving?.token_number ?? '—',
        nextWaitMin: nextWait,
        queuedCount: upcoming.length,
        upcomingTokens: upcoming,
      };
    });

    const summary = queryAll<{ status: string; cnt: number }>(
      `SELECT status, COUNT(*) AS cnt FROM queue_tokens WHERE queue_date = ? GROUP BY status`,
      [today]
    );
    const counts: Record<string, number> = {};
    for (const s of summary) counts[s.status] = Number(s.cnt);

    res.json({
      date: today,
      receptionQr: RECEPTION_QR_CODE,
      stats: {
        waiting: counts['Waiting'] || 0,
        checkedIn: counts['Checked-In'] || 0,
        serving: counts['Serving'] || 0,
        completed: counts['Completed'] || 0,
      },
      boards,
    });
  });

  // --- Departments & Doctors ---
  app.get('/api/departments', (_req, res) => {
    res.json(queryAll('SELECT * FROM departments ORDER BY id ASC'));
  });

  app.post('/api/departments', authenticate(['admin']), (req, res) => {
    const { name, token_prefix, description } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof token_prefix !== 'string' ||
      !token_prefix.trim()
    ) {
      res.status(400).json({ error: 'Department name and token_prefix are required' });
      return;
    }
    const r = runSql(
      `INSERT INTO departments (name, token_prefix, description) VALUES (?, ?, ?)`,
      [
        name.trim(),
        token_prefix.trim().toUpperCase().slice(0, 2),
        typeof description === 'string' ? description.trim() : '',
      ]
    );
    res.status(201).json(queryOne('SELECT * FROM departments WHERE id = ?', [r.lastInsertRowid]));
  });

  app.delete('/api/departments/:id', authenticate(['admin']), (req, res) => {
    const deptId = Number(req.params.id);
    const docCount = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM doctors WHERE department_id = ?`,
      [deptId]
    );
    if ((docCount?.cnt ?? 0) > 0) {
      res.status(400).json({
        error: 'Remove or reassign doctors in this department before deleting the department.',
      });
      return;
    }
    runSql(`DELETE FROM departments WHERE id = ?`, [deptId]);
    io.emit('queue:updated', { departmentId: deptId });
    res.json({ message: 'Department removed' });
  });

  app.get('/api/doctors', (req, res) => {
    const departmentId = req.query.department_id;
    let sql = `SELECT d.*, dep.name AS department_name, dep.token_prefix
               FROM doctors d JOIN departments dep ON d.department_id = dep.id`;
    const params: number[] = [];
    if (departmentId && !Number.isNaN(Number(departmentId))) {
      sql += ' WHERE d.department_id = ?';
      params.push(Number(departmentId));
    }
    sql += ' ORDER BY d.id ASC';
    res.json(queryAll(sql, params));
  });

  app.post('/api/doctors', authenticate(['admin']), (req, res) => {
    const { department_id, name, specialization, avg_consult_min, schedule_start, schedule_end } =
      req.body ?? {};
    const deptId = Number(department_id);
    if (!deptId || typeof name !== 'string' || !name.trim() || typeof specialization !== 'string') {
      res.status(400).json({ error: 'department_id, name, and specialization required' });
      return;
    }
    const r = runSql(
      `INSERT INTO doctors (department_id, name, specialization, avg_consult_min, schedule_start, schedule_end)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        deptId,
        name.trim(),
        specialization.trim(),
        Math.min(30, Math.max(3, Number(avg_consult_min) || 8.0)),
        typeof schedule_start === 'string' ? schedule_start : '09:00',
        typeof schedule_end === 'string' ? schedule_end : '16:00',
      ]
    );
    io.emit('queue:updated', { doctorId: r.lastInsertRowid });
    res.status(201).json(queryOne('SELECT * FROM doctors WHERE id = ?', [r.lastInsertRowid]));
  });

  app.patch('/api/doctors/:id', authenticate(['admin']), (req, res) => {
    const doctorId = Number(req.params.id);
    const existing = queryOne<{
      id: number;
      schedule_start: string;
      schedule_end: string;
      avg_consult_min: number;
      specialization: string;
    }>('SELECT * FROM doctors WHERE id = ?', [doctorId]);
    if (!existing) {
      res.status(404).json({ error: 'Doctor not found' });
      return;
    }
    const { schedule_start, schedule_end, avg_consult_min, specialization } = req.body ?? {};
    runSql(
      `UPDATE doctors SET schedule_start = ?, schedule_end = ?, avg_consult_min = ?, specialization = ? WHERE id = ?`,
      [
        typeof schedule_start === 'string' && schedule_start ? schedule_start : existing.schedule_start,
        typeof schedule_end === 'string' && schedule_end ? schedule_end : existing.schedule_end,
        avg_consult_min ? Math.min(30, Math.max(3, Number(avg_consult_min))) : existing.avg_consult_min,
        typeof specialization === 'string' && specialization.trim()
          ? specialization.trim()
          : existing.specialization,
        doctorId,
      ]
    );
    recalculateDoctorQueue(doctorId);
    res.json(queryOne('SELECT * FROM doctors WHERE id = ?', [doctorId]));
  });

  app.delete('/api/doctors/:id', authenticate(['admin']), (req, res) => {
    const doctorId = Number(req.params.id);
    const activeTokens = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM queue_tokens WHERE doctor_id = ? AND status IN ('Waiting', 'Checked-In', 'Serving')`,
      [doctorId]
    );
    if ((activeTokens?.cnt ?? 0) > 0) {
      res.status(400).json({
        error: 'Cannot remove doctor while patients are actively waiting or in consultation.',
      });
      return;
    }
    runSql(`DELETE FROM queue_tokens WHERE doctor_id = ?`, [doctorId]);
    runSql(`DELETE FROM appointments WHERE doctor_id = ?`, [doctorId]);
    runSql(`DELETE FROM doctors WHERE id = ?`, [doctorId]);
    io.emit('queue:updated', { doctorId });
    res.json({ message: 'Doctor removed' });
  });

  app.patch(
    '/api/doctors/:id/status',
    authenticate(['staff', 'doctor', 'admin'], 'can_update_doctor_status'),
    (req, res) => {
      const doctorId = Number(req.params.id);
      const { status } = req.body ?? {};
      if (!['Available', 'On break', 'Away', 'In Consultation', 'Offline'].includes(status)) {
        res.status(400).json({ error: 'Invalid status' });
        return;
      }
      runSql('UPDATE doctors SET status = ? WHERE id = ?', [status, doctorId]);
      recalculateDoctorQueue(doctorId);
      res.json(queryOne('SELECT * FROM doctors WHERE id = ?', [doctorId]));
    }
  );

  app.get('/api/doctors/:id/slots', (req, res) => {
    const doctorId = Number(req.params.id);
    const date =
      typeof req.query.date === 'string' && req.query.date
        ? req.query.date
        : new Date().toISOString().slice(0, 10);
    const allSlots = [
      '09:00 AM',
      '09:30 AM',
      '10:00 AM',
      '10:30 AM',
      '11:00 AM',
      '11:30 AM',
      '12:00 PM',
      '12:30 PM',
      '02:00 PM',
      '02:30 PM',
      '03:00 PM',
      '03:30 PM',
    ];
    const booked = queryAll<{ slot_time: string }>(
      `SELECT slot_time FROM appointments
       WHERE doctor_id = ? AND appointment_date = ? AND status != 'Cancelled'`,
      [doctorId, date]
    ).map((r) => r.slot_time);

    res.json(allSlots.map((slot) => ({ time: slot, available: !booked.includes(slot) })));
  });

  // --- Appointments & Virtual Queue (Modules 1 & 2) ---
  app.post('/api/appointments', authenticate(['patient']), (req: AuthedRequest, res) => {
    const { doctor_id, appointment_date, slot_time } = req.body ?? {};
    const doctorId = Number(doctor_id);
    const date =
      typeof appointment_date === 'string' && appointment_date
        ? appointment_date
        : new Date().toISOString().slice(0, 10);

    if (!doctorId || typeof slot_time !== 'string' || !slot_time.trim()) {
      res.status(400).json({ error: 'doctor_id and slot_time are required' });
      return;
    }

    const doctor = queryOne<{
      id: number;
      department_id: number;
      name: string;
      token_prefix: string;
    }>(
      `SELECT d.id, d.department_id, d.name, dep.token_prefix
       FROM doctors d JOIN departments dep ON d.department_id = dep.id WHERE d.id = ?`,
      [doctorId]
    );
    if (!doctor) {
      res.status(404).json({ error: 'Doctor not found' });
      return;
    }

    const clash = queryOne<{ id: number }>(
      `SELECT id FROM appointments
       WHERE doctor_id = ? AND appointment_date = ? AND slot_time = ? AND status != 'Cancelled'`,
      [doctorId, date, slot_time.trim()]
    );
    if (clash) {
      res.status(409).json({ error: 'Selected time slot is already booked' });
      return;
    }

    const appt = runSql(
      `INSERT INTO appointments (patient_id, patient_label, doctor_id, department_id, appointment_date, slot_time, status)
       VALUES (?, ?, ?, ?, ?, ?, 'Booked')`,
      [req.user!.id, req.user!.name, doctorId, doctor.department_id, date, slot_time.trim()]
    );

    const maxSeqRow = queryOne<{ max_seq: number }>(
      `SELECT COALESCE(MAX(seq_num), 0) AS max_seq FROM queue_tokens WHERE doctor_id = ? AND queue_date = ?`,
      [doctorId, date]
    );
    const seqNum = (maxSeqRow?.max_seq ?? 0) + 1;
    const tokenNumber = `${doctor.token_prefix}-${100 + seqNum}`;
    const qrSecret = `QR-${tokenNumber}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    runSql(
      `INSERT INTO queue_tokens (appointment_id, patient_id, doctor_id, token_number, seq_num, queue_date, status, qr_secret)
       VALUES (?, ?, ?, ?, ?, ?, 'Waiting', ?)`,
      [appt.lastInsertRowid, req.user!.id, doctorId, tokenNumber, seqNum, date, qrSecret]
    );

    recalculateDoctorQueue(doctorId, date);

    const createdToken = queryOne<{
      estimated_wait_min: number;
      recommended_arrival_time: string;
    }>('SELECT * FROM queue_tokens WHERE appointment_id = ?', [appt.lastInsertRowid]);

    runSql(
      `INSERT INTO notifications (patient_id, title, message) VALUES (?, ?, ?)`,
      [
        req.user!.id,
        `Appointment Confirmed (${tokenNumber})`,
        `Booked with ${doctor.name} at ${slot_time}. AI Estimated Wait: ${createdToken?.estimated_wait_min ?? 10} min. Recommended arrival: ${createdToken?.recommended_arrival_time ?? '-'}.`,
      ]
    );
    io.emit('notification:new', { patientId: req.user!.id });

    res.status(201).json({ appointment_id: appt.lastInsertRowid, token: createdToken });
  });

  app.get('/api/appointments/my', authenticate(['patient']), (req: AuthedRequest, res) => {
    const rows = queryAll<{
      id: number;
      doctor_id: number;
      appointment_date: string;
      token_id: number;
      [key: string]: unknown;
    }>(
      `SELECT a.*, d.name AS doctor_name, d.specialization, d.status AS doctor_status, d.avatar_url,
              dep.name AS department_name,
              qt.id AS token_id, qt.token_number, qt.seq_num, qt.status AS token_status,
              qt.qr_secret, qt.estimated_wait_min, qt.recommended_arrival_time
       FROM appointments a
       JOIN doctors d ON a.doctor_id = d.id
       JOIN departments dep ON a.department_id = dep.id
       JOIN queue_tokens qt ON qt.appointment_id = a.id
       WHERE a.patient_id = ?
       ORDER BY a.id DESC`,
      [req.user!.id]
    );

    const enriched = rows.map((row) => {
      const serving = queryOne<{ token_number: string }>(
        `SELECT token_number FROM queue_tokens
         WHERE doctor_id = ? AND queue_date = ? AND status = 'Serving' LIMIT 1`,
        [row.doctor_id, row.appointment_date]
      );
      const activeOrder = queryAll<{ id: number }>(
        `SELECT id FROM queue_tokens
         WHERE doctor_id = ? AND queue_date = ? AND status IN ('Waiting', 'Checked-In')
         ORDER BY CASE WHEN status = 'Checked-In' THEN 0 ELSE 1 END, seq_num ASC`,
        [row.doctor_id, row.appointment_date]
      );
      const idx = activeOrder.findIndex((t) => t.id === row.token_id);

      return {
        ...row,
        currently_serving_token: serving ? serving.token_number : 'None',
        patients_ahead: idx >= 0 ? idx : 0,
        queue_position: idx >= 0 ? idx + 1 : null,
      };
    });

    res.json(enriched);
  });

  app.post(
    '/api/appointments/:id/cancel',
    authenticate(['patient', 'staff', 'admin']),
    (req: AuthedRequest, res) => {
      const apptId = Number(req.params.id);
      const appt = queryOne<{
        id: number;
        patient_id: number | null;
        doctor_id: number;
        appointment_date: string;
      }>('SELECT id, patient_id, doctor_id, appointment_date FROM appointments WHERE id = ?', [
        apptId,
      ]);
      if (!appt) {
        res.status(404).json({ error: 'Appointment not found' });
        return;
      }
      if (req.user!.role === 'patient' && appt.patient_id !== req.user!.id) {
        res.status(403).json({ error: 'Not authorized to cancel this appointment' });
        return;
      }

      runSql(`UPDATE appointments SET status = 'Cancelled' WHERE id = ?`, [appt.id]);
      runSql(`UPDATE queue_tokens SET status = 'Cancelled' WHERE appointment_id = ?`, [appt.id]);
      recalculateDoctorQueue(appt.doctor_id, appt.appointment_date);
      res.json({ message: 'Appointment cancelled' });
    }
  );

  // --- QR Check-In (Module 4) ---
  app.get('/api/checkin/hospital-qr', (_req, res) => {
    res.json({ qr_code: RECEPTION_QR_CODE, label: 'OPD Reception Check-In QR' });
  });

  app.post(
    '/api/checkin/verify',
    authenticate(['patient', 'staff', 'admin']),
    (req: AuthedRequest, res) => {
      if (
        req.user!.role !== 'patient' &&
        req.user!.role !== 'admin' &&
        !req.user!.permissions?.includes('can_scan_qr')
      ) {
        res.status(403).json({ error: 'Permission "can_scan_qr" is disabled for your account' });
        return;
      }

      const { token_id, qr_code, token_number } = req.body ?? {};
      const today = new Date().toISOString().slice(0, 10);
      let tokenRow: {
        id: number;
        appointment_id: number;
        patient_id: number | null;
        doctor_id: number;
        token_number: string;
        queue_date: string;
        status: string;
        qr_secret: string;
      } | null = null;

      if (token_id) {
        tokenRow = queryOne('SELECT * FROM queue_tokens WHERE id = ?', [Number(token_id)]);
      } else if (typeof qr_code === 'string' && qr_code.trim()) {
        const cleanCode = qr_code.trim();
        tokenRow = queryOne('SELECT * FROM queue_tokens WHERE qr_secret = ?', [cleanCode]);
        if (!tokenRow && req.user!.role !== 'patient') {
          tokenRow = queryOne(
            'SELECT * FROM queue_tokens WHERE UPPER(token_number) = UPPER(?) AND queue_date = ?',
            [cleanCode, today]
          );
        }
      } else if (typeof token_number === 'string' && token_number.trim() && req.user!.role !== 'patient') {
        tokenRow = queryOne(
          'SELECT * FROM queue_tokens WHERE UPPER(token_number) = UPPER(?) AND queue_date = ?',
          [token_number.trim(), today]
        );
      }

      if (!tokenRow) {
        res.status(404).json({ error: 'Queue token or QR code not found' });
        return;
      }

      if (req.user!.role === 'patient') {
        if (tokenRow.patient_id !== req.user!.id) {
          res.status(403).json({ error: 'Not authorized for this token' });
          return;
        }
        if (qr_code !== RECEPTION_QR_CODE && qr_code !== tokenRow.qr_secret) {
          res.status(400).json({ error: 'Invalid OPD Reception QR code' });
          return;
        }
      }

      if (!['Waiting', 'Checked-In'].includes(tokenRow.status)) {
        res.status(400).json({ error: `Cannot check in token in status: ${tokenRow.status}` });
        return;
      }

      const nowIso = new Date().toISOString();
      runSql(`UPDATE queue_tokens SET status = 'Checked-In', checked_in_at = ? WHERE id = ?`, [
        nowIso,
        tokenRow.id,
      ]);
      runSql(`UPDATE appointments SET status = 'Checked-In' WHERE id = ?`, [
        tokenRow.appointment_id,
      ]);
      if (tokenRow.patient_id) {
        runSql(
          `INSERT INTO notifications (patient_id, title, message) VALUES (?, ?, ?)`,
          [
            tokenRow.patient_id,
            `Checked In (${tokenRow.token_number})`,
            `QR Check-In verified for token ${tokenRow.token_number}. Please remain near the OPD consultation room.`,
          ]
        );
        io.emit('notification:new', { patientId: tokenRow.patient_id });
      }

      recalculateDoctorQueue(tokenRow.doctor_id, tokenRow.queue_date);
      res.json({ message: 'Checked in successfully', token_number: tokenRow.token_number });
    }
  );

  // --- Walk-in Patient Registration (Staff Panel) ---
  app.post(
    '/api/walkins',
    authenticate(['staff', 'doctor', 'admin'], 'can_register_walkin'),
    (req, res) => {
      const { patient_name, patient_phone, doctor_id, auto_check_in } = req.body ?? {};
      const doctorId = Number(doctor_id);
      if (typeof patient_name !== 'string' || patient_name.trim().length < 2 || !doctorId) {
        res.status(400).json({ error: 'Patient full name and doctor selection are required' });
        return;
      }

      const doctor = queryOne<{
        id: number;
        department_id: number;
        name: string;
        department_name: string;
        token_prefix: string;
      }>(
        `SELECT d.id, d.department_id, d.name, dep.name AS department_name, dep.token_prefix
         FROM doctors d JOIN departments dep ON d.department_id = dep.id WHERE d.id = ?`,
        [doctorId]
      );
      if (!doctor) {
        res.status(404).json({ error: 'Doctor not found' });
        return;
      }

      const today = new Date().toISOString().slice(0, 10);
      const nowIso = new Date().toISOString();
      const checkInNow = auto_check_in !== false;
      const slotLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      const appt = runSql(
        `INSERT INTO appointments (patient_id, patient_label, patient_phone, is_walkin, doctor_id, department_id, appointment_date, slot_time, status)
         VALUES (NULL, ?, ?, 1, ?, ?, ?, ?, ?)`,
        [
          patient_name.trim(),
          typeof patient_phone === 'string' ? patient_phone.trim() : '',
          doctorId,
          doctor.department_id,
          today,
          `Walk-In (${slotLabel})`,
          checkInNow ? 'Checked-In' : 'Booked',
        ]
      );

      const maxSeqRow = queryOne<{ max_seq: number }>(
        `SELECT COALESCE(MAX(seq_num), 0) AS max_seq FROM queue_tokens WHERE doctor_id = ? AND queue_date = ?`,
        [doctorId, today]
      );
      const seqNum = (maxSeqRow?.max_seq ?? 0) + 1;
      const tokenNumber = `${doctor.token_prefix}-${100 + seqNum}`;
      const qrSecret = `QR-${tokenNumber}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      runSql(
        `INSERT INTO queue_tokens (appointment_id, patient_id, doctor_id, token_number, seq_num, queue_date, status, qr_secret, checked_in_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
        [
          appt.lastInsertRowid,
          doctorId,
          tokenNumber,
          seqNum,
          today,
          checkInNow ? 'Checked-In' : 'Waiting',
          qrSecret,
          checkInNow ? nowIso : null,
        ]
      );

      recalculateDoctorQueue(doctorId, today);
      const createdToken = queryOne('SELECT * FROM queue_tokens WHERE appointment_id = ?', [
        appt.lastInsertRowid,
      ]);

      res.status(201).json({
        appointment_id: appt.lastInsertRowid,
        patient_name: patient_name.trim(),
        patient_phone: typeof patient_phone === 'string' ? patient_phone.trim() : '',
        doctor_name: doctor.name,
        department_name: doctor.department_name,
        token: createdToken,
      });
    }
  );

  // --- Staff / Doctor Queue Console (Module 5) ---
  app.get('/api/queue/doctor/:doctorId', authenticate(['staff', 'doctor', 'admin']), (req, res) => {
    const doctorId = Number(req.params.doctorId);
    const date =
      typeof req.query.date === 'string' && req.query.date
        ? req.query.date
        : new Date().toISOString().slice(0, 10);

    const doctor = queryOne(
      `SELECT d.*, dep.name AS department_name FROM doctors d
       JOIN departments dep ON d.department_id = dep.id WHERE d.id = ?`,
      [doctorId]
    );
    if (!doctor) {
      res.status(404).json({ error: 'Doctor not found' });
      return;
    }

    const serving = queryOne(
      `SELECT qt.*, COALESCE(u.name, a.patient_label) AS patient_name, a.slot_time, a.is_walkin
       FROM queue_tokens qt
       JOIN appointments a ON qt.appointment_id = a.id
       LEFT JOIN users u ON qt.patient_id = u.id
       WHERE qt.doctor_id = ? AND qt.queue_date = ? AND qt.status = 'Serving' LIMIT 1`,
      [doctorId, date]
    );

    const waitingList = queryAll(
      `SELECT qt.*, COALESCE(u.name, a.patient_label) AS patient_name,
              COALESCE(NULLIF(u.phone, ''), a.patient_phone, '') AS patient_phone,
              a.slot_time, a.is_walkin
       FROM queue_tokens qt
       JOIN appointments a ON qt.appointment_id = a.id
       LEFT JOIN users u ON qt.patient_id = u.id
       WHERE qt.doctor_id = ? AND qt.queue_date = ? AND qt.status IN ('Waiting', 'Checked-In')
       ORDER BY CASE WHEN qt.status = 'Checked-In' THEN 0 ELSE 1 END, qt.seq_num ASC`,
      [doctorId, date]
    );

    const todayAppointments = queryAll(
      `SELECT qt.*, COALESCE(u.name, a.patient_label) AS patient_name,
              COALESCE(NULLIF(u.phone, ''), a.patient_phone, '') AS patient_phone,
              a.slot_time, a.is_walkin
       FROM queue_tokens qt
       JOIN appointments a ON qt.appointment_id = a.id
       LEFT JOIN users u ON qt.patient_id = u.id
       WHERE qt.doctor_id = ? AND qt.queue_date = ? AND qt.status != 'Cancelled'
       ORDER BY qt.seq_num ASC`,
      [doctorId, date]
    );

    const completedRow = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM queue_tokens WHERE doctor_id = ? AND queue_date = ? AND status = 'Completed'`,
      [doctorId, date]
    );

    res.json({
      doctor,
      serving,
      waitingList,
      todayAppointments,
      completedToday: completedRow?.cnt ?? 0,
    });
  });

  app.post(
    '/api/queue/doctor/:doctorId/call-next',
    authenticate(['staff', 'doctor', 'admin'], 'can_manage_queue'),
    (req, res) => {
      const doctorId = Number(req.params.doctorId);
      const date =
        typeof req.body?.date === 'string' && req.body.date
          ? req.body.date
          : new Date().toISOString().slice(0, 10);

      const doctor = queryOne<{
        id: number;
        department_id: number;
        name: string;
        avg_consult_min: number;
        status: string;
      }>('SELECT * FROM doctors WHERE id = ?', [doctorId]);
      if (!doctor) {
        res.status(404).json({ error: 'Doctor not found' });
        return;
      }

      const nowIso = new Date().toISOString();
      const now = new Date();
      const currentServing = queryOne<{
        id: number;
        appointment_id: number;
        called_at: string | null;
        checked_in_at: string | null;
        estimated_wait_min: number;
      }>(
        `SELECT * FROM queue_tokens WHERE doctor_id = ? AND queue_date = ? AND status = 'Serving' LIMIT 1`,
        [doctor.id, date]
      );

      if (currentServing) {
        const durationMin = currentServing.called_at
          ? Math.max(1, (Date.now() - new Date(currentServing.called_at).getTime()) / 60000)
          : doctor.avg_consult_min;
        const waitMin =
          currentServing.checked_in_at && currentServing.called_at
            ? Math.max(
                1,
                (new Date(currentServing.called_at).getTime() -
                  new Date(currentServing.checked_in_at).getTime()) /
                  60000
              )
            : currentServing.estimated_wait_min;

        runSql(`UPDATE queue_tokens SET status = 'Completed', completed_at = ? WHERE id = ?`, [
          nowIso,
          currentServing.id,
        ]);
        runSql(`UPDATE appointments SET status = 'Completed' WHERE id = ?`, [
          currentServing.appointment_id,
        ]);

        const remainingAhead = queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM queue_tokens
           WHERE doctor_id = ? AND queue_date = ? AND status IN ('Waiting', 'Checked-In')`,
          [doctor.id, date]
        );
        runSql(
          `INSERT INTO consultation_history (doctor_id, department_id, actual_duration_min, actual_wait_min, patients_ahead, doctor_status, hour_of_day, day_of_week)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doctor.id,
            doctor.department_id,
            Number(durationMin.toFixed(1)),
            Number(waitMin.toFixed(1)),
            remainingAhead?.cnt ?? 0,
            doctor.status,
            now.getHours(),
            (now.getDay() + 6) % 7,
          ]
        );
      }

      const nextToken = queryOne<{
        id: number;
        appointment_id: number;
        patient_id: number | null;
        token_number: string;
      }>(
        `SELECT * FROM queue_tokens
         WHERE doctor_id = ? AND queue_date = ? AND status = 'Checked-In'
         ORDER BY seq_num ASC LIMIT 1`,
        [doctor.id, date]
      );

      if (!nextToken) {
        recalculateDoctorQueue(doctor.id, date);
        res.status(400).json({
          error:
            'No checked-in patients in queue. Patients must check in via QR before being called (or click Verify Check-In first).',
        });
        return;
      }

      runSql(`UPDATE queue_tokens SET status = 'Serving', called_at = ? WHERE id = ?`, [
        nowIso,
        nextToken.id,
      ]);
      runSql(`UPDATE appointments SET status = 'In-Consultation' WHERE id = ?`, [
        nextToken.appointment_id,
      ]);

      if (nextToken.patient_id) {
        runSql(
          `INSERT INTO notifications (patient_id, title, message) VALUES (?, ?, ?)`,
          [
            nextToken.patient_id,
            `Your Turn Now (${nextToken.token_number})`,
            `Please proceed inside ${doctor.name}'s consultation room.`,
          ]
        );
        io.emit('notification:new', { patientId: nextToken.patient_id });
      }

      recalculateDoctorQueue(doctor.id, date);
      res.json({ called: nextToken });
    }
  );

  app.post(
    '/api/queue/doctor/:doctorId/complete-current',
    authenticate(['staff', 'doctor', 'admin'], 'can_manage_queue'),
    (req, res) => {
      const doctorId = Number(req.params.doctorId);
      const date =
        typeof req.body?.date === 'string' && req.body.date
          ? req.body.date
          : new Date().toISOString().slice(0, 10);

      const doctor = queryOne<{
        id: number;
        department_id: number;
        avg_consult_min: number;
        status: string;
      }>('SELECT * FROM doctors WHERE id = ?', [doctorId]);
      if (!doctor) {
        res.status(404).json({ error: 'Doctor not found' });
        return;
      }

      const currentServing = queryOne<{
        id: number;
        appointment_id: number;
        patient_id: number | null;
        token_number: string;
        called_at: string | null;
        checked_in_at: string | null;
        estimated_wait_min: number;
      }>(
        `SELECT * FROM queue_tokens WHERE doctor_id = ? AND queue_date = ? AND status = 'Serving' LIMIT 1`,
        [doctor.id, date]
      );

      if (!currentServing) {
        res.status(400).json({ error: 'No active patient is currently in consultation.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const now = new Date();
      const durationMin = currentServing.called_at
        ? Math.max(1, (Date.now() - new Date(currentServing.called_at).getTime()) / 60000)
        : doctor.avg_consult_min;
      const waitMin =
        currentServing.checked_in_at && currentServing.called_at
          ? Math.max(
              1,
              (new Date(currentServing.called_at).getTime() -
                new Date(currentServing.checked_in_at).getTime()) /
                60000
            )
          : currentServing.estimated_wait_min;

      runSql(`UPDATE queue_tokens SET status = 'Completed', completed_at = ? WHERE id = ?`, [
        nowIso,
        currentServing.id,
      ]);
      runSql(`UPDATE appointments SET status = 'Completed' WHERE id = ?`, [
        currentServing.appointment_id,
      ]);

      const remainingAhead = queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM queue_tokens
         WHERE doctor_id = ? AND queue_date = ? AND status IN ('Waiting', 'Checked-In')`,
        [doctor.id, date]
      );
      runSql(
        `INSERT INTO consultation_history (doctor_id, department_id, actual_duration_min, actual_wait_min, patients_ahead, doctor_status, hour_of_day, day_of_week)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          doctor.id,
          doctor.department_id,
          Number(durationMin.toFixed(1)),
          Number(waitMin.toFixed(1)),
          remainingAhead?.cnt ?? 0,
          doctor.status,
          now.getHours(),
          (now.getDay() + 6) % 7,
        ]
      );

      if (currentServing.patient_id) {
        runSql(
          `INSERT INTO notifications (patient_id, title, message) VALUES (?, ?, ?)`,
          [
            currentServing.patient_id,
            `Consultation Completed (${currentServing.token_number})`,
            `Your OPD consultation for token ${currentServing.token_number} has been marked completed.`,
          ]
        );
        io.emit('notification:new', { patientId: currentServing.patient_id });
      }

      recalculateDoctorQueue(doctor.id, date);
      res.json({ message: 'Consultation marked as completed', token_number: currentServing.token_number });
    }
  );

  app.post(
    '/api/queue/token/:tokenId/recall',
    authenticate(['staff', 'doctor', 'admin'], 'can_manage_queue'),
    (req, res) => {
      const tokenId = Number(req.params.tokenId);
      const tokenRow = queryOne<{
        id: number;
        patient_id: number | null;
        doctor_id: number;
        token_number: string;
        queue_date: string;
        status: string;
      }>(`SELECT * FROM queue_tokens WHERE id = ?`, [tokenId]);

      if (!tokenRow) {
        res.status(404).json({ error: 'Queue token not found' });
        return;
      }
      if (!['Serving', 'Checked-In', 'Waiting'].includes(tokenRow.status)) {
        res.status(400).json({ error: `Cannot recall token in status ${tokenRow.status}` });
        return;
      }

      const doctor = queryOne<{ name: string }>(`SELECT name FROM doctors WHERE id = ?`, [
        tokenRow.doctor_id,
      ]);

      if (tokenRow.status === 'Serving') {
        runSql(`UPDATE queue_tokens SET called_at = ? WHERE id = ?`, [
          new Date().toISOString(),
          tokenRow.id,
        ]);
      }

      if (tokenRow.patient_id) {
        runSql(`INSERT INTO notifications (patient_id, title, message) VALUES (?, ?, ?)`, [
          tokenRow.patient_id,
          `Recall Notice (${tokenRow.token_number})`,
          `Please report immediately to ${doctor?.name ?? 'your consultation room'} for token ${tokenRow.token_number}.`,
        ]);
        io.emit('notification:new', { patientId: tokenRow.patient_id });
      }

      io.emit('queue:updated', { doctorId: tokenRow.doctor_id, queueDate: tokenRow.queue_date });
      res.json({ message: `Recalled patient token ${tokenRow.token_number}`, token_number: tokenRow.token_number });
    }
  );

  app.post(
    '/api/queue/token/:tokenId/skip',
    authenticate(['staff', 'doctor', 'admin'], 'can_manage_queue'),
    (req, res) => {
      const tokenId = Number(req.params.tokenId);
      const tokenRow = queryOne<{
        id: number;
        appointment_id: number;
        patient_id: number | null;
        doctor_id: number;
        token_number: string;
        queue_date: string;
        status: string;
      }>(`SELECT * FROM queue_tokens WHERE id = ?`, [tokenId]);

      if (!tokenRow) {
        res.status(404).json({ error: 'Queue token not found' });
        return;
      }
      if (!['Serving', 'Checked-In', 'Waiting'].includes(tokenRow.status)) {
        res.status(400).json({ error: `Cannot skip token in status ${tokenRow.status}` });
        return;
      }

      const maxSeqRow = queryOne<{ max_seq: number }>(
        `SELECT COALESCE(MAX(seq_num), 0) AS max_seq FROM queue_tokens WHERE doctor_id = ? AND queue_date = ?`,
        [tokenRow.doctor_id, tokenRow.queue_date]
      );
      const nextSeq = (maxSeqRow?.max_seq ?? 0) + 1;
      const nextStatus = tokenRow.status === 'Serving' ? 'Checked-In' : tokenRow.status;

      runSql(`UPDATE queue_tokens SET seq_num = ?, status = ? WHERE id = ?`, [
        nextSeq,
        nextStatus,
        tokenRow.id,
      ]);
      if (tokenRow.status === 'Serving') {
        runSql(`UPDATE appointments SET status = 'Checked-In' WHERE id = ?`, [
          tokenRow.appointment_id,
        ]);
      }

      if (tokenRow.patient_id) {
        runSql(`INSERT INTO notifications (patient_id, title, message) VALUES (?, ?, ?)`, [
          tokenRow.patient_id,
          `Queue Position Updated (${tokenRow.token_number})`,
          `Token ${tokenRow.token_number} was deferred in the queue. Please stay near the waiting area for your updated turn.`,
        ]);
        io.emit('notification:new', { patientId: tokenRow.patient_id });
      }

      recalculateDoctorQueue(tokenRow.doctor_id, tokenRow.queue_date);
      res.json({
        message: `Moved token ${tokenRow.token_number} back in queue`,
        token_number: tokenRow.token_number,
      });
    }
  );

  app.get('/api/dashboard/overview', authenticate(['staff', 'doctor', 'admin']), (req, res) => {
    const date =
      typeof req.query.date === 'string' && req.query.date
        ? req.query.date
        : new Date().toISOString().slice(0, 10);

    const appointments = queryAll<{
      token_status: string;
      is_walkin: number;
      estimated_wait_min: number;
    }>(
      `SELECT a.*, COALESCE(u.name, a.patient_label) AS patient_name,
              COALESCE(NULLIF(u.phone, ''), a.patient_phone, '') AS patient_phone,
              d.name AS doctor_name, dep.name AS department_name,
              qt.id AS token_id, qt.token_number, qt.status AS token_status,
              qt.qr_secret, qt.estimated_wait_min
       FROM appointments a
       JOIN doctors d ON a.doctor_id = d.id
       JOIN departments dep ON a.department_id = dep.id
       JOIN queue_tokens qt ON qt.appointment_id = a.id
       LEFT JOIN users u ON a.patient_id = u.id
       WHERE a.appointment_date = ?
       ORDER BY a.id DESC`,
      [date]
    );

    const activeWaitList = appointments.filter((a) =>
      ['Waiting', 'Checked-In'].includes(a.token_status)
    );
    const waitSource = activeWaitList.length > 0 ? activeWaitList : appointments;
    const avgWaitMin =
      waitSource.length > 0
        ? Math.round(
            waitSource.reduce((acc, a) => acc + Number(a.estimated_wait_min || 0), 0) /
              waitSource.length
          )
        : 0;

    const stats = {
      total: appointments.length,
      walkins: appointments.filter((a) => a.is_walkin === 1).length,
      waiting: appointments.filter((a) => a.token_status === 'Waiting').length,
      checkedIn: appointments.filter((a) => a.token_status === 'Checked-In').length,
      serving: appointments.filter((a) => a.token_status === 'Serving').length,
      completed: appointments.filter((a) => a.token_status === 'Completed').length,
      avgWaitMin,
    };

    res.json({ stats, appointments });
  });

  // --- Daily & System-Wide Reports ---
  app.get(
    '/api/reports/daily',
    authenticate(['staff', 'doctor', 'admin'], 'can_view_reports'),
    (req, res) => {
      const date =
        typeof req.query.date === 'string' && req.query.date
          ? req.query.date
          : new Date().toISOString().slice(0, 10);

      const rows = queryAll<{
        is_walkin: number;
        token_status: string;
        estimated_wait_min: number;
        department_name: string;
      }>(
        `SELECT a.is_walkin, qt.status AS token_status, qt.estimated_wait_min, dep.name AS department_name
         FROM appointments a
         JOIN departments dep ON a.department_id = dep.id
         JOIN queue_tokens qt ON qt.appointment_id = a.id
         WHERE a.appointment_date = ?`,
        [date]
      );

      const histAgg = queryOne<{ avg_wait: number | null; avg_dur: number | null }>(
        `SELECT AVG(actual_wait_min) AS avg_wait, AVG(actual_duration_min) AS avg_dur
         FROM consultation_history`
      );

      const deptMap = new Map<
        string,
        { total: number; walkins: number; checked_in: number; completed: number; waitSum: number }
      >();
      for (const r of rows) {
        const cur = deptMap.get(r.department_name) || {
          total: 0,
          walkins: 0,
          checked_in: 0,
          completed: 0,
          waitSum: 0,
        };
        cur.total++;
        if (r.is_walkin === 1) cur.walkins++;
        if (r.token_status === 'Checked-In') cur.checked_in++;
        if (r.token_status === 'Completed') cur.completed++;
        cur.waitSum += Number(r.estimated_wait_min || 0);
        deptMap.set(r.department_name, cur);
      }

      const departmentBreakdown = Array.from(deptMap.entries()).map(([department_name, v]) => ({
        department_name,
        total: v.total,
        walkins: v.walkins,
        checked_in: v.checked_in,
        completed: v.completed,
        avg_est_wait: v.total > 0 ? Number((v.waitSum / v.total).toFixed(1)) : 0,
      }));

      const doctorThroughput = queryAll(
        `SELECT d.name AS doctor_name, dep.name AS department_name, d.status,
                (SELECT COUNT(*) FROM queue_tokens qt WHERE qt.doctor_id = d.id AND qt.queue_date = ? AND qt.status = 'Completed') AS completed_today,
                (SELECT COUNT(*) FROM queue_tokens qt WHERE qt.doctor_id = d.id AND qt.queue_date = ? AND qt.status IN ('Waiting', 'Checked-In')) AS waiting_now,
                COALESCE((SELECT ROUND(AVG(actual_duration_min), 1) FROM consultation_history ch WHERE ch.doctor_id = d.id), d.avg_consult_min) AS avg_actual_duration
         FROM doctors d
         JOIN departments dep ON d.department_id = dep.id
         ORDER BY d.id ASC`,
        [date, date]
      );

      res.json({
        date,
        totals: {
          total_appointments: rows.length,
          walkin_count: rows.filter((r) => r.is_walkin === 1).length,
          online_count: rows.filter((r) => r.is_walkin !== 1).length,
          waiting: rows.filter((r) => r.token_status === 'Waiting').length,
          checked_in: rows.filter((r) => r.token_status === 'Checked-In').length,
          serving: rows.filter((r) => r.token_status === 'Serving').length,
          completed: rows.filter((r) => r.token_status === 'Completed').length,
          cancelled: rows.filter((r) => r.token_status === 'Cancelled').length,
          avg_wait_min: Number((histAgg?.avg_wait ?? 18.4).toFixed(1)),
          avg_consult_min: Number((histAgg?.avg_dur ?? 9.5).toFixed(1)),
        },
        departmentBreakdown,
        doctorThroughput,
      });
    }
  );

  // --- Hospital Schedule & System Settings (Admin) ---
  app.get('/api/settings', authenticate(['staff', 'doctor', 'admin']), (_req, res) => {
    const rows = queryAll<{ key: string; value: string }>('SELECT key, value FROM system_settings');
    const settings: Record<string, string> = {};
    for (const r of rows) settings[r.key] = r.value;
    res.json(settings);
  });

  app.patch('/api/settings', authenticate(['admin']), (req, res) => {
    const allowedKeys = [
      'hospital_name',
      'opd_open_time',
      'opd_close_time',
      'slot_duration_min',
      'arrival_buffer_min',
    ];
    for (const key of allowedKeys) {
      if (typeof req.body?.[key] === 'string' && req.body[key].trim()) {
        runSql(`INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)`, [
          key,
          req.body[key].trim(),
        ]);
      }
    }
    const rows = queryAll<{ key: string; value: string }>('SELECT key, value FROM system_settings');
    const settings: Record<string, string> = {};
    for (const r of rows) settings[r.key] = r.value;
    res.json(settings);
  });

  // --- Notifications ---
  app.get('/api/notifications/my', authenticate(['patient']), (req: AuthedRequest, res) => {
    res.json(
      queryAll('SELECT * FROM notifications WHERE patient_id = ? ORDER BY id DESC LIMIT 30', [
        req.user!.id,
      ])
    );
  });

  // --- AI Model & Training Lab Routes (Module 3) ---
  app.get('/api/ml/status', (_req, res) => {
    const artifact = ensureModelLoaded(loadRealLogsForTraining());
    const realHistory = queryAll(
      `SELECT ch.*, d.name AS doctor_name, dep.name AS department_name
       FROM consultation_history ch
       JOIN doctors d ON ch.doctor_id = d.id
       JOIN departments dep ON ch.department_id = dep.id
       ORDER BY ch.id DESC LIMIT 20`
    );
    res.json({
      trainedAt: artifact.trainedAt,
      datasetSize: artifact.datasetSize,
      realLogCount: artifact.realLogCount,
      bestModelName: artifact.bestModelName,
      metrics: artifact.metrics,
      featureImportances: artifact.featureImportances,
      datasetPreview: artifact.datasetPreview,
      recentHospitalLogs: realHistory,
    });
  });

  app.post('/api/ml/train', (req, res) => {
    const rawCount = Number(req.body?.sampleCount ?? 5000);
    const sampleCount = Math.min(10000, Math.max(500, Number.isFinite(rawCount) ? rawCount : 5000));
    const includeRealLogs = req.body?.includeRealLogs !== false;
    const realLogs = includeRealLogs ? loadRealLogsForTraining() : [];

    const artifact = trainAndEvaluateModels(sampleCount, realLogs);

    // Recalculate all active doctor queues using the newly trained model
    const doctors = queryAll<{ id: number }>('SELECT id FROM doctors');
    for (const d of doctors) {
      recalculateDoctorQueue(d.id);
    }

    res.json({
      trainedAt: artifact.trainedAt,
      datasetSize: artifact.datasetSize,
      realLogCount: artifact.realLogCount,
      bestModelName: artifact.bestModelName,
      metrics: artifact.metrics,
      featureImportances: artifact.featureImportances,
      datasetPreview: artifact.datasetPreview,
    });
  });

  app.post('/api/ml/predict', (req, res) => {
    const {
      department = 'Cardiology',
      doctor_avg_consult_min = 10,
      patients_ahead = 4,
      current_consult_elapsed_min = 3,
      doctor_status = 'Available',
      hour_of_day = new Date().getHours(),
      day_of_week = (new Date().getDay() + 6) % 7,
    } = req.body ?? {};

    const result = predictWaitingTime({
      department: String(department),
      doctor_avg_consult_min: Math.min(30, Math.max(1, Number(doctor_avg_consult_min) || 8)),
      patients_ahead: Math.min(40, Math.max(0, Number(patients_ahead) || 0)),
      current_consult_elapsed_min: Math.min(
        40,
        Math.max(0, Number(current_consult_elapsed_min) || 0)
      ),
      doctor_status: ['Available', 'On break', 'Away', 'In Consultation', 'Offline'].includes(
        doctor_status
      )
        ? doctor_status
        : 'Available',
      hour_of_day: Math.min(23, Math.max(0, Number(hour_of_day) || 10)),
      day_of_week: Math.min(6, Math.max(0, Number(day_of_week) || 1)),
    });

    res.json(result);
  });

  app.get('/api/ml/dataset.csv', (_req, res) => {
    const csv = getDatasetCsv(5000);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="simulated_opd_data.csv"');
    res.send(csv);
  });

  // --- Vite / Static Frontend Serving ---
  const baseDir = import.meta.dirname || process.cwd();
  const distDir = path.resolve(baseDir, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const shouldUseViteDev =
    process.env.NODE_ENV !== 'production' &&
    process.env.npm_lifecycle_event !== 'start' &&
    (!fs.existsSync(distIndex) || process.env.npm_lifecycle_event === 'dev');

  if (shouldUseViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (fs.existsSync(distIndex)) {
        res.sendFile(distIndex);
      } else {
        res.status(200).send('MedQueue OPD API is running');
      }
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).json({ ok: true, service: 'MedQueue OPD' });
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`MedQueue OPD server running on http://0.0.0.0:${PORT}`);
    if (!hasPretrainedModelArtifact()) {
      setImmediate(() => {
        try {
          ensureModelLoaded(loadRealLogsForTraining());
        } catch (err) {
          console.error('Background ML initialization failed:', err);
        }
      });
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
