import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ManagementPage } from '../src/ManagementPage.jsx';
import { safeCell, toCsv } from '../src/AdminCommon.jsx';
import { api, apiBlob } from '../src/api.js';

vi.mock('../src/api.js', () => ({ api: vi.fn(), apiBlob: vi.fn() }));
vi.mock('../src/auth.jsx', () => ({
  useAuth: () => ({
    user: { role: 'management', email: 'manager@example.test' },
    logout: vi.fn(),
  }),
}));

const sections = [
  { id: 10, departmentId: 4, name: 'North', department: 'Operations' },
  { id: 11, departmentId: 4, name: 'South', department: 'Operations' },
  { id: 20, departmentId: 8, name: 'Main', department: 'Services' },
];

function configureApi() {
  api.mockImplementation((path) => {
    if (path === '/api/admin/sections') return Promise.resolve({ sections });
    if (path.startsWith('/api/admin/tracker')) {
      return Promise.resolve({ rows: [{
        sectionId: 10,
        sectionName: 'North',
        departmentName: 'Operations',
        state: 'pending',
        statusCounts: {},
      }] });
    }
    if (path.startsWith('/api/reports/strength')) {
      return Promise.resolve({
        rows: [{ department: 'Operations', section: 'North', cadre: 'JO', present: 2 }],
        totals: { present: 2, total: 2 },
      });
    }
    if (path.startsWith('/api/reports/absentees')) return Promise.resolve({ rows: [] });
    if (path.startsWith('/api/reports/unaccounted')) {
      return Promise.resolve({
        rows: [{
          employeeCode: 'E001',
          name: 'Nina Employee',
          cadre: 'JO',
          department: 'Operations',
          section: 'North',
          lastShift: '2nd',
          lastDate: '2026-12-10',
        }],
      });
    }
    return Promise.resolve({});
  });
}

describe('management dashboard', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    configureApi();
    apiBlob.mockResolvedValue(new Blob(['export']));
  });

  it('is read-only and filters unaccounted employees by department and section', async () => {
    render(<ManagementPage />);
    expect(await screen.findByRole('heading', { name: 'Operations dashboard' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open shift' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit proxy entry' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Department'), { target: { value: '4' } });
    await waitFor(() => {
      const request = api.mock.calls.find(([path]) => path.startsWith('/api/reports/unaccounted?') &&
        new URLSearchParams(path.split('?')[1]).get('departmentId') === '4');
      expect(request).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText('Section'), { target: { value: '10' } });
    await waitFor(() => {
      const request = api.mock.calls.find(([path]) => path.startsWith('/api/reports/unaccounted?') &&
        new URLSearchParams(path.split('?')[1]).get('sectionId') === '10');
      expect(request).toBeTruthy();
    });
  });

  it('downloads the filtered unaccounted report as CSV', async () => {
    const createObjectURL = vi.fn(() => 'blob:report');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<ManagementPage />);
    const button = await screen.findByRole('button', { name: 'Download unaccounted CSV' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:report'));
  });

  it('downloads strength workbook and filtered unaccounted XLSX/PDF files', async () => {
    render(<ManagementPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download strength workbook' }));
    await waitFor(() => {
      expect(apiBlob).toHaveBeenCalledWith(expect.stringMatching(
        /^\/api\/reports\/strength\.xlsx\?date=\d{4}-\d{2}-\d{2}&shift=1st$/
      ));
    });

    fireEvent.change(screen.getByLabelText('Department'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Section'), { target: { value: '10' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Download unaccounted XLSX' }));
    await waitFor(() => {
      expect(apiBlob).toHaveBeenCalledWith(expect.stringContaining(
        '/api/reports/unaccounted.xlsx?date='
      ));
      expect(apiBlob.mock.calls[1][0]).toContain('departmentId=4');
      expect(apiBlob.mock.calls[1][0]).toContain('sectionId=10');
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Download unaccounted PDF' }));
    await waitFor(() => {
      expect(apiBlob.mock.calls[2][0]).toContain('/api/reports/unaccounted.pdf?');
    });
  });

  it('shows export errors instead of failing silently', async () => {
    apiBlob.mockRejectedValueOnce(new Error('Export unavailable'));
    render(<ManagementPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download strength workbook' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Export unavailable');
  });

  it('escapes spreadsheet formulas and CSV delimiters', () => {
    expect(['=1+1', '+1', '-1', '@name'].map(safeCell))
      .toEqual(["'=1+1", "'+1", "'-1", "'@name"]);
    expect(toCsv(['Employee', 'Name'], [['E1', '=1+1'], ['E2', 'A, "B"']])).toBe(
      '"Employee","Name"\r\n"E1","\'=1+1"\r\n"E2","A, ""B"""'
    );
  });
});
