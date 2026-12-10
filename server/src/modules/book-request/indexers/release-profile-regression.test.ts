import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import type { BookRequestMediaKind, ReleaseTier } from '@bookorbit/types';

import type { ReleaseCandidate } from './indexer-adapter';
import { rejectRelease, scoreRelease, toReleaseItem, type ScoringRequest } from './release-scoring';

interface RegressionCase {
  medium: BookRequestMediaKind;
  candidate: ReleaseCandidate;
  expected: { rejected: string | null; score: number; tier: number | null; tierName: string | null; mismatchTier: number | null };
}

interface RegressionFixture {
  profiles: Record<BookRequestMediaKind, ReleaseTier[]>;
  requests: Record<BookRequestMediaKind, Omit<ScoringRequest, 'tiers'>>;
  cases: RegressionCase[];
}

const fixture = JSON.parse(readFileSync(join(__dirname, 'test-fixtures', 'release-profile-regression.json'), 'utf8')) as RegressionFixture;

function run(entry: RegressionCase, blockedWords: string[] = []) {
  const request: ScoringRequest = { ...fixture.requests[entry.medium], tiers: fixture.profiles[entry.medium], blockedWords };
  const item = toReleaseItem(scoreRelease(entry.candidate, request), 'Source', request);
  return {
    rejected: rejectRelease(entry.candidate, request),
    score: item.score,
    tier: item.tier,
    tierName: item.tierName,
    mismatchTier: item.profileMismatch?.tier ?? null,
  };
}

describe('the live release profiles after the edition conditions', () => {
  it('holds every case the fixture recorded', () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(19);
    expect(fixture.profiles.audiobook.map((tier) => tier.name)).toEqual(['M4B', 'MP3 / M4A']);
    expect(fixture.profiles.ebook.map((tier) => tier.name)).toEqual(['EPUB']);
  });

  it.each(fixture.cases.map((entry) => [entry.candidate.guid, entry] as const))(
    'gives %s the same tier, score and rejection as before',
    (_guid, entry) => {
      expect(run(entry)).toEqual(entry.expected);
    },
  );

  it('changes nothing while no blocked word is set, and keeps a blocked release out of every tier once one is', () => {
    const studyGuide = fixture.cases.find((entry) => entry.candidate.guid === '7:xyz')!;
    expect(run(studyGuide, []).tier).toBe(0);
    const blocked = run(studyGuide, ['study guide']);
    expect(blocked.tier).toBeNull();
    expect(blocked.score).toBe(studyGuide.expected.score);
  });
});
