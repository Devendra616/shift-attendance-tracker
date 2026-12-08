-- Up Migration

CREATE TABLE departments (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE sections (
  id SERIAL PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES departments(id),
  name TEXT NOT NULL,
  UNIQUE (department_id, name)
);

CREATE TABLE employees (
  id SERIAL PRIMARY KEY,
  employee_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  cadre TEXT NOT NULL CHECK (cadre IN (
    'Executive', 'JO', 'Workmen',
    'Executive Trainee', 'JO Trainee', 'Workmen Trainee'
  )),
  section_id INTEGER NOT NULL REFERENCES sections(id),
  default_shift TEXT NULL CHECK (
    default_shift IS NULL OR default_shift IN ('1st', '2nd', '3rd', 'General')
  ),
  default_weekly_off_day SMALLINT NULL CHECK (
    default_weekly_off_day IS NULL OR (default_weekly_off_day BETWEEN 0 AND 6)
  ),
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('timekeeper', 'admin', 'management')),
  employee_id INTEGER NULL REFERENCES employees(id),
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE timekeeper_sections (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, section_id)
);

CREATE TABLE shift_control (
  entry_date DATE NOT NULL,
  shift TEXT NOT NULL CHECK (shift IN ('1st', '2nd', '3rd', 'General')),
  is_open BOOLEAN NOT NULL DEFAULT FALSE,
  closed_message TEXT NOT NULL DEFAULT 'This shift is closed. Contact Admin.',
  updated_by INTEGER NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (entry_date, shift)
);

CREATE TABLE drafts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  section_id INTEGER NOT NULL REFERENCES sections(id),
  entry_date DATE NOT NULL,
  shift TEXT NOT NULL CHECK (shift IN ('1st', '2nd', '3rd', 'General')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, section_id, entry_date, shift)
);

CREATE TABLE submissions (
  id SERIAL PRIMARY KEY,
  entry_date DATE NOT NULL,
  shift TEXT NOT NULL CHECK (shift IN ('1st', '2nd', '3rd', 'General')),
  section_id INTEGER NOT NULL REFERENCES sections(id),
  submitted_by INTEGER NOT NULL REFERENCES users(id),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_late BOOLEAN NOT NULL DEFAULT FALSE,
  via TEXT NOT NULL DEFAULT 'timekeeper',
  unlocked_at TIMESTAMPTZ NULL,
  unlock_reason TEXT NULL
);

-- One active lock per section+date+shift (unlocked submissions allow a new one)
CREATE UNIQUE INDEX submissions_active_unique
  ON submissions (entry_date, shift, section_id)
  WHERE unlocked_at IS NULL;

CREATE TABLE roll_call_entries (
  id SERIAL PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES submissions(id),
  entry_date DATE NOT NULL,
  shift TEXT NOT NULL CHECK (shift IN ('1st', '2nd', '3rd', 'General')),
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  status TEXT NOT NULL CHECK (status IN (
    'present', 'weekly_off', 'medical', 'tour', 'leave', 'unauthorized_absent'
  )),
  is_overtime BOOLEAN NOT NULL DEFAULT FALSE,
  is_late BOOLEAN NOT NULL DEFAULT FALSE,
  snapshot_department_id INTEGER NOT NULL REFERENCES departments(id),
  snapshot_section_id INTEGER NOT NULL REFERENCES sections(id),
  snapshot_cadre TEXT NOT NULL,
  reason TEXT NULL,
  entered_by INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX roll_call_entries_lookup
  ON roll_call_entries (entry_date, shift, employee_id, id DESC);

CREATE TABLE audit_log (
  id SERIAL PRIMARY KEY,
  actor_id INTEGER NULL REFERENCES users(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE otp_challenges (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE trusted_devices (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE VIEW effective_entries AS
SELECT DISTINCT ON (entry_date, shift, employee_id)
  id,
  submission_id,
  entry_date,
  shift,
  employee_id,
  status,
  is_overtime,
  is_late,
  snapshot_department_id,
  snapshot_section_id,
  snapshot_cadre,
  reason,
  entered_by,
  created_at
FROM roll_call_entries
ORDER BY entry_date, shift, employee_id, id DESC;
