import { describe, expect, it } from 'vitest';
import { loadEnvFileOutsideProduction } from './bootstrap.js';

describe('loadEnvFileOutsideProduction', () => {
  it.each([{}, { NODE_ENV: 'development' }, { NODE_ENV: 'test' }])(
    'loads .env when NODE_ENV is %j',
    (env) => {
      let loaded = 0;

      loadEnvFileOutsideProduction(env, () => void (loaded += 1));
      expect(loaded).toBe(1);
    },
  );

  it('never loads .env when NODE_ENV is production', () => {
    let loaded = 0;

    loadEnvFileOutsideProduction({ NODE_ENV: 'production' }, () => void (loaded += 1));
    expect(loaded).toBe(0);
  });
});
