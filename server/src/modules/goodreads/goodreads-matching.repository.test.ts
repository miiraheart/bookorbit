import { surname } from './goodreads-matching.repository';

describe('Goodreads author surname', () => {
  it('takes the last word of a name, accents and case folded', () => {
    expect(surname('Ursula K. Le Guin')).toBe('guin');
    expect(surname('Gabriel García Márquez')).toBe('marquez');
    expect(surname('')).toBeNull();
  });
});
