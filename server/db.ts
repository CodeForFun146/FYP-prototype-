import fs from 'fs';
import os from 'os';
import path from 'path';
import initSqlJs from 'sql.js';
import type { Database, SqlValue } from 'sql.js';

const BASE_DIR = import.meta.dirname ? path.resolve(import.meta.dirname, '..') : process.cwd();
const PRIMARY_DB_PATH = path.resolve(BASE_DIR, 'hospital.db');
const TMP_DB_PATH = path.join(os.tmpdir(), 'hospital.db');

function resolveWritableDbPath(): string {
  try {
    if (fs.existsSync(PRIMARY_DB_PATH)) {
      fs.accessSync(PRIMARY_DB_PATH, fs.constants.R_OK | fs.constants.W_OK);
      return PRIMARY_DB_PATH;
    }
    fs.accessSync(BASE_DIR, fs.constants.W_OK);
    return PRIMARY_DB_PATH;
  } catch {
    if (fs.existsSync(PRIMARY_DB_PATH) && !fs.existsSync(TMP_DB_PATH)) {
      try {
        fs.copyFileSync(PRIMARY_DB_PATH, TMP_DB_PATH);
      } catch {
        // start fresh in tmpdir if copy fails
      }
    }
    return TMP_DB_PATH;
  }
}

let DB_PATH = resolveWritableDbPath();
let db: Database | null = null;

export function saveDb(): void {
  if (!db) return;
  const data = db.export();
  try {
    fs.writeFileSync(DB_PATH, Buffer.from(data));
  } catch {
    if (DB_PATH !== TMP_DB_PATH) {
      DB_PATH = TMP_DB_PATH;
      fs.writeFileSync(DB_PATH, Buffer.from(data));
    }
  }
}

export function queryAll<T = Record<string, unknown>>(
  sql: string,
  params: SqlValue[] = []
): T[] {
  if (!db) throw new Error('Database not initialized');
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as T);
  }
  stmt.free();
  return rows;
}

