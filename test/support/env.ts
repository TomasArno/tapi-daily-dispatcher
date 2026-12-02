import { loadEnvFileIfPresent } from '../../src/infrastructure/config/index.js';

// Local machines keep their ports in a git-ignored .env; CI sets real variables, which win.
loadEnvFileIfPresent();
