// @vitest-environment jsdom
/**
 * spec-unit-tests-no-network: this package's setup file installs the network guard. Every case swallows the error, as
 * components do, and `it.fails` demands that the test turns red all the same: remove the guard or its `afterEach` check
 * from the setup file and these cases fail. The guard itself is tested in packages/config/src/testing.
 */
import { it } from 'vitest';

// Never resolves, should the guard be missing.
const HOST = 'network-guard-check.invalid';

it.fails('fetch', async () => {
  await fetch(`http://${HOST}/api/x`).catch(() => undefined);
});

it.fails('WebSocket', () => {
  try { new WebSocket(`ws://${HOST}/realtime`); } catch { /* swallowed */ }
});

it.fails('XMLHttpRequest', () => {
  const request = new XMLHttpRequest();
  request.open('GET', `http://${HOST}/api/x`);
  try { request.send(); } catch { /* swallowed */ }
});
