import React from 'react';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminPage } from '../src/AdminPage.jsx';
import { api } from '../src/api.js';

vi.mock('../src/api.js', () => ({ api: vi.fn() }));
vi.mock('../src/auth.jsx', () => ({
  useAuth: () => ({
    user: { role: 'admin', email: 'admin@example.test' },
    logout: vi.fn(),
  }),
}));

const sections = [{ id: 10, departmentId: 4, name: 'North', department: 'Operations' }];
const shiftStatus = Object.fromEntries(
  ['1st', '2nd', '3rd', 'General'].map((shift) => [
    shift,
    { isOpen: shift === '1st', closedMessage: 'Contact admin.' },
  ])
);

function configureApi() {
  api.mockImplementation((path, options = {}) => {
    if (path === '/api/admin/sections') return Promise.resolve({ sections });
    if (path.startsWith('/api/admin/tracker')) {
      return Promise.resolve({ rows: [{
        sectionId: 10,
        sectionName: 'North',
        departmentName: 'Operations',
        state: 'submitted',
        submittedBy: 'keeper@example.test',
        submittedAt: '2026-12-11T08:00:00Z',
        statusCounts: { present: 2 },
      }] });
    }
    if (path.startsWith('/api/shifts/status')) {
      return Promise.resolve({ shifts: shiftStatus });
    }
    if (path.startsWith('/api/admin/shifts/')) {
      return Promise.resolve({ isOpen: options.body?.isOpen, closedMessage: options.body?.closedMessage });
    }
    if (path === '/api/admin/users') return Promise.resolve({ users: [] });
    if (path.startsWith('/api/admin/employees')) {
      return Promise.resolve({ employees: [{
        id: 3,
        employee_code: 'E003',
        name: 'Nina Employee',
        active: true,
        section_id: 10,
        section_name: 'North',
        department_name: 'Operations',
      }] });
    }
    return Promise.resolve({});
  });
}

