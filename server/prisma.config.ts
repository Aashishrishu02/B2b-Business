import { createRequire } from 'node:module';
import { defineConfig } from 'prisma/config';
import { assertIsolatedQaDatabaseEnv } from './src/common/utils/qa-isolation.guard.js';

const require = createRequire(import.meta.url);

if (process.env.QA_ISOLATED_MODE === 'true') {
  assertIsolatedQaDatabaseEnv(process.env);
} else {
  const dotenv = require('dotenv');
  dotenv.config();
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '',
  },
});
