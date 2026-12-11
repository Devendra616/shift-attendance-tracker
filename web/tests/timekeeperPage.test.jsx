import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimekeeperPage } from '../src/TimekeeperPage.jsx';
import { api } from '../src/api.js';

vi.mock('../src/api.js', () => ({ api: vi.fn() }));
vi.mock('../src/auth.jsx', () => ({
  useAuth: () => ({
    user: { email: 'keeper@example.test' },
    logout: vi.fn(),
  }),
}));

const baseRollCall = {
  expected: [
    {
      employeeId: 1,
      employeeCode: 'E001',
      name: 'Alice Adams',
      cadre: 'JO',
      suggestedStatus: 'present',
      alreadyMarked: null,
      lastShift: '1st',
    },
    {
      employeeId: 2,
      employeeCode: 'E002',
      name: 'Bob Brown',
      cadre: 'Workmen',
      suggestedStatus: 'weekly_off',
      weeklyOffToConfirm: true,
      alreadyMarked: { shift: '2nd', status: 'present' },
      lastShift: '1st',
    },
  ],
  others: [
    {
      employeeId: 3,
      employeeCode: 'E003',
      name: 'Cara Clark',
      cadre: 'Executive',
      suggestedStatus: 'present',
      alreadyMarked: null,
      lastShift: '2nd',
    },
  ],
  control: { isOpen: true, closedMessage: 'Shift closed.' },
  submission: { submitted: false, locked: false },
};

function configureApi({ isOpen = true, draft = null } = {}) {
  api.mockImplementation((path) => {
    if (path === '/api/rollcall/sections') {
      return Promise.resolve({ sections: [{ id: 9, name: 'Civil', department: 'Operations' }] });
    }
    if (path.startsWith('/api/rollcall?')) {
      return Promise.resolve({
        ...baseRollCall,
        control: { ...baseRollCall.control, isOpen },
      });
    }
    if (path.startsWith('/api/rollcall/draft?')) return Promise.resolve({ draft });
    if (path.startsWith('/api/rollcall/pull-candidates?')) {
      return Promise.resolve({ candidates: [baseRollCall.others[0]] });
    }
    return Promise.resolve({ ok: true });
  });
}

describe('timekeeper roll call', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    configureApi();
  });

  it('defaults expected employees to their suggested status and requires weekly-off and overtime confirmations', async () => {
    render(<TimekeeperPage />);
    const aliceStatus = await screen.findByLabelText('Alice Adams attendance status');
    const bobStatus = await screen.findByLabelText('Bob Brown attendance status');
    expect(aliceStatus).toHaveValue('present');
    expect(bobStatus).toHaveValue('weekly_off');

    const counters = screen.getByRole('region', { name: 'Attendance counters' });
    expect(within(counters).getByText('2 employees')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Submit roll call' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Confirm weekly off for Bob Brown before submitting.'
    );

    fireEvent.click(screen.getByLabelText('Confirm weekly off'));
    fireEvent.click(screen.getByLabelText('Confirm overtime (marked 2nd)'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit roll call' }));

    await waitFor(() => {
      const call = api.mock.calls.find(([path, options]) =>
        path === '/api/rollcall/submit' && options?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(call[1].body.lines).toEqual([
        { employeeId: 1, status: 'present', isOvertime: false, weeklyOffConfirmed: false },
        { employeeId: 2, status: 'weekly_off', isOvertime: true, weeklyOffConfirmed: true },
      ]);
    });
    expect(await screen.findByText('Roll call submitted and locked.')).toBeInTheDocument();
  });

  it('shows closed-shift message and disables attendance submission', async () => {
    configureApi({ isOpen: false });
    render(<TimekeeperPage />);

    expect(await screen.findByText('Attendance is read-only until an administrator opens this shift.'))
      .toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit roll call' })).toBeDisabled();
    expect(screen.getByLabelText('Alice Adams attendance status')).toBeDisabled();
  });

  it('loads pull candidates and includes selected employees in the draft lines', async () => {
    render(<TimekeeperPage />);
    await screen.findByLabelText('Alice Adams attendance status');
    fireEvent.click(screen.getByRole('button', { name: 'Find employees' }));

    const checkbox = await screen.findByLabelText(/Cara Clark/);
    fireEvent.click(checkbox);
    expect(await screen.findByLabelText('Cara Clark attendance status')).toHaveValue('present');
    expect(screen.getByText(/Pulled from 2nd/)).toBeInTheDocument();
  });

  it('restores saved statuses and autosaves later changes', async () => {
    configureApi({
      draft: {
        payload: {
          lines: [
            { employeeId: 1, status: 'medical', isOvertime: false, weeklyOffConfirmed: false },
          ],
        },
      },
    });
    render(<TimekeeperPage />);
    const aliceStatus = await screen.findByLabelText('Alice Adams attendance status');
    expect(aliceStatus).toHaveValue('medical');

    fireEvent.change(aliceStatus, { target: { value: 'leave' } });
    await waitFor(() => {
      const save = api.mock.calls.find(([path, options]) =>
        path === '/api/rollcall/draft' && options?.method === 'PUT'
      );
      expect(save).toBeTruthy();
      expect(save[1].body.lines[0]).toMatchObject({ employeeId: 1, status: 'leave' });
    }, { timeout: 2000 });
  });
});
