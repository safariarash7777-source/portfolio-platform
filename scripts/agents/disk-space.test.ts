import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDiskSpace } from './disk-space';

const gibibyte = 1024 ** 3;
test('checks space available to services, excluding reserved blocks', () => {
  const pick = (blocks: number, bfree: number, bavail: number) =>
    checkDiskSpace(() => ({ blocks, bfree, bavail, bsize: gibibyte })).state;
  assert.equal(pick(40, 4, 2), 'failed');
  assert.equal(pick(8, 2, 1), 'failed');
  assert.equal(pick(21, 3, 2), 'ok');
  assert.equal(pick(20, 2, 3), 'unknown');
  assert.equal(pick(0, 0, 0), 'unknown');
  assert.equal(checkDiskSpace(() => { throw new Error('unavailable'); }).state, 'unknown');
});