export function queryOne<T = Record<string, unknown>>(
  sql: string,
  params: SqlValue[] = []
): T | null {
  const rows = queryAll<T>(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

export function runSql(
  sql: string,
  params: SqlValue[] = []
): { lastInsertRowid: number } {
  if (!db) throw new Error('Database not initialized');
  db.run(sql, params);
  const res = db.exec('SELECT last_insert_rowid() AS id');
  const idVal = res[0]?.values?.[0]?.[0];
  const lastInsertRowid = typeof idVal === 'number' ? idVal : Number(idVal ?? 0);
  saveDb();
  return { lastInsertRowid };
}

export async function initDatabase(): Promise<void> {
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(fs.readFileSync(DB_PATH));
  } else {
    db = new SQL.Database();
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      phone TEXT DEFAULT '',
      role TEXT NOT NULL CHECK(role IN ('patient', 'doctor', 'staff', 'admin')),
      permissions TEXT DEFAULT '[]',
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      token_prefix TEXT NOT NULL,
      description TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS doctors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      specialization TEXT NOT NULL,
      avatar_url TEXT DEFAULT '',
      avg_consult_min REAL DEFAULT 8.0,
      status TEXT DEFAULT 'Available' CHECK(status IN ('Available', 'On break', 'Away', 'In Consultation', 'Offline')),
      schedule_start TEXT DEFAULT '09:00',
      schedule_end TEXT DEFAULT '16:00',
      FOREIGN KEY (department_id) REFERENCES departments(id)
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER,
      patient_label TEXT NOT NULL,
      patient_phone TEXT DEFAULT '',
      is_walkin INTEGER DEFAULT 0,
      doctor_id INTEGER NOT NULL,
      department_id INTEGER NOT NULL,
      appointment_date TEXT NOT NULL,
      slot_time TEXT NOT NULL,
      status TEXT DEFAULT 'Booked',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (patient_id) REFERENCES users(id),
      FOREIGN KEY (doctor_id) REFERENCES doctors(id),
      FOREIGN KEY (department_id) REFERENCES departments(id)
    );

    CREATE TABLE IF NOT EXISTS queue_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_id INTEGER NOT NULL,
      patient_id INTEGER,
      doctor_id INTEGER NOT NULL,
      token_number TEXT NOT NULL,
      seq_num INTEGER NOT NULL,
      queue_date TEXT NOT NULL,
      status TEXT DEFAULT 'Waiting' CHECK(status IN ('Waiting', 'Checked-In', 'Serving', 'Completed', 'Cancelled')),
      qr_secret TEXT NOT NULL,
      estimated_wait_min INTEGER DEFAULT 10,
      recommended_arrival_time TEXT DEFAULT '',
      checked_in_at TEXT,
      called_at TEXT,
      completed_at TEXT,
      FOREIGN KEY (appointment_id) REFERENCES appointments(id),
      FOREIGN KEY (patient_id) REFERENCES users(id),
      FOREIGN KEY (doctor_id) REFERENCES doctors(id)
    );

    CREATE TABLE IF NOT EXISTS consultation_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doctor_id INTEGER NOT NULL,
      department_id INTEGER NOT NULL,
      actual_duration_min REAL NOT NULL,
      actual_wait_min REAL NOT NULL,
      patients_ahead INTEGER DEFAULT 0,
      doctor_status TEXT DEFAULT 'Available',
      hour_of_day INTEGER DEFAULT 10,
      day_of_week INTEGER DEFAULT 1,
      recorded_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
  `);

  // Safe migrations for existing hospital.db files
  const doctorSchema = queryOne<{ sql: string }>(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'doctors'`
  );
  if (doctorSchema?.sql && !doctorSchema.sql.includes("'In Consultation'")) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE doctors_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        department_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        specialization TEXT NOT NULL,
        avatar_url TEXT DEFAULT '',
        avg_consult_min REAL DEFAULT 8.0,
        status TEXT DEFAULT 'Available' CHECK(status IN ('Available', 'On break', 'Away', 'In Consultation', 'Offline')),
        schedule_start TEXT DEFAULT '09:00',
        schedule_end TEXT DEFAULT '16:00',
        FOREIGN KEY (department_id) REFERENCES departments(id)
      );
      INSERT INTO doctors_new (id, department_id, name, specialization, avatar_url, avg_consult_min, status, schedule_start, schedule_end)
      SELECT id, department_id, name, specialization, avatar_url, avg_consult_min, status, schedule_start, schedule_end FROM doctors;
      DROP TABLE doctors;
      ALTER TABLE doctors_new RENAME TO doctors;
      PRAGMA foreign_keys = ON;
    `);
  }

  const userCols = queryAll<{ name: string }>(`PRAGMA table_info(users)`).map((c) => c.name);
  if (!userCols.includes('permissions')) {
    db.exec(`ALTER TABLE users ADD COLUMN permissions TEXT DEFAULT '[]'`);
  }
  if (!userCols.includes('is_active')) {
    db.exec(`ALTER TABLE users ADD COLUMN is_active INTEGER DEFAULT 1`);
  }

  const apptCols = queryAll<{ name: string }>(`PRAGMA table_info(appointments)`).map((c) => c.name);
  if (!apptCols.includes('patient_phone')) {
    db.exec(`ALTER TABLE appointments ADD COLUMN patient_phone TEXT DEFAULT ''`);
  }
  if (!apptCols.includes('is_walkin')) {
    db.exec(`ALTER TABLE appointments ADD COLUMN is_walkin INTEGER DEFAULT 0`);
  }

  const defaultSettings: Record<string, string> = {
    hospital_name: 'MedQueue General Hospital — Outpatient Department',
    opd_open_time: '09:00',
    opd_close_time: '16:00',
    slot_duration_min: '30',
    arrival_buffer_min: '10',
  };
  for (const [k, v] of Object.entries(defaultSettings)) {
    db.run(`INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)`, [k, v]);
  }

  const deptCount = queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM departments');
  if (!deptCount || deptCount.count === 0) {
    seedClinicalCatalogAndQueue();
  }
  saveDb();
}

function seedClinicalCatalogAndQueue(): void {
  const d1 = runSql(
    `INSERT INTO departments (name, token_prefix, description) VALUES (?, ?, ?)`,
    ['Cardiology', 'A', 'Cardiovascular outpatient diagnostics and consultations']
  );
  const d2 = runSql(
    `INSERT INTO departments (name, token_prefix, description) VALUES (?, ?, ?)`,
    ['Pediatrics', 'B', 'Childhood wellness, acute care, and immunizations']
  );
  const d3 = runSql(
    `INSERT INTO departments (name, token_prefix, description) VALUES (?, ?, ?)`,
    ['Orthopedics', 'C', 'Musculoskeletal trauma, joint, and spine clinic']
  );
  const d4 = runSql(
    `INSERT INTO departments (name, token_prefix, description) VALUES (?, ?, ?)`,
    ['General Medicine', 'D', 'Primary outpatient triage and internal medicine']
  );

  const doc1 = runSql(
    `INSERT INTO doctors (department_id, name, specialization, avatar_url, avg_consult_min, status) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      d1.lastInsertRowid,
      'Dr. Ayesha Khan',
      'Senior Cardiologist',
      '/src/assets/images/doctor_ayesha_khan_1795633116895.jpg',
      11.5,
      'Available',
    ]
  );
  const doc2 = runSql(
    `INSERT INTO doctors (department_id, name, specialization, avatar_url, avg_consult_min, status) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      d2.lastInsertRowid,
      'Dr. Hamza Tariq',
      'Consultant Pediatrician',
      '/src/assets/images/doctor_hamza_tariq_1795633116616.jpg',
      8.5,
      'Available',
    ]
  );
  const doc3 = runSql(
    `INSERT INTO doctors (department_id, name, specialization, avatar_url, avg_consult_min, status) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      d3.lastInsertRowid,
      'Dr. Usman Malik',
      'Orthopedic Surgeon',
      '/src/assets/images/doctor_usman_malik_1795633118162.jpg',
      10.5,
      'Available',
    ]
  );
  const doc4 = runSql(
    `INSERT INTO doctors (department_id, name, specialization, avatar_url, avg_consult_min, status) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      d4.lastInsertRowid,
      'Dr. Sanaullah Jan',
      'General Physician',
      '/src/assets/images/doctor_sanaullah_jan_1795633119126.jpg',
      7.5,
      'Available',
    ]
  );

  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  // Seed active OPD walk-in queue for immediate live demonstration (no hardcoded user passwords)
  const seedQueue = [
    {
      doctorId: doc1.lastInsertRowid,
      deptId: d1.lastInsertRowid,
      label: 'Walk-in Patient #1',
      slot: '09:30 AM',
      apptStatus: 'In-Consultation',
      token: 'A-101',
      seq: 1,
      tokenStatus: 'Serving',
      wait: 0,
      arrival: 'Now',
      checkedIn: nowIso,
      called: nowIso,
    },
    {
      doctorId: doc1.lastInsertRowid,
      deptId: d1.lastInsertRowid,
      label: 'Walk-in Patient #2',
      slot: '10:00 AM',
      apptStatus: 'Checked-In',
      token: 'A-102',
      seq: 2,
      tokenStatus: 'Checked-In',
      wait: 8,
      arrival: 'Checked In',
      checkedIn: nowIso,
      called: null,
    },
    {
      doctorId: doc1.lastInsertRowid,
      deptId: d1.lastInsertRowid,
      label: 'Walk-in Patient #3',
      slot: '10:30 AM',
      apptStatus: 'Booked',
      token: 'A-103',
      seq: 3,
      tokenStatus: 'Waiting',
      wait: 20,
      arrival: '10:20 AM',
      checkedIn: null,
      called: null,
    },
    {
      doctorId: doc2.lastInsertRowid,
      deptId: d2.lastInsertRowid,
      label: 'Walk-in Patient #4',
      slot: '09:30 AM',
      apptStatus: 'In-Consultation',
      token: 'B-101',
      seq: 1,
      tokenStatus: 'Serving',
      wait: 0,
      arrival: 'Now',
      checkedIn: nowIso,
      called: nowIso,
    },
    {
      doctorId: doc2.lastInsertRowid,
      deptId: d2.lastInsertRowid,
      label: 'Walk-in Patient #5',
      slot: '10:00 AM',
      apptStatus: 'Booked',
      token: 'B-102',
      seq: 2,
      tokenStatus: 'Waiting',
      wait: 9,
      arrival: '10:05 AM',
      checkedIn: null,
      called: null,
    },
    {
      doctorId: doc3.lastInsertRowid,
      deptId: d3.lastInsertRowid,
      label: 'Walk-in Patient #6',
      slot: '10:00 AM',
      apptStatus: 'Checked-In',
      token: 'C-101',
      seq: 1,
      tokenStatus: 'Checked-In',
      wait: 11,
      arrival: 'Checked In',
      checkedIn: nowIso,
      called: null,
    },
    {
      doctorId: doc4.lastInsertRowid,
      deptId: d4.lastInsertRowid,
      label: 'Walk-in Patient #7',
      slot: '10:00 AM',
      apptStatus: 'In-Consultation',
      token: 'D-101',
      seq: 1,
      tokenStatus: 'Serving',
      wait: 0,
      arrival: 'Now',
      checkedIn: nowIso,
      called: nowIso,
    },
  ];

  for (const item of seedQueue) {
    const appt = runSql(
      `INSERT INTO appointments (patient_id, patient_label, doctor_id, department_id, appointment_date, slot_time, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [null, item.label, item.doctorId, item.deptId, today, item.slot, item.apptStatus]
    );
    runSql(
      `INSERT INTO queue_tokens (appointment_id, patient_id, doctor_id, token_number, seq_num, queue_date, status, qr_secret, estimated_wait_min, recommended_arrival_time, checked_in_at, called_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        appt.lastInsertRowid,
        null,
        item.doctorId,
        item.token,
        item.seq,
        today,
        item.tokenStatus,
        `QR-${item.token}-SEED`,
        item.wait,
        item.arrival,
        item.checkedIn,
        item.called,
      ]
    );
  }

  // Seed sample historical consultation records so consultation_history has real baseline entries
  const historyRows = [
    [doc1.lastInsertRowid, d1.lastInsertRowid, 11.2, 24.5, 2, 'Available', 10, 1],
    [doc1.lastInsertRowid, d1.lastInsertRowid, 12.8, 36.0, 3, 'Available', 11, 2],
    [doc2.lastInsertRowid, d2.lastInsertRowid, 8.4, 17.5, 2, 'Available', 10, 3],
    [doc3.lastInsertRowid, d3.lastInsertRowid, 10.6, 22.0, 1, 'On break', 12, 4],
    [doc4.lastInsertRowid, d4.lastInsertRowid, 7.2, 14.0, 2, 'Available', 14, 0],
  ];
  for (const h of historyRows) {
    runSql(
      `INSERT INTO consultation_history (doctor_id, department_id, actual_duration_min, actual_wait_min, patients_ahead, doctor_status, hour_of_day, day_of_week)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      h
    );
  }
}
