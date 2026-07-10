import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCompleteEmergencePartitionUrl,
  clearCompleteEmergencePartitionCache,
  CompleteEmergencePartitionError,
  loadCompleteEmergencePartition,
  normalizeCompleteEmergenceRow,
  parseNestedField
} from './loadCompleteEmergencePartition';

const samplePartition = {
  department: '17',
  year: 2023,
  targets: {
    '632K': {
      target_pcs: '632K',
      present: false,
      density_hidalgo: 0.52,
      density_cosine: 0.49,
      opportunity_rank_hidalgo: 84,
      opportunity_rank_cosine: 91,
      predicted_entry: false,
      prediction_probability: null,
      top_present_contributors: [{ source_pcs: 'A', hidalgo: 0.8 }],
      best_missing_bridges: [{ bridge_pcs: 'B', bridge_density: 0.5, bridge_rank: 7 }],
      local_explanation: { rank: 84 },
      indicators: { coverage: 1 }
    }
  }
};

describe('loadCompleteEmergencePartition', () => {
  beforeEach(() => {
    clearCompleteEmergencePartitionCache();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => samplePartition
    })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds the local JSON URL for a department-year partition', () => {
    expect(buildCompleteEmergencePartitionUrl('17', 2023, '/data/occupation-space/emergence_paths_complete/')).toBe(
      '/data/occupation-space/emergence_paths_complete/by-department-year/17/2023.json'
    );
  });

  it('caches repeated calls for the same department-year, including in-flight requests', async () => {
    const first = loadCompleteEmergencePartition('17', 2023);
    const second = loadCompleteEmergencePartition('17', 2023);

    expect(first).toBe(second);

    const partition = await first;
    const third = await loadCompleteEmergencePartition('17', 2023);

    expect(partition).toBe(third);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('normalizes loaded targets by PCS', async () => {
    const partition = await loadCompleteEmergencePartition('17', 2023);

    expect(partition.targets['632K']).toMatchObject({
      target_pcs: '632K',
      density_hidalgo: 0.52,
      opportunity_rank_hidalgo: 84,
      local_explanation: { rank: 84 },
      indicators: { coverage: 1 }
    });
    expect(partition.targets['632K'].top_present_contributors?.[0]).toMatchObject({ pcs: 'A', relatedness: 0.8 });
    expect(partition.targets['632K'].best_missing_bridges?.[0]).toMatchObject({
      pcs: 'B',
      local_density: 0.5,
      opportunity_rank: 7
    });
  });

  it('returns safe fallback values when nested JSON parsing fails', () => {
    expect(parseNestedField('{bad json', [], 'top_present_contributors')).toEqual([]);

    const row = normalizeCompleteEmergenceRow({
      target_pcs: 'X',
      top_present_contributors: '{bad json',
      best_missing_bridges: '',
      local_explanation: '{bad json',
      indicators: null
    });

    expect(row?.top_present_contributors).toEqual([]);
    expect(row?.best_missing_bridges).toEqual([]);
    expect(row?.local_explanation).toEqual({});
    expect(row?.indicators).toEqual({});
  });

  it('throws a typed error when the local partition is missing', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({})
    } as Response);

    await expect(loadCompleteEmergencePartition('ZZ', 1900)).rejects.toMatchObject({
      name: 'CompleteEmergencePartitionError',
      reason: 'missing'
    } satisfies Partial<CompleteEmergencePartitionError>);
  });
});
