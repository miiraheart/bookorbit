import { moreAdvanced } from './book-completion-merge';

const row = (id: number, state: string, updatedAt: string) => ({ id, state: state as never, updated_at: new Date(updatedAt) });

describe('moreAdvanced', () => {
  it('prefers the row further along: ready, review, building, pairing, linking, waiting, then attention and failed', () => {
    const order = ['ready', 'review', 'building', 'pairing', 'linking', 'waiting', 'attention', 'failed'];
    for (let i = 0; i < order.length - 1; i += 1) {
      const ahead = row(1, order[i]!, '2026-12-01T00:00:00Z');
      const behind = row(2, order[i + 1]!, '2026-12-10T00:00:00Z');
      expect(moreAdvanced(ahead, behind)).toBe(ahead);
      expect(moreAdvanced(behind, ahead)).toBe(ahead);
    }
  });

  it('breaks a tie by the row touched last, then by the newer row', () => {
    const older = row(1, 'linking', '2026-12-01T00:00:00Z');
    const touched = row(2, 'linking', '2026-12-05T00:00:00Z');
    expect(moreAdvanced(older, touched)).toBe(touched);
    const twin = row(3, 'linking', '2026-12-05T00:00:00Z');
    expect(moreAdvanced(touched, twin)).toBe(twin);
  });
});
