import React, { useEffect, useMemo, useState } from 'react';
import { api, apiBlob } from './api.js';
import { useAuth } from './auth.jsx';
import {
  AdminFrame,
  SHIFTS,
  downloadBlob,
  downloadCsv,
  localDate,
  useOrgSections,
} from './AdminCommon.jsx';
import { TrackerPanel } from './AdminPage.jsx';

const STATUS_TITLES = {
  present: 'Present',
  weeklyOff: 'Weekly off',
  leave: 'Leave',
  medical: 'Medical',
  tour: 'Tour',
  unauthorized: 'Unauthorized',
};

function downloadReport(filename, headers, rows) {
  downloadCsv(filename, headers, rows);
}

function ReportTable({ headers, rows, emptyMessage }) {
  if (!rows.length) return <div className="empty-state">{emptyMessage}</div>;
  return (
    <div className="data-table-wrap">
      <table className="data-table">
        <thead><tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => (
          <tr key={`${row.employeeCode || row.section || row.cadre || 'row'}-${index}`}>
            {Object.values(row).map((value, cell) => <td key={cell}>{value ?? '—'}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function ManagementPage() {
  const { user, logout } = useAuth();
  const { sections, error: sectionsError } = useOrgSections();
  const [date, setDate] = useState(localDate());
  const [shift, setShift] = useState('1st');
  const [departmentId, setDepartmentId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [strength, setStrength] = useState({ rows: [], totals: {} });
  const [absentees, setAbsentees] = useState([]);
  const [unaccounted, setUnaccounted] = useState([]);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [unaccountedLoading, setUnaccountedLoading] = useState(true);
  const [summaryError, setSummaryError] = useState('');
  const [unaccountedError, setUnaccountedError] = useState('');
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState('');
  const [logoutError, setLogoutError] = useState('');

  const departments = useMemo(() => {
    const values = new Map();
    for (const section of sections) values.set(String(section.departmentId), section.department);
    return [...values.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [sections]);
  const filteredSections = useMemo(
    () => sections.filter((section) => !departmentId || String(section.departmentId) === departmentId),
    [sections, departmentId]
  );

  useEffect(() => {
    if (sectionId && !filteredSections.some((section) => String(section.id) === sectionId)) {
      setSectionId('');
    }
  }, [filteredSections, sectionId]);

  useEffect(() => {
    let active = true;
    setSummaryLoading(true);
    setSummaryError('');
    const params = `date=${encodeURIComponent(date)}&shift=${encodeURIComponent(shift)}`;
    Promise.all([
      api(`/api/reports/strength?${params}`),
      api(`/api/reports/absentees?${params}`),
    ])
      .then(([strengthResult, absenteeResult]) => {
        if (!active) return;
        setStrength(strengthResult);
        setAbsentees(absenteeResult.rows);
      })
      .catch((requestError) => {
        if (active) setSummaryError(requestError.message);
      })
      .finally(() => {
        if (active) setSummaryLoading(false);
      });
    return () => { active = false; };
  }, [date, shift]);

  useEffect(() => {
    let active = true;
    setUnaccountedLoading(true);
    setUnaccountedError('');
    const params = new URLSearchParams({ date });
    if (departmentId) params.set('departmentId', departmentId);
    if (sectionId) params.set('sectionId', sectionId);
    api(`/api/reports/unaccounted?${params.toString()}`)
      .then((result) => {
        if (active) setUnaccounted(result.rows);
      })
      .catch((requestError) => {
        if (active) setUnaccountedError(requestError.message);
      })
      .finally(() => {
        if (active) setUnaccountedLoading(false);
      });
    return () => { active = false; };
  }, [date, departmentId, sectionId, sections]);

  async function signOut() {
    try {
      await logout();
    } catch (requestError) {
      setLogoutError(requestError.message);
    }
  }

  async function downloadExport(path, filename) {
    setExportError('');
    setExporting(filename);
    try {
      downloadBlob(filename, await apiBlob(path));
    } catch (requestError) {
      setExportError(requestError.message);
    } finally {
      setExporting('');
    }
  }

  const totals = strength.totals || {};
  const strengthRows = strength.rows.map((row) => ({
    department: row.department,
    section: row.section,
    cadre: row.cadre,
    present: row.present,
    weeklyOff: row.weeklyOff,
    leave: row.leave,
    medical: row.medical,
    tour: row.tour,
    unauthorized: row.unauthorized,
    total: row.total,
  }));
  const absenteeRows = absentees.map((row) => ({
    employeeCode: row.employeeCode,
    name: row.name,
    cadre: row.cadre,
    department: row.department,
    section: row.section,
    status: row.status,
    shift: row.shift,
    overtime: row.isOvertime ? 'Yes' : 'No',
    late: row.isLate ? 'Yes' : 'No',
  }));
  const unaccountedRows = unaccounted.map((row) => ({
    employeeCode: row.employeeCode,
    name: row.name,
    cadre: row.cadre,
    department: row.department,
    section: row.section,
    lastShift: row.lastShift || '—',
    lastDate: row.lastDate || '—',
  }));

  return (
    <AdminFrame
      title="Operations dashboard"
      subtitle="Read-only attendance overview and downloadable reports."
      roleLabel="Management"
      user={user}
      onLogout={signOut}
    >
      {logoutError && <div className="form-error page-message" role="alert">{logoutError}</div>}
      {sectionsError && <div className="form-error page-message" role="alert">{sectionsError}</div>}
      <div className="admin-filter-bar management-filters">
        <label><span>Date</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label><span>Shift</span>
          <select value={shift} onChange={(event) => setShift(event.target.value)}>
            {SHIFTS.map((option) => <option key={option}>{option}</option>)}
          </select>
        </label>
      </div>
      <TrackerPanel date={date} shift={shift} />
      {exportError && <div className="form-error page-message" role="alert">{exportError}</div>}

      <section className="admin-panel management-report-panel">
        <div className="panel-heading">
          <div><h2>Attendance strength</h2><p>Effective attendance counts grouped by department, section, and cadre.</p></div>
          <div className="report-download-actions">
            <button
              className="secondary-button"
              type="button"
              disabled={summaryLoading || !strengthRows.length || Boolean(exporting)}
              onClick={() => downloadReport(
                `attendance-strength-${date}-${shift}.csv`,
                ['Department', 'Section', 'Cadre', 'Present', 'Weekly off', 'Leave', 'Medical', 'Tour', 'Unauthorized', 'Total'],
                strengthRows.map((row) => [
                  row.department, row.section, row.cadre, row.present, row.weeklyOff,
                  row.leave, row.medical, row.tour, row.unauthorized, row.total,
                ])
              )}
            >
              Download strength CSV
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={summaryLoading || Boolean(exporting)}
              onClick={() => downloadExport(
                `/api/reports/strength.xlsx?date=${encodeURIComponent(date)}&shift=${encodeURIComponent(shift)}`,
                `attendance-strength-${date}-${shift}.xlsx`
              )}
            >
              Download strength workbook
            </button>
          </div>
        </div>
        {summaryError && <div className="form-error page-message" role="alert">{summaryError}</div>}
        <div className="summary-counters">
          {Object.entries(STATUS_TITLES).map(([key, label]) => (
            <div className="summary-counter" key={key}><span>{label}</span><strong>{totals[key] || 0}</strong></div>
          ))}
          <div className="summary-counter total-counter"><span>Total</span><strong>{totals.total || 0}</strong></div>
        </div>
        {summaryLoading ? <div className="empty-state" role="status">Loading attendance report…</div> : (
          <ReportTable
            headers={['Department', 'Section', 'Cadre', 'Present', 'Weekly off', 'Leave', 'Medical', 'Tour', 'Unauthorized', 'Total']}
            rows={strengthRows}
            emptyMessage="No roll-call entries for this date and shift."
          />
        )}
      </section>

      <section className="admin-panel management-report-panel">
        <div className="panel-heading">
          <div><h2>Absentee log</h2><p>Employees recorded as leave, tour, medical, or unauthorized absent.</p></div>
          <button
            className="secondary-button"
            type="button"
            disabled={summaryLoading || !absenteeRows.length}
            onClick={() => downloadReport(
              `absentees-${date}-${shift}.csv`,
              ['Employee code', 'Name', 'Cadre', 'Department', 'Section', 'Status', 'Shift', 'Overtime', 'Late'],
              absenteeRows.map((row) => [
                row.employeeCode, row.name, row.cadre, row.department, row.section,
                row.status, row.shift, row.overtime, row.late,
              ])
            )}
          >
            Download absentees CSV
          </button>
        </div>
        {summaryLoading ? <div className="empty-state" role="status">Loading absentee report…</div> : (
          <ReportTable
            headers={['Employee code', 'Name', 'Cadre', 'Department', 'Section', 'Status', 'Shift', 'Overtime', 'Late']}
            rows={absenteeRows}
            emptyMessage="No absentees for this date and shift."
          />
        )}
      </section>

      <section className="admin-panel management-report-panel">
        <div className="panel-heading">
          <div><h2>Unaccounted employees</h2><p>Active employees with no mark in any shift on the selected date.</p></div>
          <div className="report-download-actions">
            <button
              className="secondary-button"
              type="button"
              disabled={unaccountedLoading || !unaccountedRows.length || Boolean(exporting)}
              onClick={() => downloadReport(
                `unaccounted-${date}.csv`,
                ['Employee code', 'Name', 'Cadre', 'Department', 'Section', 'Last shift', 'Last date'],
                unaccountedRows.map((row) => [
                  row.employeeCode, row.name, row.cadre, row.department, row.section,
                  row.lastShift, row.lastDate,
                ])
              )}
            >
              Download unaccounted CSV
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={unaccountedLoading || Boolean(exporting)}
              onClick={() => downloadExport(
                `/api/reports/unaccounted.xlsx?${new URLSearchParams({
                  date,
                  ...(departmentId ? { departmentId } : {}),
                  ...(sectionId ? { sectionId } : {}),
                }).toString()}`,
                `unaccounted-${date}.xlsx`
              )}
            >
              Download unaccounted XLSX
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={unaccountedLoading || Boolean(exporting)}
              onClick={() => downloadExport(
                `/api/reports/unaccounted.pdf?${new URLSearchParams({
                  date,
                  ...(departmentId ? { departmentId } : {}),
                  ...(sectionId ? { sectionId } : {}),
                }).toString()}`,
                `unaccounted-${date}.pdf`
              )}
            >
              Download unaccounted PDF
            </button>
          </div>
        </div>
        <div className="admin-filter-bar">
          <label><span>Department</span>
            <select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
              <option value="">All departments</option>
              {departments.map(([id, department]) => <option value={id} key={id}>{department}</option>)}
            </select>
          </label>
          <label><span>Section</span>
            <select value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
              <option value="">All sections</option>
              {filteredSections.map((section) => <option value={section.id} key={section.id}>{section.name}</option>)}
            </select>
          </label>
        </div>
        {unaccountedError && <div className="form-error page-message" role="alert">{unaccountedError}</div>}
        {unaccountedLoading ? <div className="empty-state" role="status">Loading unaccounted report…</div> : (
          <ReportTable
            headers={['Employee code', 'Name', 'Cadre', 'Department', 'Section', 'Last shift', 'Last date']}
            rows={unaccountedRows}
            emptyMessage="All active employees are accounted for with these filters."
          />
        )}
      </section>
    </AdminFrame>
  );
}

export { ReportTable };
