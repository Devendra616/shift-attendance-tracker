import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

const STRENGTH_COLUMNS = [
  ['Department', 'department'],
  ['Section', 'section'],
  ['Cadre', 'cadre'],
  ['Present', 'present'],
  ['Weekly off', 'weeklyOff'],
  ['Leave', 'leave'],
  ['Medical', 'medical'],
  ['Tour', 'tour'],
  ['Unauthorized', 'unauthorized'],
  ['Total', 'total'],
];

const UNACCOUNTED_COLUMNS = [
  ['Employee code', 'employeeCode'],
  ['Name', 'name'],
  ['Cadre', 'cadre'],
  ['Department', 'department'],
  ['Section', 'section'],
  ['Last shift', 'lastShift'],
  ['Last date', 'lastDate'],
];

export function safeCell(value) {
  if (typeof value !== 'string') return value;
  return /^[\t\r\n ]*[=+\-@]/.test(value) ? `'${value}` : value;
}

function addDataSheet(workbook, name, columns, rows) {
  const sheet = workbook.addWorksheet(name);
  sheet.addRow(columns.map(([title]) => title));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: columns.length },
  };
  sheet.columns = columns.map(([title]) => ({
    header: title,
    key: title,
    width: Math.max(title.length + 2, 14),
  }));
  for (const row of rows) {
    sheet.addRow(columns.map(([, key]) => safeCell(row[key] ?? '')));
  }
  sheet.columns.forEach((column) => {
    const longest = column.values.reduce(
      (max, value) => Math.max(max, String(value ?? '').length),
      column.width || 14
    );
    column.width = Math.min(Math.max(longest + 2, 14), 40);
  });
  return sheet;
}

export async function createStrengthWorkbook({ rows, totals }) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Shift Attendance Tracker';
  workbook.subject = 'Attendance strength report';
  addDataSheet(workbook, 'Strength', STRENGTH_COLUMNS, rows);

  const totalsRows = [
    { status: 'Present', count: totals.present },
    { status: 'Weekly off', count: totals.weeklyOff },
    { status: 'Leave', count: totals.leave },
    { status: 'Medical', count: totals.medical },
    { status: 'Tour', count: totals.tour },
    { status: 'Unauthorized', count: totals.unauthorized },
    { status: 'Total', count: totals.total },
  ];
  addDataSheet(workbook, 'Totals', [['Status', 'status'], ['Count', 'count']], totalsRows);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function createUnaccountedWorkbook(rows) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Shift Attendance Tracker';
  workbook.subject = 'Unaccounted employees report';
  addDataSheet(workbook, 'Unaccounted', UNACCOUNTED_COLUMNS, rows);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function pdfText(value) {
  return String(value ?? '-')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '?');
}

export function createUnaccountedPdf(rows, date) {
  const document = new PDFDocument({ size: 'A4', margin: 42 });
  const chunks = [];

  return new Promise((resolve, reject) => {
    document.on('data', (chunk) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);

    document.font('Helvetica-Bold').fontSize(16).text('Unaccounted employees');
    document.font('Helvetica').fontSize(10)
      .text(`Date: ${pdfText(date)}  |  Employees: ${rows.length}`);
    document.moveDown();

    if (!rows.length) {
      document.text('No unaccounted employees for the selected filters.');
    } else {
      rows.forEach((row, index) => {
        document.font('Helvetica-Bold').fontSize(10)
          .text(`${index + 1}. ${pdfText(row.employeeCode)} - ${pdfText(row.name)}`);
        document.font('Helvetica').fontSize(9)
          .text(`Cadre: ${pdfText(row.cadre)}  |  Department: ${pdfText(row.department)}`);
        document.text(
          `Section: ${pdfText(row.section)}  |  Last shift: ${pdfText(row.lastShift)}  |  Last date: ${pdfText(row.lastDate)}`
        );
        document.moveDown(0.55);
      });
    }

    document.end();
  });
}
