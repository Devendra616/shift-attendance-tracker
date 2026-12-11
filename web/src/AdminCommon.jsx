import React, { useEffect, useState } from 'react';
import { api } from './api.js';

export const SHIFTS = ['1st', '2nd', '3rd', 'General'];
export const CADRES = [
  'Executive',
  'JO',
  'Workmen',
  'Executive Trainee',
  'JO Trainee',
  'Workmen Trainee',
];
export const STATUS_OPTIONS = [
  ['present', 'Present'],
  ['weekly_off', 'Weekly off'],
  ['leave', 'Leave'],
  ['medical', 'Medical'],
  ['tour', 'Tour'],
  ['unauthorized_absent', 'Unauthorized absent'],
];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function localDate(offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function useOrgSections() {
  const [sections, setSections] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api('/api/admin/sections')
      .then((result) => {
        if (active) setSections(result.sections);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { sections, error, loading };
}

export function AdminFrame({ title, subtitle, roleLabel, user, onLogout, children }) {
  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href={user?.role === 'admin' ? '/admin' : '/management'}>
          <span className="brand-mark small">SAT</span>
          <span>Shift Attendance <strong>Tracker</strong></span>
        </a>
        <div className="user-menu">
          <span className="user-email">{user?.email}</span>
          <span className="role-pill">{roleLabel}</span>
          <button className="quiet-button" type="button" onClick={onLogout}>Sign out</button>
        </div>
      </header>
      <main className="workspace admin-workspace">
        <div className="page-heading">
          <div>
            <p className="eyebrow">{roleLabel} workspace</p>
            <h1>{title}</h1>
            <p className="muted">{subtitle}</p>
          </div>
        </div>
        {children}
      </main>
    </div>
  );
}

export function TrackerTable({ rows, loading, error }) {
  if (loading) return <div className="empty-state" role="status">Refreshing tracker…</div>;
  if (error) return <div className="form-error" role="alert">{error}</div>;
  if (!rows.length) return <div className="empty-state">No sections are available.</div>;

  return (
    <div className="data-table-wrap">
      <table className="data-table tracker-table">
        <thead>
          <tr>
            <th>Department / section</th>
            <th>Status</th>
            <th>Submitted by</th>
            <th>Submitted at</th>
            <th>Present</th>
            <th>Exceptions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const counts = row.statusCounts || {};
            const exceptions = ['weekly_off', 'leave', 'medical', 'tour', 'unauthorized_absent']
              .reduce((sum, status) => sum + Number(counts[status] || 0), 0);
            return (
              <tr key={row.sectionId}>
                <td><strong>{row.departmentName}</strong><span>{row.sectionName}</span></td>
                <td><span className={`state-pill state-${row.state}`}>{row.state}</span></td>
                <td>{row.submittedBy || '—'}</td>
                <td>{row.submittedAt ? new Date(row.submittedAt).toLocaleString() : '—'}</td>
                <td>{counts.present || 0}</td>
                <td>{exceptions}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function toCsv(headers, rows) {
  return [headers, ...rows].map((row) => row.map((value) => {
    const text = safeCell(value);
    return `"${text.replace(/"/g, '""')}"`;
  }).join(',')).join('\r\n');
}

export function safeCell(value) {
  const text = value == null ? '' : String(value);
  return /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
}

export function downloadCsv(filename, headers, rows) {
  const blob = new Blob([`\uFEFF${toCsv(headers, rows)}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
