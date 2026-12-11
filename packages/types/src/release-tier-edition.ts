import type { ReleaseProfileMismatchFailure, ReleaseTier, ReleaseTierConditions, ReleaseTierInput } from "./book-request-profile";
import { languagesAgree } from "./language";
import { creditedReaders, firstWordFound, narratorIsCredited, publisherMatches, releaseProductionOf, type ReleaseProduction } from "./release-edition";

/**
 * The edition conditions of a tier: production, readers, abridgement, publisher and words.
 *
 * Unstated facts follow the rule of the file beside this one. A wish that names something positive
 * (a reader, a publisher, a production) needs the release to state it, because an unnamed reader is
 * not the one wished for. A wish that only excludes (a reader, abridged, a word) rejects only what
 * the release states, because most sources state nothing and excluding silence would exclude all.
 */
export function editionTierFailures(release: ReleaseTierInput, conditions: ReleaseTierConditions): ReleaseProfileMismatchFailure[] {
  const failures: ReleaseProfileMismatchFailure[] = [];
  const narrators = [...(release.narrators ?? [])];
  const production = release.production !== undefined ? release.production : releaseProductionOf({ narrators, publisher: release.publisher });

  if (conditions.production) {
    const wanted = conditions.production;
    const actual: ReleaseProduction | null = production ?? null;
    if (actual === null) failures.push({ code: "productionUnknown", expected: wanted });
    else if ((wanted === "dramatized" && actual !== "dramatized") || (wanted === "singleNarrator" && actual !== "single")) {
      failures.push({ code: "production", expected: wanted, actual });
    }
  }

  const wantedReaders = conditions.narrators?.filter((name) => name.trim() !== "") ?? [];
  if (wantedReaders.length > 0) {
    const readers = creditedReaders(narrators);
    if (readers.length === 0) failures.push({ code: "narratorUnknown", expected: wantedReaders });
    else if (!wantedReaders.some((name) => narratorIsCredited(name, readers))) {
      failures.push({ code: "narrator", expected: wantedReaders, actual: readers });
    }
  }

  const excluded = conditions.excludeNarrators?.find((name) => name.trim() !== "" && narratorIsCredited(name, narrators));
  if (excluded) failures.push({ code: "excludedNarrator", actual: excluded });

  if (conditions.unabridgedOnly === true && release.abridged === true) failures.push({ code: "abridged" });

  const publishers = conditions.publishers?.filter((name) => name.trim() !== "") ?? [];
  if (publishers.length > 0) {
    const publisher = release.publisher?.trim();
    if (!publisher) failures.push({ code: "publisherUnknown", expected: publishers });
    else if (!publishers.some((name) => publisherMatches(name, publisher))) failures.push({ code: "publisher", expected: publishers, actual: publisher });
  }

  const text = searchableText(release);
  const required = conditions.mustContain?.filter((word) => word.trim() !== "") ?? [];
  if (required.length > 0 && firstWordFound(text, required) === null) failures.push({ code: "missingWords", expected: required });

  const forbidden = conditions.mustNotContain ? firstWordFound(text, conditions.mustNotContain) : null;
  if (forbidden) failures.push({ code: "forbiddenWord", actual: forbidden });

  return failures;
}

/** Blocked words apply to every tier at once; a release holding one fits none of them. */
export function blockedWordFailures(release: ReleaseTierInput, blockedWords: readonly string[]): ReleaseProfileMismatchFailure[] {
  if (blockedWords.length === 0) return [];
  const blocked = firstWordFound(searchableText(release), blockedWords);
  return blocked ? [{ code: "blockedWord", actual: blocked }] : [];
}

function searchableText(release: ReleaseTierInput): string {
  return [release.title ?? "", ...(release.tags ?? [])].join(" ");
}

/** A copy already in the library, described by what its files and metadata say. */
export interface OwnedCopyFacts {
  formats: readonly string[];
  /** The best measured bitrate among its audio files. Null where none was measured. */
  bitrateKbps: number | null;
  narrators: readonly string[];
  publisher: string | null;
  language: string | null;
  title: string | null;
}

/**
 * The 1-based rank an owned copy reaches in a profile, or null where it fits no tier. Only edition
 * conditions apply: a copy on disk has no source, swarm, size limit or freeleech to judge, and a
 * stated format, bitrate, language, reader or publisher is all a better release could improve on.
 */
export function rankOwnedCopy(copy: OwnedCopyFacts, tiers: readonly ReleaseTier[]): number | null {
  const production = releaseProductionOf({ narrators: copy.narrators, publisher: copy.publisher, dramatized: dramatizedTitle(copy.title) });
  const input: ReleaseTierInput = {
    formats: copy.formats.map((format) => format.toLowerCase()),
    fileCount: null,
    audio: copy.bitrateKbps === null ? null : { bitrateKbps: copy.bitrateKbps, channels: null },
    language: copy.language,
    indexerId: 0,
    freeleech: false,
    vipOnly: false,
    seeders: null,
    sizeBytes: null,
    title: copy.title ?? "",
    narrators: copy.narrators,
    abridged: null,
    publisher: copy.publisher,
    production,
  };
  const index = tiers.findIndex((tier) => ownedCopyFits(input, tier.conditions));
  return index === -1 ? null : index + 1;
}

function dramatizedTitle(title: string | null): boolean {
  return !!title && /\(dramati[sz]ed adaptation\)|\bfull[\s-]+cast\b/i.test(title);
}

function ownedCopyFits(copy: ReleaseTierInput, conditions: ReleaseTierConditions): boolean {
  if (conditions.formats?.length && !copy.formats.some((format) => conditions.formats!.some((wanted) => wanted.toLowerCase() === format))) return false;
  if (conditions.minBitrateKbps !== undefined && copy.audio?.bitrateKbps != null && copy.audio.bitrateKbps < conditions.minBitrateKbps) return false;
  if (conditions.languages?.length && copy.language && !conditions.languages.some((language) => languagesAgree(language, copy.language!))) return false;
  const edition: ReleaseTierConditions = { ...conditions, mustContain: undefined, mustNotContain: undefined };
  return editionTierFailures(copy, edition).length === 0;
}
