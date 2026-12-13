import React, { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import {
  AdminFrame,
  CADRES,
  SHIFTS,
  STATUS_OPTIONS,
  TrackerTable,
  WEEKDAYS,
  localDate,
  useOrgSections,
} from './AdminCommon.jsx';

const TABS = [
  ['tracker', 'Tracker'],
  ['proxy', 'Proxy entry'],
  ['shifts', 'Shifts'],
  ['roster', 'Roster import'],
  ['employees', 'Employees'],
  ['users', 'Users'],
  ['audit', 'Audit'],
];

function DateShiftControls({ date, shift, onDateChange, onShiftChange }) {
  return (
    <div className="admin-filter-bar">
      <label>
        <span>Date</span>
        <input type="date" value={date} onChange={(event) => onDateChange(event.target.value)} />
      </label>
      <label>
        <span>Shift</span>
        <select value={shift} onChange={(event) => onShiftChange(event.target.value)}>
          {SHIFTS.map((option) => <option key={option}>{option}</option>)}
        </select>
      </label>
    </div>
  );
}

function TrackerPanel({ date, shift }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    async function load(showLoading) {
      if (inFlight) return;
      inFlight = true;
      if (showLoading && active) setLoading(true);
      try {
        const result = await api(`/api/admin/tracker?date=${encodeURIComponent(date)}&shift=${encodeURIComponent(shift)}`);
        if (active) {
          setRows(result.rows);
          setError('');
          setLastUpdated(new Date());
        }
      } catch (requestError) {
        if (active) setError(requestError.message);
      } finally {
        inFlight = false;
        if (active && showLoading) setLoading(false);
      }
    }
    load(true);
    const timer = setInterval(() => load(false), 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [date, shift]);

  return (
    <section className="admin-panel">
      <div className="panel-heading">
        <div>
          <h2>Submission tracker</h2>
          <p>Refreshes automatically every 15 seconds.</p>
        </div>
        {lastUpdated && <span className="refresh-stamp">Updated {lastUpdated.toLocaleTimeString()}</span>}
      </div>
      <TrackerTable rows={rows} loading={loading} error={error} />
    </section>
  );
}

function ShiftPanel({ date }) {
  const [shifts, setShifts] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    try {
      const result = await api(`/api/shifts/status?date=${encodeURIComponent(date)}`);
      setShifts(result.shifts);
      setError('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [date]);

  function editMessage(shift, closedMessage) {
    setShifts((current) => ({
      ...current,
      [shift]: { ...current[shift], closedMessage },
    }));
  }

  async function toggleShift(shift) {
    const current = shifts[shift];
    if (!current) return;
    setSaving(shift);
    setError('');
    setNotice('');
    try {
      const result = await api(`/api/admin/shifts/${encodeURIComponent(date)}/${encodeURIComponent(shift)}`, {
        method: 'PUT',
        body: { isOpen: !current.isOpen, closedMessage: current.closedMessage },
      });
      setShifts((value) => ({ ...value, [shift]: result }));
      setNotice(`${shift} shift ${result.isOpen ? 'opened' : 'closed'}.`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving('');
    }
  }

  return (
    <section className="admin-panel">
      <div className="panel-heading">
        <div>
          <h2>Shift control</h2>
          <p>Open or close attendance entry for each shift on {date}.</p>
        </div>
      </div>
      {error && <div className="form-error page-message" role="alert">{error}</div>}
      {notice && <div className="notice page-message" role="status">{notice}</div>}
      {loading ? <div className="empty-state" role="status">Loading shift control…</div> : (
        <div className="shift-grid">
          {SHIFTS.map((shift) => {
            const control = shifts[shift];
            if (!control) return null;
            return (
              <article className="shift-card" key={shift}>
                <div className="shift-card-heading">
                  <strong>{shift} shift</strong>
                  <span className={`state-pill ${control.isOpen ? 'state-submitted' : 'state-pending'}`}>
                    {control.isOpen ? 'Open' : 'Closed'}
                  </span>
                </div>
                <label className="field-label">
                  Closed message
                  <input
                    value={control.closedMessage}
                    onChange={(event) => editMessage(shift, event.target.value)}
                    disabled={saving === shift}
                  />
                </label>
                <button
                  className={control.isOpen ? 'secondary-button' : 'primary-button'}
                  type="button"
                  disabled={Boolean(saving)}
                  onClick={() => toggleShift(shift)}
                >
                  {saving === shift ? 'Saving…' : control.isOpen ? 'Close shift' : 'Open shift'}
                </button>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ProxyLine({ line, onChange, disabled }) {
  return (
    <div className="proxy-line">
      <div className="employee-identity">
        <strong>{line.name}</strong>
        <span>{line.employeeCode} · {line.cadre}</span>
      </div>
      <div className="proxy-line-controls">
        <select
          aria-label={`${line.name} status`}
          value={line.status}
          disabled={disabled}
          onChange={(event) => onChange({ status: event.target.value, weeklyOffConfirmed: false })}
        >
          {STATUS_OPTIONS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
        {line.status === 'weekly_off' && (
          <label className="confirm-control">
            <input
              type="checkbox"
              checked={Boolean(line.weeklyOffConfirmed)}
              disabled={disabled}
              onChange={(event) => onChange({ weeklyOffConfirmed: event.target.checked })}
            />
            Confirm weekly off
          </label>
        )}
        {line.alreadyMarked && (
          <label className="confirm-control">
            <input
              type="checkbox"
              checked={Boolean(line.isOvertime)}
              disabled={disabled}
              onChange={(event) => onChange({ isOvertime: event.target.checked })}
            />
            Confirm overtime ({line.alreadyMarked.shift})
          </label>
        )}
      </div>
    </div>
  );
}

function ProxyPanel({ sections, date, shift }) {
  const [sectionId, setSectionId] = useState('');
  const [expected, setExpected] = useState([]);
  const [others, setOthers] = useState([]);
  const [lines, setLines] = useState([]);
  const [control, setControl] = useState(null);
  const [locked, setLocked] = useState(false);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!sections.length) return;
    if (!sections.some((section) => String(section.id) === sectionId)) {
      setSectionId(String(sections[0].id));
    }
  }, [sections, sectionId]);

  useEffect(() => {
    if (!sectionId) return undefined;
    let active = true;
    setLoading(true);
    setExpected([]);
    setOthers([]);
    setLines([]);
    setControl(null);
    setLocked(false);
    setError('');
    api(`/api/rollcall?sectionId=${encodeURIComponent(sectionId)}&date=${encodeURIComponent(date)}&shift=${encodeURIComponent(shift)}`)
      .then((result) => {
        if (!active) return;
        setExpected(result.expected.map((employee) => ({
          ...employee,
          status: employee.suggestedStatus || 'present',
          weeklyOffConfirmed: false,
          isOvertime: false,
          isPulled: false,
        })));
        setOthers(result.others);
        setControl(result.control);
        setLocked(result.submission.locked);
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
  }, [sectionId, date, shift]);

  const lineById = useMemo(
    () => new Map(lines.map((line) => [Number(line.employeeId), line])),
    [lines]
  );
  const fullLines = useMemo(() => [...expected, ...lines], [expected, lines]);
  const closed = control && !control.isOpen;

  function updateExpected(employeeId, patch) {
    setExpected((current) => current.map((line) =>
      Number(line.employeeId) === Number(employeeId) ? { ...line, ...patch } : line
    ));
  }

  function toggleOther(employee, selected) {
    if (selected) {
      if (lineById.has(employee.employeeId)) return;
      setLines((current) => [...current, {
        ...employee,
        status: employee.suggestedStatus || 'present',
        weeklyOffConfirmed: false,
        isOvertime: false,
        isPulled: true,
      }]);
    } else {
      setLines((current) => current.filter((line) => line.employeeId !== employee.employeeId));
    }
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (locked) return;
    if (closed && !reason.trim()) {
      setError('A reason is required for proxy entry on a closed shift.');
      return;
    }
    const everyLine = [...expected, ...lines];
    const weeklyOffMissing = everyLine.find((line) =>
      line.status === 'weekly_off' && !line.weeklyOffConfirmed
    );
    if (weeklyOffMissing) {
      setError(`Confirm weekly off for ${weeklyOffMissing.name}.`);
      return;
    }
    const overtimeMissing = everyLine.find((line) =>
      line.alreadyMarked && !line.isOvertime
    );
    if (overtimeMissing) {
      setError(`Confirm overtime for ${overtimeMissing.name}.`);
      return;
    }
    setSubmitting(true);
    try {
      const result = await api('/api/admin/proxy', {
        method: 'POST',
        body: {
          sectionId: Number(sectionId),
          date,
          shift,
          reason: reason.trim() || undefined,
          lines: everyLine.map(({ employeeId, status, isOvertime, weeklyOffConfirmed }) => ({
            employeeId,
            status,
            isOvertime: Boolean(isOvertime),
            weeklyOffConfirmed: Boolean(weeklyOffConfirmed),
          })),
        },
      });
      setLocked(true);
      setNotice(`Proxy roll call submitted${result.isLate ? ' as a late entry' : ''}.`);
    } catch (requestError) {
      const missing = requestError.data?.missingEmployeeIds;
      setError(Array.isArray(missing) && missing.length
        ? `Complete all expected employees before submitting (${missing.length} missing).`
        : requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="admin-panel">
      <div className="panel-heading">
        <div>
          <h2>Proxy roll-call entry</h2>
          <p>Enter attendance on behalf of a section. Closed shifts require a reason.</p>
        </div>
      </div>
      <div className="admin-filter-bar">
        <label>
          <span>Section</span>
          <select value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
            {sections.map((section) => (
              <option value={section.id} key={section.id}>{section.department} · {section.name}</option>
            ))}
          </select>
        </label>
        <span className={`state-pill ${closed ? 'state-pending' : 'state-submitted'}`}>
          {closed ? 'Shift closed — reason required' : 'Shift open'}
        </span>
      </div>
      {locked && <div className="shift-alert success" role="status">This section already submitted and is locked.</div>}
      {error && <div className="form-error page-message" role="alert">{error}</div>}
      {notice && <div className="notice page-message" role="status">{notice}</div>}
      {loading ? <div className="empty-state" role="status">Loading section roster…</div> : (
        <form onSubmit={submit}>
          <div className="proxy-roster">
            <h3>Expected employees <span>{expected.length}</span></h3>
            {expected.length === 0 && <p className="muted">No expected employees in this section.</p>}
            {expected.map((line) => (
              <ProxyLine
                key={line.employeeId}
                line={line}
                disabled={Boolean(locked || submitting)}
                onChange={(patch) => updateExpected(line.employeeId, patch)}
              />
            ))}
          </div>
          <div className="proxy-roster other-roster">
            <h3>Additional employees <span>{lines.length} selected</span></h3>
            {others.map((employee) => (
              <label className="candidate-option" key={employee.employeeId}>
                <input
                  type="checkbox"
                  checked={lineById.has(employee.employeeId)}
                  disabled={locked || submitting}
                  onChange={(event) => toggleOther(employee, event.target.checked)}
                />
                <span><strong>{employee.name}</strong><small>{employee.employeeCode} · {employee.cadre}</small></span>
                {employee.alreadyMarked && <em>Marked {employee.alreadyMarked.shift}</em>}
              </label>
            ))}
          </div>
          {closed && (
            <label className="field-label proxy-reason">
              Proxy entry reason
              <textarea value={reason} onChange={(event) => setReason(event.target.value)} disabled={submitting || locked} />
            </label>
          )}
          <button className="primary-button" type="submit" disabled={loading || submitting || locked || !fullLines.length}>
            {submitting ? 'Submitting…' : 'Submit proxy entry'}
          </button>
        </form>
      )}
    </section>
  );
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || '');
      const encoded = value.slice(value.indexOf(',') + 1);
      if (!encoded) reject(new Error('Could not read the selected file'));
      else resolve(encoded);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file'));
    reader.readAsDataURL(file);
  });
}

function RosterImportPanel() {
  const [file, setFile] = useState(null);
  const [contentBase64, setContentBase64] = useState('');
  const [preview, setPreview] = useState(null);
  const [errors, setErrors] = useState([]);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function selectFile(selected) {
    setError('');
    setPreview(null);
    setErrors([]);
    setResult(null);
    setFile(null);
    setContentBase64('');
    if (!selected) return;
    if (!/\.(csv|xlsx)$/i.test(selected.name)) {
      setError('Choose a CSV or XLSX roster file.');
      return;
    }
    if (selected.size > 700 * 1024) {
      setError('File must be smaller than 700 KB for preview upload.');
      return;
    }
    try {
      setContentBase64(await readFileAsBase64(selected));
      setFile(selected);
    } catch (readError) {
      setError(readError.message);
    }
  }

  async function previewFile() {
    if (!file || !contentBase64) return;
    setBusy(true);
    setError('');
    setErrors([]);
    setResult(null);
    try {
      const data = await api('/api/admin/roster/preview', {
        method: 'POST',
        body: { filename: file.name, contentBase64 },
      });
      setPreview(data);
    } catch (requestError) {
      setErrors(requestError.data?.errors || []);
      if (!requestError.data?.errors) setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function commitFile() {
    if (!preview || !file || !contentBase64 || errors.length) return;
    if (!window.confirm(`Import ${preview.rowCount} roster rows? This updates employee records.`)) return;
    setBusy(true);
    setError('');
    try {
      const data = await api('/api/admin/roster/commit', {
        method: 'POST',
        body: { filename: file.name, contentBase64 },
      });
      setResult(data);
      setPreview(null);
      setFile(null);
      setContentBase64('');
    } catch (requestError) {
      setErrors(requestError.data?.errors || []);
      if (!requestError.data?.errors) setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-panel">
      <div className="panel-heading">
        <div>
          <h2>Roster import</h2>
          <p>Preview row errors and employee changes before committing the roster.</p>
        </div>
      </div>
      <p className="muted roster-template-help">
        Download the CSV template, fill in one employee per row, and then upload it below.
        Required columns: employee_code, name, cadre, department, section.
      </p>
      <a className="secondary-button roster-template-link" href="/roster-template.csv" download>
        Download CSV template
      </a>
      <div className="roster-upload">
        <label className="field-label">
          CSV or XLSX file
          <input
            type="file"
            accept=".csv,.xlsx"
            onChange={(event) => {
              const selected = event.target.files?.[0];
              event.target.value = '';
              selectFile(selected);
            }}
          />
        </label>
        {file && <span className="muted">{file.name} · {(file.size / 1024).toFixed(1)} KB</span>}
        <button className="secondary-button" type="button" onClick={previewFile} disabled={!file || busy}>
          {busy ? 'Working…' : 'Preview roster'}
        </button>
      </div>
      {error && <div className="form-error page-message" role="alert">{error}</div>}
      {errors.length > 0 && (
        <div className="form-error roster-errors" role="alert">
          <strong>Roster validation errors ({errors.length})</strong>
          <ul>{errors.slice(0, 100).map((item, index) => (
            <li key={`${item.rowNumber}-${item.field}-${index}`}>
              Row {item.rowNumber} · {item.field}: {item.message}
            </li>
          ))}</ul>
          {errors.length > 100 && <span>Showing the first 100 errors.</span>}
        </div>
      )}
      {preview && (
        <div className="preview-results">
          <div className="preview-summary">
            <span><strong>{preview.rowCount}</strong> rows</span>
            <span><strong>{preview.toCreate.length}</strong> new employees</span>
            <span><strong>{preview.changes.length}</strong> field changes</span>
            <span><strong>{preview.unchanged}</strong> unchanged</span>
          </div>
          {preview.toCreate.length > 0 && (
            <div className="preview-list">
              <h3>New employees</h3>
              {preview.toCreate.slice(0, 50).map((row) => (
                <p key={row.employeeCode}>{row.employeeCode} · {row.name} · {row.department} / {row.section}</p>
              ))}
              {preview.toCreate.length > 50 && <p>And {preview.toCreate.length - 50} more.</p>}
            </div>
          )}
          {preview.changes.length > 0 && (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead><tr><th>Employee</th><th>Field</th><th>Current</th><th>Incoming</th></tr></thead>
                <tbody>{preview.changes.slice(0, 100).map((change, index) => (
                  <tr key={`${change.employeeCode}-${change.field}-${index}`}>
                    <td>{change.employeeCode}</td><td>{change.field}</td>
                    <td>{change.from ?? '—'}</td><td>{change.to ?? '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
              {preview.changes.length > 100 && <p className="muted">Showing the first 100 changes.</p>}
            </div>
          )}
          <button className="primary-button" type="button" onClick={commitFile} disabled={busy}>
            Commit roster import
          </button>
        </div>
      )}
      {result && (
        <div className="notice page-message" role="status">
          Roster imported: {result.created} created, {result.updated} updated.
        </div>
      )}
    </section>
  );
}

const emptyEmployee = {
  employeeCode: '',
  name: '',
  cadre: 'JO',
  sectionId: '',
  defaultShift: '',
  defaultWeeklyOffDay: '',
};

function EmployeesPanel({ sections }) {
  const [employees, setEmployees] = useState([]);
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState(emptyEmployee);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sort, setSort] = useState({ key: 'employee', direction: 'asc' });
  const pageSize = 100;

  async function loadEmployees() {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
      if (sectionFilter) params.set('sectionId', sectionFilter);
      if (appliedQuery) params.set('q', appliedQuery);
      const data = await api(`/api/admin/employees?${params.toString()}`);
      setEmployees(data.employees);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadEmployees(); }, [offset, sectionFilter, appliedQuery]);

  function sortEmployees(rows) {
    const getValue = (employee) => {
      if (sort.key === 'employee') return employee.employee_code;
      if (sort.key === 'cadre') return employee.cadre;
      if (sort.key === 'department') {
        return `${employee.department_name || ''} ${employee.section_name || ''}`;
      }
      if (sort.key === 'default') {
        return `${employee.default_shift || ''} ${employee.default_weekly_off_day ?? ''}`;
      }
      return employee.active ? 1 : 0;
    };
    return [...rows].sort((left, right) => {
      const comparison = String(getValue(left)).localeCompare(String(getValue(right)));
      return sort.direction === 'asc' ? comparison : -comparison;
    });
  }

  function toggleSort(key) {
    setSort((current) => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
    }));
  }

  function sortHeader(key, label) {
    const active = sort.key === key;
    return (
      <th aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button
          className="table-sort-button"
          type="button"
          aria-label={`Sort by ${label}`}
          onClick={() => toggleSort(key)}
        >
          {label}
        </button>
      </th>
    );
  }

  function edit(employee) {
    setCreating(false);
    setEditing({
      ...employee,
      sectionId: String(employee.section_id),
      defaultShift: employee.default_shift || '',
      defaultWeeklyOffDay: employee.default_weekly_off_day == null
        ? ''
        : String(employee.default_weekly_off_day),
    });
  }

  async function createEmployee(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api('/api/admin/employees', {
        method: 'POST',
        body: {
          ...createForm,
          sectionId: Number(createForm.sectionId),
          defaultShift: createForm.defaultShift || null,
          defaultWeeklyOffDay: createForm.defaultWeeklyOffDay === ''
            ? null
            : Number(createForm.defaultWeeklyOffDay),
        },
      });
      setCreating(false);
      setCreateForm(emptyEmployee);
      setNotice('Employee created.');
      await loadEmployees();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveEmployee(event) {
    event.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const data = await api(`/api/admin/employees/${editing.id}`, {
        method: 'PATCH',
        body: {
          name: editing.name,
          cadre: editing.cadre,
          sectionId: Number(editing.sectionId),
          active: editing.active,
          defaultShift: editing.defaultShift || null,
          defaultWeeklyOffDay: editing.defaultWeeklyOffDay === ''
            ? null
            : Number(editing.defaultWeeklyOffDay),
        },
      });
      setEditing(null);
      setNotice(`${data.name} updated.`);
      await loadEmployees();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  function employeeFields(form, setForm, includeCode) {
    return (
      <>
        {includeCode && (
          <label className="field-label">Employee code
            <input value={form.employeeCode} onChange={(event) => setForm({ ...form, employeeCode: event.target.value })} required />
          </label>
        )}
        <label className="field-label">Name
          <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
        </label>
        <label className="field-label">Cadre
          <select value={form.cadre} onChange={(event) => setForm({ ...form, cadre: event.target.value })}>
            {CADRES.map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="field-label">Section
          <select value={form.sectionId} onChange={(event) => setForm({ ...form, sectionId: event.target.value })} required>
            <option value="">Select section</option>
            {sections.map((section) => (
              <option key={section.id} value={section.id}>{section.department} · {section.name}</option>
            ))}
          </select>
        </label>
        <label className="field-label">Default shift
          <select value={form.defaultShift} onChange={(event) => setForm({ ...form, defaultShift: event.target.value })}>
            <option value="">Unassigned</option>
            {SHIFTS.map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="field-label">Weekly off
          <select value={form.defaultWeeklyOffDay} onChange={(event) => setForm({ ...form, defaultWeeklyOffDay: event.target.value })}>
            <option value="">Not set</option>
            {WEEKDAYS.map((day, value) => <option value={value} key={day}>{day}</option>)}
          </select>
        </label>
      </>
    );
  }

  return (
    <section className="admin-panel">
      <div className="panel-heading">
        <div><h2>Employee roster</h2><p>Search, create, and update employee records.</p></div>
        <button className="primary-button" type="button" onClick={() => { setEditing(null); setCreating((value) => !value); }}>
          {creating ? 'Cancel create' : 'Add employee'}
        </button>
      </div>
      {error && <div className="form-error page-message" role="alert">{error}</div>}
      {notice && <div className="notice page-message" role="status">{notice}</div>}
      {creating && (
        <form className="form-card admin-form-grid" onSubmit={createEmployee}>
          <h3>New employee</h3>
          {employeeFields(createForm, setCreateForm, true)}
          <button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Create employee'}</button>
        </form>
      )}
      {editing && (
        <form className="form-card admin-form-grid" onSubmit={saveEmployee}>
          <h3>Edit {editing.employee_code}</h3>
          {employeeFields(editing, setEditing, false)}
          <label className="active-toggle"><input type="checkbox" checked={editing.active} onChange={(event) => setEditing({ ...editing, active: event.target.checked })} /> Active employee</label>
          <div className="form-actions">
            <button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
            <button className="secondary-button" type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}
      <form className="admin-filter-bar employee-filters" onSubmit={(event) => {
        event.preventDefault();
        setOffset(0);
        setAppliedQuery(query.trim());
      }}>
        <label><span>Search</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or employee code" /></label>
        <label><span>Section</span>
          <select value={sectionFilter} onChange={(event) => { setOffset(0); setSectionFilter(event.target.value); }}>
            <option value="">All sections</option>
            {sections.map((section) => <option value={section.id} key={section.id}>{section.department} · {section.name}</option>)}
          </select>
        </label>
        <button className="secondary-button" type="submit">Search</button>
      </form>
      {loading ? <div className="empty-state" role="status">Loading employees…</div> : (
        <>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {sortHeader('employee', 'Employee')}
                  {sortHeader('cadre', 'Cadre')}
                  {sortHeader('department', 'Department / section')}
                  {sortHeader('default', 'Default')}
                  {sortHeader('status', 'Status')}
                  <th />
                </tr>
              </thead>
              <tbody>{sortEmployees(employees).map((employee) => (
                <tr key={employee.id}>
                  <td><strong>{employee.name}</strong><span>{employee.employee_code}</span></td>
                  <td>{employee.cadre}</td>
                  <td>{employee.department_name}<span>{employee.section_name}</span></td>
                  <td>{employee.default_shift || '—'} / {employee.default_weekly_off_day == null ? '—' : WEEKDAYS[employee.default_weekly_off_day]}</td>
                  <td><span className={`state-pill ${employee.active ? 'state-submitted' : 'state-pending'}`}>{employee.active ? 'Active' : 'Inactive'}</span></td>
                  <td><button className="table-action" type="button" onClick={() => edit(employee)}>Edit</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="pagination">
            <span>{employees.length} employees shown</span>
            <div>
              <button className="secondary-button" type="button" onClick={() => setOffset(Math.max(0, offset - pageSize))} disabled={offset === 0}>Previous</button>
              <button className="secondary-button" type="button" onClick={() => setOffset(offset + pageSize)} disabled={employees.length < pageSize}>Next</button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function UsersPanel({ sections }) {
  const [users, setUsers] = useState([]);
  const [employeeId, setEmployeeId] = useState('');
  const [employeeQuery, setEmployeeQuery] = useState('');
  const [employeeSuggestions, setEmployeeSuggestions] = useState([]);
  const [searchingEmployees, setSearchingEmployees] = useState(false);
  const [employeeSearchError, setEmployeeSearchError] = useState('');
  const [email, setEmail] = useState('');
  const [sectionIds, setSectionIds] = useState([]);
  const [accountEmail, setAccountEmail] = useState('');
  const [accountPassword, setAccountPassword] = useState('');
  const [accountRole, setAccountRole] = useState('management');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const userData = await api('/api/admin/users');
      setUsers(userData.users);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  useEffect(() => {
    const query = employeeQuery.trim();
    setEmployeeSearchError('');
    if (query.length < 4) {
      setEmployeeSuggestions([]);
      setSearchingEmployees(false);
      return undefined;
    }

    let active = true;
    setSearchingEmployees(true);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, limit: '20' });
        const data = await api(`/api/admin/employees?${params.toString()}`);
        if (active) setEmployeeSuggestions(data.employees);
      } catch (requestError) {
        if (active) setEmployeeSearchError(requestError.message);
      } finally {
        if (active) setSearchingEmployees(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [employeeQuery]);

  const eligibleEmployeeSuggestions = employeeSuggestions.filter((employee) =>
    employee.active && !users.some((user) =>
      user.active && user.employeeCode === employee.employee_code
    )
  );

  function updateEmployeeQuery(event) {
    setEmployeeQuery(event.target.value);
    setEmployeeId('');
    setEmployeeSuggestions([]);
    setEmployeeSearchError('');
  }

  function selectEmployee(employee) {
    setEmployeeId(String(employee.id));
    setEmployeeQuery(`${employee.employee_code} · ${employee.name}`);
    setEmployeeSuggestions([]);
  }

  function toggleSection(id) {
    setSectionIds((current) => current.includes(String(id))
      ? current.filter((value) => value !== String(id))
      : [...current, String(id)]);
  }

  async function assign(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!employeeId) {
      setError('Select a matching employee from the suggestions.');
      return;
    }

    setSaving(true);
    try {
      await api('/api/admin/timekeepers', {
        method: 'POST',
        body: {
          employeeId: Number(employeeId),
          email: email.trim(),
          sectionIds: sectionIds.map(Number),
        },
      });
      setEmployeeId('');
      setEmployeeQuery('');
      setEmployeeSuggestions([]);
      setEmail('');
      setSectionIds([]);
      setNotice('Timekeeper assigned. A temporary password was emailed and must be changed at first sign-in.');
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function createAccount(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setSaving(true);
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: {
          email: accountEmail.trim(),
          password: accountPassword,
          role: accountRole,
        },
      });
      setAccountEmail('');
      setAccountPassword('');
      setAccountRole('management');
      setNotice(`${accountRole === 'admin' ? 'Admin' : 'Management'} user created.`);
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function updatePrivilegedUser(user, patch) {
    setError('');
    setNotice('');
    setUpdatingUserId(user.id);
    try {
      await api(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        body: patch,
      });
      setNotice(`${user.email} updated.`);
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setUpdatingUserId(null);
    }
  }

  async function resetPassword(user) {
    if (!window.confirm(`Send a temporary password to ${user.email}?`)) return;
    setError('');
    setNotice('');
    try {
      await api(`/api/admin/users/${user.id}/reset-password`, { method: 'POST', body: {} });
      setNotice(`A temporary password was emailed to ${user.email}.`);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function unassign(user) {
    if (!window.confirm(`Unassign and deactivate ${user.email}?`)) return;
    setError('');
    setNotice('');
    try {
      await api(`/api/admin/timekeepers/${user.id}`, { method: 'DELETE' });
      setNotice(`${user.email} unassigned and deactivated.`);
      await load();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return (
    <section className="admin-panel">
      <div className="panel-heading">
        <div><h2>User management</h2><p>Assign timekeepers, send password resets, and revoke assignments.</p></div>
      </div>
      {error && <div className="form-error page-message" role="alert">{error}</div>}
      {notice && <div className="notice page-message" role="status">{notice}</div>}
      <form className="form-card admin-form-grid" onSubmit={createAccount}>
        <h3>Create admin or management user</h3>
        <label className="field-label">User email
          <input type="email" value={accountEmail} onChange={(event) => setAccountEmail(event.target.value)} required />
        </label>
        <label className="field-label">Temporary password
          <input type="password" value={accountPassword} onChange={(event) => setAccountPassword(event.target.value)} required />
        </label>
        <label className="field-label">Role
          <select value={accountRole} onChange={(event) => setAccountRole(event.target.value)}>
            <option value="management">Management</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        <button className="primary-button" type="submit" disabled={saving}>
          {saving ? 'Creating…' : 'Create user'}
        </button>
      </form>
      <form className="form-card admin-form-grid" onSubmit={assign}>
        <h3>Assign a timekeeper</h3>
        <label className="field-label">Roster employee
          <div className="employee-search">
            <input
              value={employeeQuery}
              onChange={updateEmployeeQuery}
              placeholder="Type employee code or name"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={eligibleEmployeeSuggestions.length > 0}
              aria-controls="employee-suggestions"
              required
            />
            {searchingEmployees && <span className="employee-search-status">Searching…</span>}
            {employeeSearchError && <span className="employee-search-error" role="alert">{employeeSearchError}</span>}
            {eligibleEmployeeSuggestions.length > 0 && (
              <div className="employee-suggestions" id="employee-suggestions" role="listbox">
                {eligibleEmployeeSuggestions.map((employee) => (
                  <button
                    key={employee.id}
                    type="button"
                    role="option"
                    aria-selected="false"
                    onClick={() => selectEmployee(employee)}
                  >
                    {employee.employee_code} · {employee.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </label>
        <label className="field-label">Account email
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </label>
        <fieldset className="section-checks">
          <legend>Assigned sections</legend>
          {sections.map((section) => (
            <label key={section.id}>
              <input type="checkbox" checked={sectionIds.includes(String(section.id))} onChange={() => toggleSection(section.id)} />
              {section.department} · {section.name}
            </label>
          ))}
        </fieldset>
        <button className="primary-button" type="submit" disabled={saving || !sectionIds.length}>
          {saving ? 'Assigning…' : 'Assign and email password'}
        </button>
      </form>
      {loading ? <div className="empty-state" role="status">Loading users…</div> : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead><tr><th>User</th><th>Role</th><th>Employee</th><th>Sections</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{users.map((user) => (
              <tr key={user.id}>
                <td>{user.email}</td>
                <td>
                  {user.role === 'timekeeper' ? user.role : (
                    <select
                      aria-label={`Role for ${user.email}`}
                      value={user.role}
                      disabled={updatingUserId === user.id}
                      onChange={(event) => updatePrivilegedUser(user, { role: event.target.value })}
                    >
                      <option value="management">Management</option>
                      <option value="admin">Admin</option>
                    </select>
                  )}
                </td>
                <td>{user.employeeName ? `${user.employeeName} (${user.employeeCode})` : '—'}</td>
                <td>{user.sections.map((section) => section.name).join(', ') || '—'}</td>
                <td>
                  {user.role === 'timekeeper' ? (
                    <span className={`state-pill ${user.active ? 'state-submitted' : 'state-pending'}`}>{user.active ? 'Active' : 'Inactive'}</span>
                  ) : (
                    <label className="active-toggle">
                      <input
                        type="checkbox"
                        aria-label={`Active for ${user.email}`}
                        checked={user.active}
                        disabled={updatingUserId === user.id}
                        onChange={(event) => updatePrivilegedUser(user, { active: event.target.checked })}
                      />
                      {user.active ? 'Active' : 'Inactive'}
                    </label>
                  )}
                </td>
                <td className="row-actions">
                  <button className="table-action" type="button" onClick={() => resetPassword(user)}>Reset password</button>
                  {user.role === 'timekeeper' && user.active && (
                    <button className="table-action danger-action" type="button" onClick={() => unassign(user)}>Unassign</button>
                  )}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function AuditPanel() {
  const [from, setFrom] = useState(localDate(-7));
  const [to, setTo] = useState(localDate());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function load(event) {
    event?.preventDefault();
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ from, to, limit: '200' });
      const result = await api(`/api/admin/audit?${params.toString()}`);
      setRows(result.rows);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <section className="admin-panel">
      <div className="panel-heading">
        <div><h2>Audit log</h2><p>Review administrative and attendance actions.</p></div>
      </div>
      <form className="admin-filter-bar" onSubmit={load}>
        <label><span>From</span><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} required /></label>
        <label><span>To</span><input type="date" value={to} onChange={(event) => setTo(event.target.value)} required /></label>
        <button className="secondary-button" type="submit" disabled={loading}>{loading ? 'Loading…' : 'Apply dates'}</button>
      </form>
      {error && <div className="form-error page-message" role="alert">{error}</div>}
      {loading ? <div className="empty-state" role="status">Loading audit events…</div> : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.id}>
                <td>{new Date(row.createdAt).toLocaleString()}</td>
                <td>{row.actorEmail || 'System'}</td>
                <td>{row.action}</td>
                <td>{row.targetType} {row.targetId || ''}</td>
                <td><code className="audit-details">{JSON.stringify(row.details)}</code></td>
              </tr>
            ))}</tbody>
          </table>
          {!rows.length && <div className="empty-state">No events for this date range.</div>}
        </div>
      )}
    </section>
  );
}

export function AdminPage() {
  const { user, logout } = useAuth();
  const { sections, error: sectionsError, loading: sectionsLoading } = useOrgSections();
  const [tab, setTab] = useState('tracker');
  const [date, setDate] = useState(localDate());
  const [shift, setShift] = useState('1st');
  const [logoutError, setLogoutError] = useState('');

  async function signOut() {
    try {
      await logout();
    } catch (requestError) {
      setLogoutError(requestError.message);
    }
  }

  return (
    <AdminFrame
      title="Administration"
      subtitle="Manage attendance operations, roster data, and user access."
      roleLabel="Admin"
      user={user}
      onLogout={signOut}
    >
      {logoutError && <div className="form-error page-message" role="alert">{logoutError}</div>}
      <nav className="admin-tabs" aria-label="Administration sections">
        {TABS.map(([value, label]) => (
          <button
            type="button"
            className={tab === value ? 'active' : ''}
            aria-current={tab === value ? 'page' : undefined}
            key={value}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </nav>
      {sectionsError && <div className="form-error page-message" role="alert">{sectionsError}</div>}
      {tab === 'tracker' && (
        <>
          <DateShiftControls date={date} shift={shift} onDateChange={setDate} onShiftChange={setShift} />
          <TrackerPanel date={date} shift={shift} />
        </>
      )}
      {tab === 'proxy' && (
        <>
          <DateShiftControls date={date} shift={shift} onDateChange={setDate} onShiftChange={setShift} />
          {sectionsLoading ? <div className="empty-state" role="status">Loading sections…</div> : (
            <ProxyPanel sections={sections} date={date} shift={shift} />
          )}
        </>
      )}
      {tab === 'shifts' && (
        <>
          <DateShiftControls date={date} shift={shift} onDateChange={setDate} onShiftChange={setShift} />
          <ShiftPanel date={date} />
        </>
      )}
      {tab === 'roster' && <RosterImportPanel />}
      {tab === 'employees' && <EmployeesPanel sections={sections} />}
      {tab === 'users' && <UsersPanel sections={sections} />}
      {tab === 'audit' && <AuditPanel />}
    </AdminFrame>
  );
}

export { TrackerPanel };
