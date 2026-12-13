/**
 * @param {import('pg').Pool} db
 * @param {object} actor
 * @param {number} employeeId
 * @param {number} toSectionId
 * @param {string} [note]
 */
export async function moveEmployee(db, actor, employeeId, toSectionId, note) {
  const emp = await db.query(`SELECT * FROM employees WHERE id = $1`, [employeeId]);
  if (!emp.rows[0]) {
    const err = new Error('Employee not found');
    err.status = 404;
    throw err;
  }
  const section = await db.query(`SELECT id FROM sections WHERE id = $1`, [toSectionId]);
  if (!section.rows[0]) {
    const err = new Error('Section not found');
    err.status = 404;
    throw err;
  }
  const fromSectionId = emp.rows[0].section_id;
  await db.query(`UPDATE employees SET section_id = $2 WHERE id = $1`, [
    employeeId,
    toSectionId,
  ]);
  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, 'employee.move', 'employee', $2, $3::jsonb)`,
    [
      actor.id,
      String(employeeId),
      JSON.stringify({ fromSectionId, toSectionId, note: note ?? null }),
    ]
  );
}

/**
 * @param {import('pg').Pool} db
 * @param {object} actor
 * @param {number} employeeId
 * @param {{ name?: string, cadre?: string, defaultWeeklyOffDay?: number|null, defaultShift?: string|null, active?: boolean, sectionId?: number }} patch
 */
export async function updateEmployee(db, actor, employeeId, patch) {
  const fields = [];
  const values = [employeeId];
  const allowed = {
    name: 'name',
    cadre: 'cadre',
    defaultWeeklyOffDay: 'default_weekly_off_day',
    defaultShift: 'default_shift',
    active: 'active',
    sectionId: 'section_id',
  };
  for (const [key, column] of Object.entries(allowed)) {
    if (patch[key] !== undefined) {
      values.push(patch[key]);
      fields.push(`${column} = $${values.length}`);
    }
  }
  if (!fields.length) {
    const err = new Error('No fields to update');
    err.status = 400;
    throw err;
  }
  const res = await db.query(
    `UPDATE employees SET ${fields.join(', ')} WHERE id = $1
     RETURNING id, employee_code, name, cadre, section_id, active,
               default_shift, default_weekly_off_day`,
    values
  );
  if (!res.rows[0]) {
    const err = new Error('Employee not found');
    err.status = 404;
    throw err;
  }
  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, 'employee.update', 'employee', $2, $3::jsonb)`,
    [actor.id, String(employeeId), JSON.stringify(patch)]
  );
  return res.rows[0];
}

/**
 * @param {import('pg').Pool} db
 * @param {object} actor
 * @param {{
 *   employeeCode: string,
 *   name: string,
 *   cadre: string,
 *   sectionId: number,
 *   defaultShift?: string|null,
 *   defaultWeeklyOffDay?: number|null,
 * }} input
 */
export async function createEmployee(db, actor, input) {
  if (!input?.employeeCode || !input?.name || !input?.cadre || !input?.sectionId) {
    const err = new Error('employeeCode, name, cadre, and sectionId are required');
    err.status = 400;
    throw err;
  }
  const res = await db.query(
    `INSERT INTO employees (
       employee_code, name, cadre, section_id, default_shift, default_weekly_off_day, active
     ) VALUES ($1, $2, $3, $4, $5, $6, TRUE)
     RETURNING id, employee_code, name, cadre, section_id, active,
               default_shift, default_weekly_off_day`,
    [
      input.employeeCode,
      input.name,
      input.cadre,
      input.sectionId,
      input.defaultShift ?? null,
      input.defaultWeeklyOffDay ?? null,
    ]
  );
  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, 'employee.create', 'employee', $2, $3::jsonb)`,
    [actor.id, String(res.rows[0].id), JSON.stringify(input)]
  );
  return res.rows[0];
}

/**
 * @param {import('pg').Pool} db
 * @param {{ sectionId?: number, q?: string, limit?: number, offset?: number }} [filters]
 */
export async function listEmployees(db, filters = {}) {
  const values = [];
  const where = ['TRUE'];
  if (filters.sectionId != null) {
    values.push(filters.sectionId);
    where.push(`e.section_id = $${values.length}`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    where.push(
      `(e.name ILIKE $${values.length} OR e.employee_code ILIKE $${values.length})`
    );
  }
  const limit = Math.min(Number(filters.limit) || 200, 500);
  const offset = Number(filters.offset) || 0;
  values.push(limit, offset);
  const res = await db.query(
    `SELECT e.id, e.employee_code, e.name, e.cadre, e.section_id, e.active,
            e.default_shift, e.default_weekly_off_day,
            s.name AS section_name, d.name AS department_name
     FROM employees e
     JOIN sections s ON s.id = e.section_id
     JOIN departments d ON d.id = s.department_id
     WHERE ${where.join(' AND ')}
     ORDER BY e.employee_code ASC
     LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values
  );
  return res.rows;
}
