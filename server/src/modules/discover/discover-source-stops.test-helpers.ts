import { vi } from 'vitest';
import type { DiscoverStoppable } from '@bookorbit/types';

import type { DiscoverSourceStop } from '../../db/schema';
import type { JobChangesService } from '../jobs/job-changes.service';
import { DiscoverPace } from './discover-pace';
import { DiscoverSourceStops } from './discover-source-stops';
import type { DiscoverSourceStopsRepository, NewDiscoverSourceStop } from './discover-source-stops.repository';

/** The stops a test's passes write, kept in memory as the table would keep them, with the real service on top. */
export function fakeStops(pace: DiscoverPace = new DiscoverPace()) {
  const rows: DiscoverSourceStop[] = [];
  const repo = {
    insert: (stop: NewDiscoverSourceStop) => {
      const row = { id: rows.length + 1, detail: null, runId: null, stoppedAt: new Date(), ...stop } as DiscoverSourceStop;
      rows.push(row);
      return Promise.resolve(row);
    },
    active: (now: Date) => {
      const latest = new Map<DiscoverStoppable, DiscoverSourceStop>();
      for (const row of rows) {
        if (row.until <= now) continue;
        const held = latest.get(row.source);
        if (!held || row.until > held.until) latest.set(row.source, row);
      }
      return Promise.resolve([...latest.values()]);
    },
  };
  const changes = { notify: vi.fn() };
  const stops = new DiscoverSourceStops(repo as unknown as DiscoverSourceStopsRepository, changes as unknown as JobChangesService, pace);
  /** The newest stop written for a source, whether it still runs or not. */
  const latest = (source: DiscoverStoppable) => [...rows].reverse().find((row) => row.source === source);
  return { stops, repo, rows, changes, latest, pace };
}
