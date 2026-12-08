import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { createPool } from './db/pool.js';
import { createMailer } from './auth/mailer.js';
import { ensureBootstrapAdmin } from './auth/bootstrap.js';

const config = loadConfig(process.env);
const db = createPool(config.DATABASE_URL);
const mailer = createMailer(config);

await ensureBootstrapAdmin(db, config);

const app = createApp({ config, db, mailer });

app.listen(config.PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`API listening on port ${config.PORT}`);
});
