import { loadConfig } from './config.js';
import { createApp } from './app.js';

const config = loadConfig(process.env);
const app = createApp({ config });

app.listen(config.PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`API listening on port ${config.PORT}`);
});
