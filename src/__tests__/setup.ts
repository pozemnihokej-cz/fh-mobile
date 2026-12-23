// PRD-055: register the jest-dom matchers via an explicit expect.extend. The
// `@testing-library/jest-dom/vitest` side-effect entry does NOT take effect in
// this project's vitest setup (its internal `import { expect } from 'vitest'`
// binds a different expect instance, so toBeInTheDocument stays "Invalid Chai
// property"). The manual extend below is the reliable form and fixes every
// component test that uses jest-dom matchers (incl. the pre-existing routing.test).
import net from 'node:net';
import { expect, afterAll, afterEach } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, configure as configureTestingLibrary } from '@testing-library/react';
import { installNetworkGuard } from '@fh/config/src/testing/network-guard';

// A unit test never reaches the network. First, so that its check runs after every other afterEach hook (Vitest runs
// them in reverse order).
installNetworkGuard({ net, afterEach, afterAll });

expect.extend(jestDomMatchers);

// PRD-055: this project's vitest config does not enable `globals`, so
// @testing-library/react's automatic afterEach cleanup is NOT registered and
// the jsdom document accumulates mounts across tests ("Found multiple
// elements"). Register cleanup explicitly for every test file.
afterEach(() => cleanup());

// Give the worker one turn of the event loop after every test. A file of purely synchronous tests otherwise runs from
// its first test to its last without one, and Vitest's own call to the main process ("onTaskUpdate", 60 s limit) cannot
// receive its answer: on a slow CI runner the limit passed and the run went red with every test green
// (spec-stable-ci-tests D4). Bound here, before any test can fake timers.
const realSetImmediate = globalThis.setImmediate;
afterEach(() => new Promise<void>((resolve) => { realSetImmediate(() => resolve()); }));

// CI only (ISSUE-354): on the shared CI runner a render can take longer than Testing Library's
// default 1 s for findBy* / waitFor, so those wait up to 5 s there; locally they keep 1 s.
if (process.env.CI) configureTestingLibrary({ asyncUtilTimeout: 5_000 });

import { initI18n } from '@fh/i18n';

// CHANGE-055: i18n must be initialized before any component that calls
// useTranslation() is rendered in tests (NotFoundPage, TenantPickerPage).
// Failing to do so makes `t('mobile.routing.notFound.title')` return the
// raw key — which would coincidentally satisfy our string-match assertions
// (rendered text equals the key), masking real-world breakage. Init once.
void initI18n();
