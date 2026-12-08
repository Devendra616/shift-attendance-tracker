/**
 * @param {import('pg').Pool | import('pg').PoolClient} db
 * @param {object[]} rows
 */
export async function previewRoster(db, rows) {
  const existing = await db.query(
    `SELECT e.employee_code, e.name, e.cadre, e.default_shift, e.default_weekly_off_day,
            e.active, d.name AS department, s.name AS section
     FROM employees e
     JOIN sections s ON s.id = e.section_id
     JOIN departments d ON d.id = s.department_id`
  );
  /** @type {Map<string, object>} */
  const byCode = new Map(existing.rows.map((r) => [r.employee_code, r]));

  /** @type {object[]} */
  const toCreate = [];
  /** @type {object[]} */
  const changes = [];
  let unchanged = 0;

  for (const row of rows) {
    const current = byCode.get(row.employeeCode);
    if (!current) {
      toCreate.push(row);
      continue;
    }

    /** @type {object[]} */
    const rowChanges = [];
    const compare = (field, from, to) => {
      const a = from ?? null;
      const b = to ?? null;
      if (String(a) !== String(b)) {
        rowChanges.push({ employeeCode: row.employeeCode, field, from: a, to: b });
      }
    };

    compare('name', current.name, row.name);
    compare('cadre', current.cadre, row.cadre);
    compare('department', current.department, row.department);
    compare('section', current.section, row.section);
    compare('defaultShift', current.default_shift, row.defaultShift);
    compare('defaultWeeklyOffDay', current.default_weekly_off_day, row.defaultWeeklyOffDay);

    if (rowChanges.length === 0) unchanged += 1;
    else changes.push(...rowChanges);
  }

  return { toCreate, changes, unchanged };
}

/**
 * @param {import('pg').Pool} db
 * @param {object[]} rows
 * @param {number} actorId
 */
export async function commitRoster(db, rows, actorId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const preview = await previewRoster(client, rows);

    /** @type {Map<string, number>} */
    const deptCache = new Map();
    /** @type {Map<string, number>} */
    const sectionCache = new Map();

    async function ensureDepartment(name) {
      if (deptCache.has(name)) return /** @type {number} */ (deptCache.get(name));
      const found = await client.query(`SELECT id FROM departments WHERE name = $1`, [name]);
      if (found.rows[0]) {
        deptCache.set(name, found.rows[0].id);
        return found.rows[0].id;
      }
      const created = await client.query(
        `INSERT INTO departments (name) VALUES ($1) RETURNING id`,
        [name]
      );
      deptCache.set(name, created.rows[0].id);
      return created.rows[0].id;
    }

    async function ensureSection(departmentId, name) {
      const key = `${departmentId}::${name}`;
      if (sectionCache.has(key)) return /** @type {number} */ (sectionCache.get(key));
      const found = await client.query(
        `SELECT id FROM sections WHERE department_id = $1 AND name = $2`,
        [departmentId, name]
      );
      if (found.rows[0]) {
        sectionCache.set(key, found.rows[0].id);
        return found.rows[0].id;
      }
      const created = await client.query(
        `INSERT INTO sections (department_id, name) VALUES ($1, $2) RETURNING id`,
        [departmentId, name]
      );
      sectionCache.set(key, created.rows[0].id);
      return created.rows[0].id;
    }

    let created = 0;
    let updated = 0;

    for (const row of rows) {
      const departmentId = await ensureDepartment(row.department);
      const sectionId = await ensureSection(departmentId, row.section);
      const existing = await client.query(
        `SELECT id FROM employees WHERE employee_code = $1`,
        [row.employeeCode]
      );

      if (!existing.rows[0]) {
        await client.query(
          `INSERT INTO employees (
             employee_code, name, cadre, section_id, default_shift, default_weekly_off_day, active
           ) VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
          [
            row.employeeCode,
            row.name,
            row.cadre,
            sectionId,
            row.defaultShift,
            row.defaultWeeklyOffDay,
          ]
        );
        created += 1;
      } else {
        const result = await client.query(
          `UPDATE employees SET
             name = $2,
             cadre = $3,
             section_id = $4,
             default_shift = $5,
             default_weekly_off_day = $6
           WHERE employee_code = $1
             AND (
               name IS DISTINCT FROM $2 OR
               cadre IS DISTINCT FROM $3 OR
               section_id IS DISTINCT FROM $4 OR
               default_shift IS DISTINCT FROM $5 OR
               default_weekly_off_day IS DISTINCT FROM $6
             )`,
          [
            row.employeeCode,
            row.name,
            row.cadre,
            sectionId,
            row.defaultShift,
            row.defaultWeeklyOffDay,
          ]
        );
        if (result.rowCount > 0) updated += 1;
      }
    }

    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
       VALUES ($1, 'roster.commit', 'roster', null, $2::jsonb)`,
      [
        actorId,
        JSON.stringify({
          created,
          updated,
          changeCount: preview.changes.length,
          changes: preview.changes,
        }),
      ]
    );

    await client.query('COMMIT');
    return { created, updated };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