describe('admin workspace', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    configureApi();
  });

  it('refreshes the tracker at 15-second intervals', async () => {
    vi.useFakeTimers();
    render(<AdminPage />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const trackerCalls = () => api.mock.calls.filter(([path]) => path.startsWith('/api/admin/tracker'));
    expect(trackerCalls()).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(14999); });
    expect(trackerCalls()).toHaveLength(1);
    await act(async () => {
      vi.advanceTimersByTime(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(trackerCalls()).toHaveLength(2);
  });

  it('updates shift control through the admin endpoint', async () => {
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Shifts' }));
    await screen.findByText('1st shift');
    fireEvent.click(screen.getAllByRole('button', { name: 'Close shift' })[0]);

    await waitFor(() => {
      const call = api.mock.calls.find(([path, options]) =>
        path.includes('/api/admin/shifts/') && options?.method === 'PUT'
      );
      expect(call).toBeTruthy();
      expect(call[1].body).toMatchObject({ isOpen: false, closedMessage: 'Contact admin.' });
    });
  });

  it('assigns a timekeeper with the selected roster employee and sections', async () => {
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Users' }));
    const employeeSearch = await screen.findByLabelText('Roster employee');
    fireEvent.change(employeeSearch, { target: { value: 'Nin' } });
    await waitFor(() => {
      expect(api.mock.calls.some(([path]) =>
        path.startsWith('/api/admin/employees') && path.includes('q=')
      )).toBe(false);
    });
    fireEvent.change(employeeSearch, { target: { value: 'Nina' } });
    fireEvent.click(await screen.findByRole('option', { name: 'E003 · Nina Employee' }));
    fireEvent.change(screen.getByLabelText('Account email'), { target: { value: 'nina@example.test' } });
    fireEvent.click(screen.getByLabelText('Operations · North'));
    fireEvent.click(screen.getByRole('button', { name: 'Assign and email password' }));

    await waitFor(() => {
      const call = api.mock.calls.find(([path, options]) =>
        path === '/api/admin/timekeepers' && options?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(call[1].body).toEqual({ employeeId: 3, email: 'nina@example.test', sectionIds: [10] });
    });
  });

  it('previews a roster file before allowing an import commit', async () => {
    api.mockImplementation((path, options = {}) => {
      if (path === '/api/admin/sections') return Promise.resolve({ sections });
      if (path === '/api/admin/roster/preview') {
        return Promise.resolve({
          rowCount: 1,
          toCreate: [{ employeeCode: 'E200', name: 'New Employee', department: 'Operations', section: 'North' }],
          changes: [],
          unchanged: 0,
        });
      }
      if (path === '/api/admin/roster/commit') return Promise.resolve({ created: 1, updated: 0 });
      return Promise.resolve({});
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Roster import' }));
    const templateLink = screen.getByRole('link', { name: 'Download CSV template' });
    expect(templateLink).toHaveAttribute('href', '/roster-template.csv');
    expect(templateLink).toHaveAttribute('download');
    const file = new File(['employee_code,name,cadre'], 'roster.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('CSV or XLSX file'), { target: { files: [file] } });
    await screen.findByText(/roster\.csv/);
    fireEvent.click(screen.getByRole('button', { name: 'Preview roster' }));

    expect(await screen.findByText('E200 · New Employee · Operations / North')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Commit roster import' }));

    await waitFor(() => {
      expect(api).toHaveBeenCalledWith('/api/admin/roster/preview', expect.objectContaining({
        method: 'POST',
        body: expect.objectContaining({ filename: 'roster.csv', contentBase64: expect.any(String) }),
      }));
      expect(api).toHaveBeenCalledWith('/api/admin/roster/commit', expect.objectContaining({
        method: 'POST',
        body: expect.objectContaining({ filename: 'roster.csv' }),
      }));
    });
    expect(await screen.findByText('Roster imported: 1 created, 0 updated.')).toBeInTheDocument();
  });

  it('creates an employee with the selected section and default shift', async () => {
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Employees' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add employee' }));
    fireEvent.change(screen.getByLabelText('Employee code'), { target: { value: 'E100' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Asha Worker' } });
    const createForm = screen.getByRole('heading', { name: 'New employee' }).closest('form');
    await within(createForm).findByRole('option', { name: 'Operations · North' });
    fireEvent.change(within(createForm).getByLabelText('Section'), { target: { value: '10' } });
    expect(within(createForm).getByLabelText('Section')).toHaveValue('10');
    fireEvent.change(screen.getByLabelText('Default shift'), { target: { value: '1st' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create employee' }));

    await waitFor(() => {
      const call = api.mock.calls.find(([path, options]) =>
        path === '/api/admin/employees' && options?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(call[1].body).toMatchObject({
        employeeCode: 'E100',
        name: 'Asha Worker',
        sectionId: 10,
        defaultShift: '1st',
      });
    });
  });

  it('sorts employee rows from table headers', async () => {
    api.mockImplementation((path) => {
      if (path === '/api/admin/sections') return Promise.resolve({ sections });
      if (path.startsWith('/api/admin/employees')) {
        return Promise.resolve({
          employees: [
            { id: 2, employee_code: 'E200', name: 'Second', cadre: 'JO', active: true, section_id: 10, section_name: 'North', department_name: 'Operations' },
            { id: 1, employee_code: 'E100', name: 'First', cadre: 'JO', active: true, section_id: 10, section_name: 'North', department_name: 'Operations' },
          ],
        });
      }
      return Promise.resolve({});
    });
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Employees' }));

    await screen.findByText('E100');
    expect(screen.getByRole('columnheader', { name: 'Employee' })).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Employee' }));
    expect(screen.getByRole('columnheader', { name: 'Employee' })).toHaveAttribute('aria-sort', 'descending');

    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('E200')).toBeInTheDocument();
  });

  it('requires a reason before submitting a closed-shift proxy entry', async () => {
    api.mockImplementation((path) => {
      if (path === '/api/admin/sections') return Promise.resolve({ sections });
      if (path.startsWith('/api/rollcall?')) {
        return Promise.resolve({
          expected: [{
            employeeId: 22,
            employeeCode: 'E022',
            name: 'Pat Proxy',
            cadre: 'JO',
            suggestedStatus: 'present',
          }],
          others: [],
          control: { isOpen: false, closedMessage: 'Closed.' },
          submission: { locked: false },
        });
      }
      return Promise.resolve({});
    });
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Proxy entry' }));
    await screen.findByLabelText('Proxy entry reason');
    fireEvent.click(screen.getByRole('button', { name: 'Submit proxy entry' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A reason is required for proxy entry on a closed shift.'
    );

    fireEvent.change(screen.getByLabelText('Proxy entry reason'), { target: { value: 'Emergency coverage' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit proxy entry' }));
    await waitFor(() => {
      const call = api.mock.calls.find(([path, options]) =>
        path === '/api/admin/proxy' && options?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(call[1].body).toMatchObject({ reason: 'Emergency coverage', lines: [{ employeeId: 22, status: 'present' }] });
    });
  });

  it('supports reset and unassign for an active timekeeper', async () => {
    api.mockImplementation((path) => {
      if (path === '/api/admin/sections') return Promise.resolve({ sections });
      if (path === '/api/admin/users') {
        return Promise.resolve({ users: [{
          id: 8,
          email: 'keeper@example.test',
          role: 'timekeeper',
          active: true,
          employeeCode: 'E003',
          employeeName: 'Nina Employee',
          sections: [{ id: 10, name: 'North' }],
        }] });
      }
      if (path.startsWith('/api/admin/employees')) return Promise.resolve({ employees: [] });
      return Promise.resolve({ ok: true });
    });

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Users' }));
    await screen.findByText('keeper@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    fireEvent.click(screen.getByRole('button', { name: 'Unassign' }));

    await waitFor(() => {
      expect(api).toHaveBeenCalledWith('/api/admin/users/8/reset-password', expect.objectContaining({ method: 'POST' }));
      expect(api).toHaveBeenCalledWith('/api/admin/timekeepers/8', expect.objectContaining({ method: 'DELETE' }));
    });
  });

  it('creates and modifies admin or management users', async () => {
    api.mockImplementation((path, options = {}) => {
      if (path === '/api/admin/sections') return Promise.resolve({ sections });
      if (path === '/api/admin/users') {
        if (options.method === 'POST') return Promise.resolve({ id: 9, email: 'manager@example.test', role: 'management', active: true });
        return Promise.resolve({ users: [{
          id: 9,
          email: 'manager@example.test',
          role: 'management',
          active: true,
          employeeCode: null,
          employeeName: null,
          sections: [],
        }] });
      }
      if (path === '/api/admin/users/9' && options.method === 'PATCH') {
        return Promise.resolve({ id: 9, email: 'manager@example.test', role: 'admin', active: true });
      }
      if (path === '/api/admin/users/9/reset-password') return Promise.resolve({ ok: true });
      return Promise.resolve({});
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Users' }));

    fireEvent.change(await screen.findByLabelText('User email'), { target: { value: 'manager@example.test' } });
    fireEvent.change(screen.getByLabelText('Temporary password'), { target: { value: 'TempPassword1!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create user' }));

    await waitFor(() => {
      expect(api).toHaveBeenCalledWith('/api/admin/users', {
        method: 'POST',
        body: {
          email: 'manager@example.test',
          password: 'TempPassword1!',
          role: 'management',
        },
      });
    });

    await screen.findByText('manager@example.test');
    fireEvent.change(screen.getByLabelText('Role for manager@example.test'), { target: { value: 'admin' } });
    await waitFor(() => {
      expect(api).toHaveBeenCalledWith('/api/admin/users/9', {
        method: 'PATCH',
        body: { role: 'admin' },
      });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await waitFor(() => {
      expect(api).toHaveBeenCalledWith('/api/admin/users/9/reset-password', {
        method: 'POST',
        body: {},
      });
    });
  });

  it('loads audit events for the selected date range', async () => {
    api.mockImplementation((path) => {
      if (path === '/api/admin/sections') return Promise.resolve({ sections });
      if (path.startsWith('/api/admin/audit')) {
        return Promise.resolve({ rows: [{
          id: 1,
          actorEmail: 'admin@example.test',
          action: 'roster.commit',
          targetType: 'roster',
          targetId: null,
          details: { created: 2 },
          createdAt: '2026-12-11T08:00:00Z',
        }] });
      }
      return Promise.resolve({});
    });
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Audit' }));
    expect(await screen.findByText('roster.commit')).toBeInTheDocument();
    expect(api.mock.calls.some(([path]) =>
      path.startsWith('/api/admin/audit?') &&
      new URLSearchParams(path.split('?')[1]).has('from') &&
      new URLSearchParams(path.split('?')[1]).has('to')
    )).toBe(true);
  });
});
