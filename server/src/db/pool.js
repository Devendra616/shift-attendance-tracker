import pg from 'pg';

const { Pool } = pg;

/**
 * @param {string} connectionString
 * @returns {import('pg').Pool}
 */
export function createPool(connectionString) {
  return new Pool({ connectionString });
}
