import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './auth.jsx';
import { api } from './api.js';

const SHIFTS = ['1st', '2nd', '3rd', 'General'];
const STATUS_OPTIONS = [
  ['present', 'Present'],
  ['weekly_off', 'Weekly off'],
  ['leave', 'Leave'],
  ['medical', 'Medical'],
  ['tour', 'Tour'],
  ['unauthorized_absent', 'Unauthorized absent'],
];

function localDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function statusCounts(lines) {
  const counts = Object.fromEntries(STATUS_OPTIONS.map(([value]) => [value, 0]));
  for (const line of lines) {
    if (Object.hasOwn(counts, line.status)) counts[line.status] += 1;
  }
  return counts;
}

function toDefaultLine(employee) {
  return {
    employeeId: employee.employeeId,
    status: employee.suggestedStatus || 'present',
    weeklyOffConfirmed: false,
    isOvertime: false,
  };
}

function mergeDraft(rollCall, draft) {
  const savedLines = Array.isArray(draft?.lines) ? draft.lines : [];
  const savedById = new Map(savedLines.map((line) => [Number(line.employeeId), line]));
  const expected = rollCall.expected.map((employee) => ({
    ...employee,
    isPulled: false,
    ...toDefaultLine(employee),
    ...(savedById.get(employee.employeeId) || {}),
  }));
  const expectedIds = new Set(rollCall.expected.map((employee) => employee.employeeId));
  const pulled = rollCall.others
    .filter((employee) => savedById.has(employee.employeeId) && !expectedIds.has(employee.employeeId))
    .map((employee) => ({
      ...employee,
      isPulled: true,
      ...toDefaultLine(employee),
      ...(savedById.get(employee.employeeId) || {}),
    }));
  return [...expected, ...pulled];
}

