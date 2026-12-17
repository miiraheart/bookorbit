import { CUT_AT, PLANTED, PLANTED_GUIDE } from '../test-fixtures/planted-guide';
import { cutGuide, entityDetail, entityPage, guideOverview } from './companion-cut';

function leaks(value: unknown): string[] {
  const json = JSON.stringify(value);
  return PLANTED.filter((planted) => json.includes(planted));
}

describe('companion cut', () => {
  const cut = cutGuide(PLANTED_GUIDE, CUT_AT);

  it('sends nothing planted past the cut, on every view', () => {
    const overview = guideOverview(cut);
    const page = entityPage(cut, { sort: 'weight' });
    const details = page.items.map((item) => entityDetail(cut, item.id));
    expect(leaks(overview)).toEqual([]);
    expect(leaks(page)).toEqual([]);
    expect(leaks(details)).toEqual([]);
  });

  it('never sends raw keys, fix flags, quote counts or section hashes', () => {
    const page = entityPage(cut, { sort: 'name' });
    const json = JSON.stringify([guideOverview(cut), page, page.items.map((item) => entityDetail(cut, item.id))]);
    for (const field of ['"fixed"', '"count"', '"chars"', '"h"', '"key"', '"quotes"', '"q"']) expect(json).not.toContain(field);
    expect(json).not.toContain('greywater');
    expect(json).not.toContain('the-stranger');
  });

  it('names somebody by what the book has said so far', () => {
    const names = entityPage(cut, { sort: 'name' }).items.map((item) => item.name);
    expect(names).toEqual(['Arin', 'Greywater', 'the stranger', 'the wanderer']);
  });

  it('keeps a join apart until its place, then merges it', () => {
    const before = entityPage(cut, { sort: 'name' }).items.find((item) => item.name === 'the stranger');
    expect(before).toBeDefined();
    const after = cutGuide(PLANTED_GUIDE, 4);
    const names = entityPage(after, { sort: 'name' }).items.map((item) => item.name);
    expect(names).toContain('Zanthor');
    expect(names).not.toContain('the stranger');
  });

  it('titles sections only inside the cut', () => {
    expect(guideOverview(cut).sections).toEqual([{ s: 1, title: 'The Road North' }, { s: 2, title: 'A Fire at Night' }, { s: 3 }, { s: 4 }]);
  });

  it('shows ties stated inside the cut, from both sides', () => {
    const arin = entityPage(cut, { sort: 'name' }).items.find((item) => item.name === 'Arin')!;
    const detail = entityDetail(cut, arin.id)!;
    expect(detail.ties.map((tie) => [tie.type, tie.direction, tie.other.name])).toEqual([
      ['lives_at', 'out', 'Greywater'],
      ['friend_of', 'out', 'the wanderer'],
    ]);
    const place = entityDetail(cut, entityPage(cut, { sort: 'name' }).items.find((item) => item.name === 'Greywater')!.id)!;
    expect(place.ties.map((tie) => [tie.type, tie.direction, tie.other.name])).toEqual([['lives_at', 'in', 'Arin']]);
  });

  it('gives the newest line and profile inside the cut, with the history before it', () => {
    const arin = entityPage(cut, { sort: 'name' }).items.find((item) => item.name === 'Arin')!;
    const detail = entityDetail(cut, arin.id)!;
    expect(detail.line).toBe('A farm boy leaving home');
    expect(detail.profile).toBe('A farm boy who left home with the wanderer.');
    expect(detail.history).toEqual([{ s: 2, text: 'A farm boy who left home with the wanderer.' }]);
    expect(detail.appearances).toEqual([1, 2]);
  });

  it('answers an unmet id like an unknown one', () => {
    const whole = cutGuide(PLANTED_GUIDE, Number.POSITIVE_INFINITY);
    const mirelle = entityPage(whole, { sort: 'name' }).items.find((item) => item.name === 'Mirelle')!;
    expect(entityDetail(cut, mirelle.id)).toBeNull();
    expect(entityDetail(cut, 'not-an-id')).toBeNull();
  });

  it('opens the whole book at whole, and nothing at none', () => {
    const whole = guideOverview(cutGuide(PLANTED_GUIDE, Number.POSITIVE_INFINITY));
    expect(whole.summaries).toHaveLength(4);
    expect(whole.sections.every((section) => section.title)).toBe(true);
    const none = guideOverview(cutGuide(PLANTED_GUIDE, -1));
    expect(none.summaries).toEqual([]);
    expect(none.mattered).toEqual([]);
    expect(none.kinds).toEqual({});
    expect(entityPage(cutGuide(PLANTED_GUIDE, -1), { sort: 'weight' }).total).toBe(0);
  });

  it('pages with a stable cursor and filters by kind', () => {
    const first = entityPage(cut, { sort: 'name', limit: 2 });
    expect(first.items.map((item) => item.name)).toEqual(['Arin', 'Greywater']);
    expect(first.total).toBe(4);
    const second = entityPage(cut, { sort: 'name', limit: 2, cursor: first.nextCursor! });
    expect(second.items.map((item) => item.name)).toEqual(['the stranger', 'the wanderer']);
    expect(second.nextCursor).toBeNull();
    expect(entityPage(cut, { sort: 'weight', kind: 'place' }).items.map((item) => item.name)).toEqual(['Greywater']);
  });

  it('lists the most present people first', () => {
    expect(guideOverview(cut).mattered.map((person) => person.name)).toEqual(['Arin', 'the wanderer', 'the stranger']);
  });
});
