-- Up Migration

GRANT USAGE ON SCHEMA public TO attendance_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  departments,
  sections,
  employees,
  users,
  timekeeper_sections,
  shift_control,
  drafts,
  otp_challenges,
  sessions,
  trusted_devices
TO attendance_app;

GRANT SELECT, INSERT ON submissions TO attendance_app;
GRANT UPDATE (unlocked_at, unlock_reason) ON submissions TO attendance_app;

GRANT SELECT, INSERT ON roll_call_entries TO attendance_app;
GRANT SELECT, INSERT ON audit_log TO attendance_app;

GRANT SELECT ON effective_entries TO attendance_app;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO attendance_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO attendance_app;
