/**
 * spec-match-list-youtube-stream-badge TEST-007 (Spec-AC-07, D6): the fan list hook reads the stream
 * states through the anon-pinned client and is skipped entirely while the preview gate is off.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, cleanup } from '@testing-library/react';

const TENANT = '00000000-0000-4000-8000-000000000001';
const M1 = '11111111-1111-4111-8111-111111111111';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../lib/supabase', () => ({ supabase: { rpc } }));

import { useMatchStreamBadges } from '../useMatchStreamBadges';

const rows = [{ supabaseId: M1, status: 'scheduled', startedAt: null }];

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: [{ match_id: M1, started: false, ended: false }], error: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('TEST-007 fan useMatchStreamBadges', () => {
  it('gate on: one states read for the tenant, facts by supabase id', async () => {
    vi.stubEnv('PROD', false);
    const { result } = renderHook(() => useMatchStreamBadges(TENANT, rows));
    await waitFor(() => expect(result.current.get(M1)).toEqual({ started: false, ended: false }));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('public_match_youtube_stream_states', { p_tenant_id: TENANT, p_match_ids: [M1] });
  });

  it('gate off (production build without the opt-in): no read at all', async () => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_ENABLE_FAN_YOUTUBE_PREVIEW', '');
    const { result } = renderHook(() => useMatchStreamBadges(TENANT, rows));
    await new Promise((r) => setTimeout(r, 20));
    expect(rpc).not.toHaveBeenCalled();
    expect(result.current.size).toBe(0);
  });
});
