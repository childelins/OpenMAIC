import { PgAssetStore, ensureAssetSchema } from '@openmaic/storage/asset/pg';
import { PgDocumentStore, ensureDocumentSchema } from '@openmaic/storage/document/pg';
import { PgRuntimeStore, ensureSchema } from '@openmaic/storage/runtime/pg';
import {
  nodePostgresTransaction,
  type ConnectableQueryable,
} from '@openmaic/storage/server/reference';
import { Pool } from 'pg';

import { validateAppScene, validateAppStage } from '@/lib/document-store/validators';
import { lazyAssetByteStore } from '@/lib/persistence/asset-byte-store';
import { resolveAssetQuotaBytes } from '@/lib/persistence/asset-quota';
import { ensureOwnerMaterialSchema } from '@/lib/persistence/owner-materials';
import { ensureStageMetaSchema } from '@/lib/persistence/stage-meta';
import { ensureUsageRecordsSchema } from '@/lib/persistence/usage-records';
import { ensureGenerationQuotaSchema } from '@/lib/persistence/generation-quota-counter';
import { APP_RUNTIME_PAYLOAD_VALIDATORS } from '@/lib/runtime/payload-validators';

export type PersistencePoolFactory = (connectionString: string) => Pool;

export interface ServerPersistenceProvider {
  pool: Pool;
  runtimeStore: PgRuntimeStore;
  documentStore: PgDocumentStore;
  assetStore: PgAssetStore;
}

interface ProviderState {
  connectionString?: string;
  providerPromise?: Promise<ServerPersistenceProvider>;
}

const PROVIDER_STATE_KEY = Symbol.for('openmaic.persistence.provider');
const globalState = globalThis as typeof globalThis & {
  [key: symbol]: ProviderState | undefined;
};
const providerState = (globalState[PROVIDER_STATE_KEY] ??= {});

async function createServerPersistenceProvider(
  connectionString: string,
  poolFactory: PersistencePoolFactory,
): Promise<ServerPersistenceProvider> {
  // Resolved before anything is opened: a malformed ceiling is a configuration
  // mistake, and refusing it here costs no connection and no schema work.
  // Allocation is reachable by any caller this deployment admits, so the
  // store's own quota is what keeps it from growing without bound.
  const quotaBytes = resolveAssetQuotaBytes();
  const pool = poolFactory(connectionString);
  const queryable = pool as unknown as ConnectableQueryable;
  try {
    await ensureSchema(queryable);
    await ensureDocumentSchema(queryable);
    await ensureStageMetaSchema(queryable);
    await ensureOwnerMaterialSchema(queryable);
    await ensureAssetSchema(queryable);
    // Accounting tables. Installed with the rest of the bootstrap, which is also
    // how they are guaranteed to exist before any query: every accounting call
    // reaches the database through getOptionalServerQueryable(), and that goes
    // through this function first. A deployment without a database keeps the
    // file-backed backends instead (see getOptionalServerQueryable).
    await ensureUsageRecordsSchema(queryable);
    await ensureGenerationQuotaSchema(queryable);
    const withTransaction = nodePostgresTransaction(queryable);
    const byteStore = lazyAssetByteStore(process.env.ASSET_S3_BUCKET, queryable);
    return {
      pool,
      runtimeStore: new PgRuntimeStore(queryable, {
        withTransaction,
        payloadValidators: APP_RUNTIME_PAYLOAD_VALIDATORS,
      }),
      documentStore: new PgDocumentStore(queryable, {
        withTransaction,
        validateScene: validateAppScene,
        validateStage: validateAppStage,
      }),
      assetStore: new PgAssetStore(queryable, {
        withTransaction,
        byteStore,
        ...(quotaBytes === undefined ? {} : { quotaBytes }),
      }),
    };
  } catch (error) {
    await pool.end().catch(() => {});
    throw error;
  }
}

/** Shared server bootstrap used by both HTTP persistence and Pi composition. */
export function getServerPersistenceProvider(
  connectionString: string,
  poolFactory: PersistencePoolFactory = (value) => new Pool({ connectionString: value }),
): Promise<ServerPersistenceProvider> {
  if (providerState.providerPromise && providerState.connectionString === connectionString) {
    return providerState.providerPromise;
  }

  providerState.connectionString = connectionString;
  const initialization = createServerPersistenceProvider(connectionString, poolFactory).catch(
    (error) => {
      if (providerState.providerPromise === initialization) {
        providerState.providerPromise = undefined;
        providerState.connectionString = undefined;
      }
      throw error;
    },
  );
  providerState.providerPromise = initialization;
  return initialization;
}

/**
 * A queryable for stores that work from either backend, or undefined without a
 * database.
 *
 * The accounting layer (usage ledger, generation quota) has a file-backed
 * implementation and a database-backed one, and something has to choose. This is
 * that choice, in one place, so the two stores cannot disagree about whether a
 * database is configured.
 *
 * `undefined` is a supported answer, not a failure: this repository runs without
 * `DATABASE_URL` (no server persistence, no agent runtime, classic generation
 * writing to disk), and accounting is not a good reason to start refusing to
 * work.  Callers fall back to the file backend.
 *
 * Deliberately NOT a silent fallback in the other direction: when a database IS
 * configured, a failing query surfaces as an error rather than quietly reverting
 * to files. Half the usage in one store and half in the other is worse than a
 * visible failure, and it is the failure mode that would be hardest to notice.
 *
 * Typed as the pool's own interface rather than a narrower one, so this file
 * needs no import from a driver-specific module: it is on the provider-neutral
 * surface, and tests/providers/provider-neutrality-guard.test.ts counts vendor
 * tokens here. Widening the type instead would have bought a "pg" occurrence and
 * an allowlist edit for nothing.
 */
export async function getOptionalServerQueryable(): Promise<ConnectableQueryable | undefined> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) return undefined;
  const provider = await getServerPersistenceProvider(connectionString);
  return provider.pool as unknown as ConnectableQueryable;
}
