import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { createApp } from '../../src/app.js';
import {
  createStrengthWorkbook,
  createUnaccountedPdf,
  createUnaccountedWorkbook,
  safeCell,
} from '../../src/reports/exports.js';

function createTestApp(role = 'management') {
  const db = {
    query: vi.fn(async (sql) => {
      if (sql.includes('GROUP BY d.name')) {
        return {
          rows: [{
            department: '=Operations',
            section: '+North',
            cadre: '@JO',
            status: 'present',
            cnt: 1,
          }],
        };
      }
      return {
        rows: [{
          employee_code: '-E001',
          name: '=Employee',
          cadre: '@JO',
          department: '+Operations',
          section: '-North',
          last_shift: null,
          last_date: null,
        }],
      };
    }),
  };
  const app = createApp({
    db,
    config: {},
    authMiddleware: (req, _res, next) => {
      req.user = { role };
      next();
    },
  });
  return { app, db };
}

function binaryParser(response, callback) {
  const chunks = [];
  response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('report exports', () => {
  it('prefixes formula-leading spreadsheet text with an apostrophe', () => {
    expect(['=1+1', '+1', '-1', '@name'].map(safeCell))
      .toEqual(["'=1+1", "'+1", "'-1", "'@name"]);
    expect(safeCell('ordinary text')).toBe('ordinary text');
    expect(safeCell(12)).toBe(12);
  });

  it('creates a two-tab strength workbook with safe cells and totals', async () => {
    const file = await createStrengthWorkbook({
      rows: [{
        department: '=Operations',
        section: '+North',
        cadre: '@JO',
        present: 1,
        weeklyOff: 0,
        tour: 0,
        medical: 0,
        leave: 0,
        unauthorized: 0,
        total: 1,
      }],
      totals: {
        present: 1,
        weeklyOff: 0,
        tour: 0,
        medical: 0,
        leave: 0,
        unauthorized: 0,
        total: 1,
      },
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file);

    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['Strength', 'Totals']);
    expect(workbook.getWorksheet('Strength').getRow(2).values.slice(1, 4))
      .toEqual(["'=Operations", "'+North", "'@JO"]);
    expect(workbook.getWorksheet('Totals').getRow(8).values.slice(1))
      .toEqual(['Total', 1]);
  });

  it('writes unaccounted XLSX and PDF files', async () => {
    const rows = [{
      employeeCode: '-E001',
      name: '=Employee',
      cadre: '@JO',
      department: '+Operations',
      section: '-North',
      lastShift: null,
      lastDate: null,
    }];
    const xlsx = await createUnaccountedWorkbook(rows);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx);
    expect(workbook.getWorksheet('Unaccounted').getRow(2).values.slice(1, 6))
      .toEqual(["'-E001", "'=Employee", "'@JO", "'+Operations", "'-North"]);

    const pdf = await createUnaccountedPdf(rows, '2026-12-11');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('serves the strength workbook to management with two tabs', async () => {
    const { app } = createTestApp();
    const response = await request(app)
      .get('/api/reports/strength.xlsx?date=2026-12-11&shift=1st')
      .buffer(true)
      .parse(binaryParser);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.body);

    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toContain('attendance-strength-2026-12-11-1st.xlsx');
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['Strength', 'Totals']);
    expect(workbook.getWorksheet('Strength').getCell('A2').value).toBe("'=Operations");
  });

  it('serves filtered unaccounted XLSX and PDF exports only to allowed roles', async () => {
    const { app, db } = createTestApp();
    const xlsx = await request(app)
      .get('/api/reports/unaccounted.xlsx?date=2026-12-11&departmentId=4&sectionId=10')
      .buffer(true)
      .parse(binaryParser);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx.body);
    const pdf = await request(app)
      .get('/api/reports/unaccounted.pdf?date=2026-12-11')
      .buffer(true)
      .parse(binaryParser);

    expect(xlsx.status).toBe(200);
    expect(workbook.getWorksheet('Unaccounted').getCell('A2').value).toBe("'-E001");
    expect(db.query.mock.calls[0][1]).toEqual(['2026-12-11', 4, 10]);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');

    const { app: restrictedApp } = createTestApp('timekeeper');
    const denied = await request(restrictedApp).get('/api/reports/unaccounted.pdf?date=2026-12-11');
    expect(denied.status).toBe(403);
  });
});