export function TimekeeperPage() {
  const { user, logout } = useAuth();
  const [sections, setSections] = useState([]);
  const [sectionId, setSectionId] = useState('');
  const [date, setDate] = useState(localDate);
  const [shift, setShift] = useState('1st');
  const [employees, setEmployees] = useState([]);
  const [control, setControl] = useState(null);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draftState, setDraftState] = useState('saved');
  const [search, setSearch] = useState('');
  const [cadre, setCadre] = useState('all');
  const [exceptionsOnly, setExceptionsOnly] = useState(false);
  const [fromShift, setFromShift] = useState('2nd');
  const [candidates, setCandidates] = useState([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [lines, setLines] = useState([]);
  const [ready, setReady] = useState(false);
  const [loadedKey, setLoadedKey] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const debounceRef = useRef(null);
  const loadIdRef = useRef(0);

  const loadSections = useCallback(async () => {
    try {
      const result = await api('/api/rollcall/sections');
      setSections(result.sections);
      if (result.sections.length) setSectionId(String(result.sections[0].id));
      else {
        setBusy(false);
        setError('No section is assigned to this timekeeper. Contact an administrator.');
      }
    } catch (requestError) {
      setBusy(false);
      setError(requestError.message);
    }
  }, []);

  useEffect(() => {
    loadSections();
  }, [loadSections]);

  useEffect(() => {
    if (!sectionId) return undefined;
    const key = `${sectionId}:${date}:${shift}`;
    const loadId = ++loadIdRef.current;
    let active = true;
    setBusy(true);
    setReady(false);
    setLoadedKey('');
    setError('');
    setNotice('');
    setSubmitted(false);
    setCandidates([]);
    setLines([]);
    setEmployees([]);
    setControl(null);
    setLocked(false);
    Promise.all([
      api(`/api/rollcall?sectionId=${encodeURIComponent(sectionId)}&date=${encodeURIComponent(date)}&shift=${encodeURIComponent(shift)}`),
      api(`/api/rollcall/draft?sectionId=${encodeURIComponent(sectionId)}&date=${encodeURIComponent(date)}&shift=${encodeURIComponent(shift)}`),
    ])
      .then(([rollCallResult, draftResult]) => {
        if (!active || loadId !== loadIdRef.current) return;
        setEmployees([...rollCallResult.expected, ...rollCallResult.others]);
        setLines(mergeDraft(rollCallResult, draftResult.draft?.payload || draftResult.draft));
        setControl(rollCallResult.control);
        setLocked(rollCallResult.submission.locked);
        setSubmitted(rollCallResult.submission.locked);
        setReady(true);
        setLoadedKey(key);
      })
      .catch((requestError) => {
        if (active && loadId === loadIdRef.current) setError(requestError.message);
      })
      .finally(() => {
        if (active && loadId === loadIdRef.current) setBusy(false);
      });
    return () => {
      active = false;
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [sectionId, date, shift]);

  useEffect(() => {
    const key = `${sectionId}:${date}:${shift}`;
    if (!ready || loadedKey !== key || !sectionId || submitted) return undefined;
    setDraftState('saving');
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        await api('/api/rollcall/draft', {
          method: 'PUT',
          body: {
            sectionId: Number(sectionId),
            date,
            shift,
            lines: lines.map(({ employeeId, status, isOvertime, weeklyOffConfirmed }) => ({
              employeeId,
              status,
              isOvertime: Boolean(isOvertime),
              weeklyOffConfirmed: Boolean(weeklyOffConfirmed),
            })),
          },
        });
        setDraftState('saved');
      } catch (requestError) {
        setDraftState('error');
        setError(`Draft could not be saved: ${requestError.message}`);
      }
    }, 500);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [lines, ready, loadedKey, sectionId, date, shift, submitted]);

  useEffect(() => {
    if (fromShift === shift) {
      setFromShift(SHIFTS.find((option) => option !== shift));
    }
  }, [shift, fromShift]);

  const lineById = useMemo(
    () => new Map(lines.map((line) => [Number(line.employeeId), line])),
    [lines]
  );

  const filteredLines = useMemo(() => lines.filter((line) => {
    if (cadre !== 'all' && line.cadre !== cadre) return false;
    if (exceptionsOnly && line.status === 'present') return false;
    const term = search.trim().toLowerCase();
    if (!term) return true;
    return [line.name, line.employeeCode, line.cadre].some((value) =>
      String(value || '').toLowerCase().includes(term)
    );
  }), [lines, cadre, exceptionsOnly, search]);
  const counts = useMemo(() => statusCounts(lines), [lines]);
  const cadres = useMemo(
    () => [...new Set(employees.map((employee) => employee.cadre))].sort(),
    [employees]
  );
  const expectedIds = useMemo(
    () => new Set(employees.filter((employee) => !employee.isPulled).map((employee) => employee.employeeId)),
    [employees]
  );

  function updateLine(employeeId, patch) {
    setLines((current) => current.map((line) =>
      Number(line.employeeId) === Number(employeeId) ? { ...line, ...patch } : line
    ));
  }

  async function loadCandidates() {
    setError('');
    setNotice('');
    setLoadingCandidates(true);
    try {
      const result = await api(
        `/api/rollcall/pull-candidates?sectionId=${encodeURIComponent(sectionId)}&date=${encodeURIComponent(date)}&fromShift=${encodeURIComponent(fromShift)}`
      );
      setCandidates(result.candidates);
      if (!result.candidates.length) setNotice(`No pull candidates found from ${fromShift}.`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoadingCandidates(false);
    }
  }

  function toggleCandidate(employee, selected) {
    if (selected) {
      if (lineById.has(employee.employeeId)) return;
      setLines((current) => [...current, {
        ...employee,
        ...toDefaultLine(employee),
        isPulled: true,
      }]);
      return;
    }
    setLines((current) => current.filter((line) =>
      !(Number(line.employeeId) === Number(employee.employeeId) && line.isPulled)
    ));
  }

  async function submitRollCall(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    const missingWeeklyOff = lines.find(
      (line) => line.status === 'weekly_off' && !line.weeklyOffConfirmed
    );
    if (missingWeeklyOff) {
      setError(`Confirm weekly off for ${missingWeeklyOff.name} before submitting.`);
      return;
    }
    const missingOvertime = lines.find(
      (line) => line.alreadyMarked && !line.isOvertime
    );
    if (missingOvertime) {
      setError(`Confirm overtime for ${missingOvertime.name} before submitting.`);
      return;
    }
    setSubmitting(true);
    try {
      await api('/api/rollcall/submit', {
        method: 'POST',
        body: {
          sectionId: Number(sectionId),
          date,
          shift,
          lines: lines.map(({ employeeId, status, isOvertime, weeklyOffConfirmed }) => ({
            employeeId,
            status,
            isOvertime: Boolean(isOvertime),
            weeklyOffConfirmed: Boolean(weeklyOffConfirmed),
          })),
        },
      });
      setSubmitted(true);
      setLocked(true);
      setNotice('Roll call submitted and locked.');
    } catch (requestError) {
      const missingIds = requestError.data?.missingEmployeeIds;
      if (Array.isArray(missingIds) && missingIds.length) {
        setError(`Complete all expected employees before submitting (${missingIds.length} missing).`);
      } else {
        setError(requestError.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  const closed = control && !control.isOpen;
  const submitDisabled = busy || submitting || locked || closed || lines.length === 0;
  const pageTitle = sections.find((section) => String(section.id) === sectionId);

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/timekeeper" aria-label="Shift Attendance Tracker home">
          <span className="brand-mark small">SAT</span>
          <span>Shift Attendance <strong>Tracker</strong></span>
        </a>
        <div className="user-menu">
          <span className="user-email">{user?.email}</span>
          <span className="role-pill">Timekeeper</span>
          <button className="quiet-button" type="button" onClick={() => logout()}>Sign out</button>
        </div>
      </header>

      <main className="workspace">
        <div className="page-heading">
          <div>
            <p className="eyebrow">Timekeeper workspace</p>
            <h1>Roll call</h1>
            <p className="muted">Record attendance for your assigned section.</p>
          </div>
          <div className={`save-status ${draftState}`} role="status">
            <span className="status-dot" />
            {draftState === 'saving' ? 'Saving draft' : draftState === 'error' ? 'Draft save failed' : 'Draft saved'}
          </div>
        </div>

        <section className="selection-panel" aria-label="Roll call options">
          <label>
            <span>Section</span>
            <select value={sectionId} onChange={(event) => setSectionId(event.target.value)} disabled={sections.length < 2}>
              {sections.map((section) => (
                <option key={section.id} value={section.id}>{section.department} · {section.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Date</span>
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
          <label>
            <span>Shift</span>
            <select value={shift} onChange={(event) => setShift(event.target.value)}>
              {SHIFTS.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
          <div className="section-context">
            <span className="context-label">Selected section</span>
            <strong>{pageTitle?.name || 'Loading sections…'}</strong>
          </div>
        </section>

        <section className="counter-bar" aria-label="Attendance counters">
          <div className="counter-heading">
            <span>Shift totals</span>
            <strong>{lines.length} employees</strong>
          </div>
          {STATUS_OPTIONS.map(([value, label]) => (
            <div className={`counter counter-${value}`} key={value}>
              <span>{label}</span>
              <strong>{counts[value] || 0}</strong>
            </div>
          ))}
        </section>

        {closed && (
          <div className="shift-alert" role="status">
            <strong>Shift closed</strong>
            <span>{control.closedMessage}</span>
            <span>Attendance is read-only until an administrator opens this shift.</span>
          </div>
        )}
        {locked && !closed && (
          <div className="shift-alert success" role="status">
            <strong>Roll call locked</strong>
            <span>This section has already submitted attendance for this date and shift.</span>
          </div>
        )}
        {error && <div className="form-error page-message" role="alert">{error}</div>}
        {notice && <div className="notice page-message" role="status">{notice}</div>}

        <form onSubmit={submitRollCall}>
          <div className="list-toolbar">
            <div className="search-and-filter">
              <label className="search-field">
                <span className="sr-only">Search employees</span>
                <input
                  type="search"
                  placeholder="Search name or employee code"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <label className="cadre-select">
                <span className="sr-only">Filter by cadre</span>
                <select value={cadre} onChange={(event) => setCadre(event.target.value)}>
                  <option value="all">All cadres</option>
                  {cadres.map((option) => <option key={option}>{option}</option>)}
                </select>
              </label>
              <label className="exception-filter">
                <input
                  type="checkbox"
                  checked={exceptionsOnly}
                  onChange={(event) => setExceptionsOnly(event.target.checked)}
                />
                Exceptions only
              </label>
            </div>
            <span className="shown-count">{filteredLines.length} shown</span>
          </div>

          <section className="pull-panel">
            <div className="pull-intro">
              <div>
                <h2>Pull from another shift</h2>
                <p className="muted">Add employees whose latest shift was different from this roll call.</p>
              </div>
              <div className="pull-controls">
                <label>
                  <span className="sr-only">Source shift</span>
                  <select value={fromShift} onChange={(event) => setFromShift(event.target.value)}>
                    {SHIFTS.filter((option) => option !== shift).map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </select>
                </label>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={loadCandidates}
                  disabled={busy || loadingCandidates || !sectionId || fromShift === shift}
                >
                  {loadingCandidates ? 'Loading…' : 'Find employees'}
                </button>
              </div>
            </div>
            {candidates.length > 0 && (
              <div className="candidate-list" aria-label={`Candidates from ${fromShift}`}>
                {candidates.map((candidate) => {
                  const selected = lineById.has(candidate.employeeId);
                  return (
                    <label className="candidate-option" key={candidate.employeeId}>
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={expectedIds.has(candidate.employeeId) || (locked || closed)}
                        onChange={(event) => toggleCandidate(candidate, event.target.checked)}
                      />
                      <span>
                        <strong>{candidate.name}</strong>
                        <small>{candidate.employeeCode} · {candidate.cadre}</small>
                      </span>
                      {candidate.alreadyMarked && <em>Marked {candidate.alreadyMarked.shift}</em>}
                    </label>
                  );
                })}
              </div>
            )}
          </section>

          <section className="employee-list" aria-label="Employee attendance">
            <div className="employee-list-heading">
              <span>Employee</span>
              <span>Cadre</span>
              <span>Attendance status</span>
            </div>
            {busy ? (
              <div className="empty-state" role="status">Loading roster…</div>
            ) : filteredLines.length === 0 ? (
              <div className="empty-state">No employees match these filters.</div>
            ) : (
              filteredLines.map((line) => (
                <article className={`employee-row ${line.isPulled ? 'pulled-row' : ''}`} key={line.employeeId}>
                  <div className="employee-identity">
                    <strong>{line.name}</strong>
                    <span>{line.employeeCode}{line.isPulled ? ` · Pulled from ${line.lastShift || fromShift}` : ''}</span>
                  </div>
                  <div className="employee-cadre">{line.cadre}</div>
                  <div className="employee-controls">
                    <select
                      aria-label={`${line.name} attendance status`}
                      value={line.status}
                      disabled={locked || closed}
                      onChange={(event) => updateLine(line.employeeId, {
                        status: event.target.value,
                        weeklyOffConfirmed: false,
                      })}
                    >
                      {STATUS_OPTIONS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                    </select>
                    {line.status === 'weekly_off' && (
                      <label className="confirm-control">
                        <input
                          type="checkbox"
                          checked={Boolean(line.weeklyOffConfirmed)}
                          disabled={locked || closed}
                          onChange={(event) => updateLine(line.employeeId, {
                            weeklyOffConfirmed: event.target.checked,
                          })}
                        />
                        Confirm weekly off
                      </label>
                    )}
                    {(line.alreadyMarked || line.isPulled) && (
                      <label className="confirm-control">
                        <input
                          type="checkbox"
                          checked={Boolean(line.isOvertime)}
                          disabled={locked || closed}
                          onChange={(event) => updateLine(line.employeeId, {
                            isOvertime: event.target.checked,
                          })}
                        />
                        {line.alreadyMarked
                          ? `Confirm overtime (marked ${line.alreadyMarked.shift})`
                          : 'Confirm overtime'}
                      </label>
                    )}
                    {line.alreadyMarked && !line.isOvertime && (
                      <span className="inline-warning">Already marked in another shift</span>
                    )}
                  </div>
                </article>
              ))
            )}
          </section>

          <div className="submit-bar">
            <div className="muted">
              {submitted ? 'Your submission is locked.' : 'Your changes are saved as a draft automatically.'}
            </div>
            <button className="primary-button" type="submit" disabled={submitDisabled}>
              {submitting ? 'Submitting…' : submitted ? 'Submitted' : 'Submit roll call'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}

export { mergeDraft, statusCounts };
