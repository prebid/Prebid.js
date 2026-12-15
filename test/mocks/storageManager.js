import { canSetCookie, enableStorage } from '../../src/storageManager.ts';

// specs run before pbjs.processQueue(), which is what enables storage outside of tests
enableStorage();

beforeEach(() => {
  canSetCookie.clear();
});
