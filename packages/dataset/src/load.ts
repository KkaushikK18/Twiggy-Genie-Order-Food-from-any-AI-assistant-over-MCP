import { resolve } from 'node:path';
import { REPO_ROOT, loadEnv } from '@twiggy/db';
import type { CanonicalDataset } from './canonical.js';
import { loadOfficialDataset } from './adapters/official.js';

export const SUPPORTED_SOURCES = ['official'] as const;

/**
 * Loads the dataset selected by DATASET_SOURCE. Unknown sources and missing
 * files are hard errors: there is no silent fallback.
 */
export function loadConfiguredDataset(): CanonicalDataset {
  loadEnv();
  const source = process.env.DATASET_SOURCE ?? 'official';
  if (source === 'official') {
    const dir = resolve(REPO_ROOT, process.env.OFFICIAL_DATASET_DIR ?? 'twiggy_genie_v1');
    return loadOfficialDataset({ dir });
  }
  throw new Error(`Unsupported DATASET_SOURCE="${source}". Supported: ${SUPPORTED_SOURCES.join(', ')}`);
}

export function officialDatasetDir(): string {
  loadEnv();
  return resolve(REPO_ROOT, process.env.OFFICIAL_DATASET_DIR ?? 'twiggy_genie_v1');
}
