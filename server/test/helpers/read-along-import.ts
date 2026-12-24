import type { JobChangesService } from '../../src/modules/jobs/job-changes.service';
import { ReadAlongIndexRunsRepository } from '../../src/modules/read-along-index/read-along-index-runs.repository';
import { ReadAlongIndexService } from '../../src/modules/read-along-index/read-along-index.service';
import { ReadAlongPairsStorage } from '../../src/modules/read-aloud-pairs/read-along-pairs.storage';

const quietChanges = { notify: () => undefined } as unknown as JobChangesService;

/** The read-along index job over a real database, as the server builds it, with the Jobs page updates left out. */
export function readAlongIndexJob(db: unknown): {
  service: ReadAlongIndexService;
  runs: ReadAlongIndexRunsRepository;
  storage: ReadAlongPairsStorage;
} {
  const runs = new ReadAlongIndexRunsRepository(db as never);
  const storage = new ReadAlongPairsStorage(db as never);
  return { service: new ReadAlongIndexService(runs, storage, quietChanges), runs, storage };
}

/** Moves the old pairs row into the tables the way a server does at its first boot: through the index job. */
export async function importReadAlongPairs(db: unknown): Promise<ReadAlongPairsStorage> {
  const { service, storage } = readAlongIndexJob(db);
  if (!(await storage.isImported())) {
    await service.request('boot', null);
    await service.kick();
  }
  if (!(await storage.isImported())) throw new Error('the read-along index run did not complete the import');
  return storage;
}
