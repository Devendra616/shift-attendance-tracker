import ExcelJS from 'exceljs';
import { parse as parseCsv } from './csv.js';

const CADRES = [
  'Executive',
  'JO',
  'Workmen',
  'Executive Trainee',
  'JO Trainee',
  'Workmen Trainee',
];

const SHIFTS = ['1st', '2nd', '3rd', 'General'];

const HEADER_ALIASES = {
  employeeCode: ['employeecode', 'employee_code', 'empcode', 'emp_code', 'code'],
  name: ['name', 'employeename', 'employee_name'],
  cadre: ['cadre', 'category'],
  department: ['department', 'dept'],
  section: ['section'],
  defaultShift: ['defaultshift', 'default_shift', 'shift'],
  defaultWeeklyOffDay: [
    'defaultweeklyoffday',
    'default_weekly_off_day',
    'weeklyoff',
    'weekly_off',
    'weeklyoffday',
  ],
};

/**
 * @param {string} header
 */
function normalizeHeader(header) {
  return String(header || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

/**
 * @param {string[]} headers
 */
function mapHeaders(headers) {
  /** @type {Record<string, number>} */
  const map = {};
  /** @type {string[]} */
  const unknown = [];

  headers.forEach((header, index) => {
    const norm = normalizeHeader(header);
    if (!norm) return;
    let matched = false;
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (aliases.includes(norm) || aliases.includes(String(header || '').trim().toLowerCase())) {
        map[field] = index;
        matched = true;
        break;
      }
    }
    if (!matched) unknown.push(String(header));
  });

  return { map, unknown };
}

/**
 * @param {string} value
 */
function matchCadre(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return null;
  const found = CADRES.find((c) => c.toLowerCase() === trimmed.toLowerCase());
  return found || null;
}

/**
 * @param {string} value
 * @returns {string|null}
 */
function parseShift(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed || /^unassigned$/i.test(trimmed)) return null;
  const found = SHIFTS.find((s) => s.toLowerCase() === trimmed.toLowerCase());
  return found || trimmed;
}

/**
 * @param {unknown} value
 * @returns {number|null}
 */
function parseWeeklyOff(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 6) return Number.NaN;
  return n;
}

/**
 * @param {Buffer} buffer
 * @param {string} filename
 * @returns {Promise<{rows: object[], errors: object[]}>}
 */
export async function parseRosterFile(buffer, filename) {
  const lower = String(filename || '').toLowerCase();
  /** @type {string[][]} */
  let matrix;

  if (lower.endsWith('.csv')) {
    matrix = parseCsv(buffer.toString('utf8'));
  } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const workbook = new ExcelJS.Workbook();
    // ExcelJS typings expect ArrayBuffer-like; Node Buffer works at runtime
    // @ts-ignore
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) {
      return { rows: [], errors: [{ rowNumber: 1, field: 'file', message: 'Workbook has no sheets' }] };
    }
    matrix = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values = /** @type {unknown[]} */ (row.values);
      matrix.push(values.slice(1).map((v) => (v == null ? '' : String(typeof v === 'object' && v && 'text' in v ? v.text : v))));
    });
  } else {
    return {
      rows: [],
      errors: [{ rowNumber: 1, field: 'file', message: 'Unsupported file type; use .xlsx or .csv' }],
    };
  }

  if (matrix.length === 0) {
    return { rows: [], errors: [{ rowNumber: 1, field: 'file', message: 'File is empty' }] };
  }

  const headers = matrix[0];
  const { map, unknown } = mapHeaders(headers);
  /** @type {object[]} */
  const errors = [];

  for (const col of unknown) {
    errors.push({ rowNumber: 1, field: col, message: `Unknown column: ${col}` });
  }

  for (const required of ['employeeCode', 'name', 'cadre', 'department', 'section']) {
    if (map[required] === undefined) {
      errors.push({ rowNumber: 1, field: required, message: `Missing required column: ${required}` });
    }
  }

  if (errors.some((e) => e.rowNumber === 1 && e.message.startsWith('Missing'))) {
    return { rows: [], errors };
  }

  /** @type {object[]} */
  const rows = [];
  /** @type {Map<string, number[]>} */
  const codeRows = new Map();

  for (let i = 1; i < matrix.length; i += 1) {
    const line = matrix[i];
    const rowNumber = i + 1;
    const cell = (field) => String(line[map[field]] ?? '').trim();

    const employeeCode = cell('employeeCode');
    const name = cell('name');
    const cadreRaw = cell('cadre');
    const department = cell('department');
    const section = cell('section');
    const defaultShiftRaw =
      map.defaultShift === undefined ? '' : String(line[map.defaultShift] ?? '').trim();
    const weeklyRaw =
      map.defaultWeeklyOffDay === undefined ? '' : line[map.defaultWeeklyOffDay];

    if (!employeeCode && !name && !cadreRaw && !department && !section) continue;

    if (!employeeCode) {
      errors.push({ rowNumber, field: 'employeeCode', message: 'Employee code is required' });
    } else {
      const list = codeRows.get(employeeCode) || [];
      list.push(rowNumber);
      codeRows.set(employeeCode, list);
    }

    if (!name) errors.push({ rowNumber, field: 'name', message: 'Name is required' });
    if (!department) errors.push({ rowNumber, field: 'department', message: 'Department is required' });
    if (!section) errors.push({ rowNumber, field: 'section', message: 'Section is required' });

    const cadre = matchCadre(cadreRaw);
    if (!cadre) {
      errors.push({
        rowNumber,
        field: 'cadre',
        message: `Unknown cadre: ${cadreRaw}`,
      });
    }

    const defaultShift = parseShift(defaultShiftRaw);
    if (defaultShift !== null && !SHIFTS.includes(defaultShift)) {
      errors.push({
        rowNumber,
        field: 'defaultShift',
        message: `Unknown shift: ${defaultShiftRaw}`,
      });
    }

    const defaultWeeklyOffDay = parseWeeklyOff(weeklyRaw);
    if (Number.isNaN(defaultWeeklyOffDay)) {
      errors.push({
        rowNumber,
        field: 'defaultWeeklyOffDay',
        message: 'Weekly off day must be an integer 0-6',
      });
    }

    rows.push({
      employeeCode,
      name,
      cadre: cadre || cadreRaw,
      department,
      section,
      defaultShift: SHIFTS.includes(/** @type {string} */ (defaultShift)) ? defaultShift : null,
      defaultWeeklyOffDay: Number.isNaN(defaultWeeklyOffDay) ? null : defaultWeeklyOffDay,
    });
  }

  for (const [code, rowNumbers] of codeRows.entries()) {
    if (rowNumbers.length > 1) {
      for (const rowNumber of rowNumbers) {
        errors.push({
          rowNumber,
          field: 'employeeCode',
          message: `Duplicate employeeCode ${code} also on rows ${rowNumbers.join(', ')}`,
        });
      }
    }
  }

  return { rows, errors };
}
