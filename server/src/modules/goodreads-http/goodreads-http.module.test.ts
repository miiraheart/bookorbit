import { Inject, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { DiscoverPace } from './discover-pace';
import { GoodreadsHttpModule } from './goodreads-http.module';
import { GoodreadsPaceRepository } from './goodreads-pace.repository';

@Injectable()
class FirstCaller {
  constructor(@Inject(DiscoverPace) readonly pace: DiscoverPace) {}
}

@Injectable()
class SecondCaller {
  constructor(@Inject(DiscoverPace) readonly pace: DiscoverPace) {}
}

@Module({ imports: [GoodreadsHttpModule], providers: [FirstCaller], exports: [FirstCaller] })
class FirstModule {}

@Module({ imports: [GoodreadsHttpModule], providers: [SecondCaller], exports: [SecondCaller] })
class SecondModule {}

describe('GoodreadsHttpModule', () => {
  it('gives every module that imports it the same pace, so one pause stops every Goodreads caller', async () => {
    const extendPause = vi.fn(() => Promise.resolve());
    const module = await Test.createTestingModule({ imports: [FirstModule, SecondModule] })
      .overrideProvider(GoodreadsPaceRepository)
      .useValue({ pausedUntil: () => Promise.resolve(null), extendPause })
      .compile();
    const first = module.get(FirstCaller);
    const second = module.get(SecondCaller);
    expect(first.pace).toBe(second.pace);
    first.pace.pause(Date.now() + 60_000);
    expect(second.pace.isPaused(Date.now())).toBe(true);
    expect(extendPause).toHaveBeenCalledTimes(1);
    await module.close();
  });
});
