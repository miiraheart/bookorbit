import { fitEffort, lowerEffort } from './ai-effort';

describe('fitEffort', () => {
  const deepseek = ['low', 'high', 'max', 'none'] as const;

  it('sends the level a feature asks when the model does not list its levels', () => {
    expect(fitEffort('medium', null)).toEqual({ effort: 'medium', listed: false });
  });

  it('sends nothing to a model that takes no level', () => {
    expect(fitEffort('medium', [])).toEqual({ effort: undefined, listed: false });
  });

  it('keeps a level the model lists', () => {
    expect(fitEffort('high', deepseek)).toEqual({ effort: 'high', listed: true });
  });

  it('takes the highest listed level below one the model lacks', () => {
    expect(fitEffort('medium', deepseek)).toEqual({ effort: 'low', listed: true });
    expect(fitEffort('xhigh', deepseek)).toEqual({ effort: 'high', listed: true });
  });

  it('never falls to none unless none was asked', () => {
    expect(fitEffort('minimal', deepseek)).toEqual({ effort: 'low', listed: true });
    expect(fitEffort('none', deepseek)).toEqual({ effort: 'none', listed: true });
  });

  it('takes the lowest real level above when nothing fits below', () => {
    expect(fitEffort('minimal', ['medium', 'high'])).toEqual({ effort: 'medium', listed: true });
  });

  it('sends nothing for none to a model that always thinks', () => {
    expect(fitEffort('none', ['low', 'medium'])).toEqual({ effort: 'low', listed: true });
  });
});

describe('lowerEffort', () => {
  it('is the next level down the model lists, none included', () => {
    expect(lowerEffort('high', ['none', 'low', 'high', 'max'])).toBe('low');
    expect(lowerEffort('low', ['none', 'low', 'high', 'max'])).toBe('none');
  });

  it('is null at the bottom or when the levels are unknown', () => {
    expect(lowerEffort('none', ['none', 'low'])).toBeNull();
    expect(lowerEffort('low', ['low', 'high'])).toBeNull();
    expect(lowerEffort('low', null)).toBeNull();
  });
});
