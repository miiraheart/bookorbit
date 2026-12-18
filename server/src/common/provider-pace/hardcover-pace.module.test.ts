import { Inject, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { AuthorWorksModule } from '../../modules/author-works/author-works.module';
import { MetadataFetchModule } from '../../modules/metadata-fetch/metadata-fetch.module';
import { SeriesCatalogModule } from '../../modules/series-catalog/series-catalog.module';
import { HardcoverPace } from './hardcover-pace';
import { HardcoverPaceModule } from './hardcover-pace.module';

@Injectable()
class MetadataCaller {
  constructor(@Inject(HardcoverPace) readonly pace: HardcoverPace) {}
}

@Injectable()
class AuthorWorksCaller {
  constructor(@Inject(HardcoverPace) readonly pace: HardcoverPace) {}
}

@Module({ imports: [HardcoverPaceModule], providers: [MetadataCaller], exports: [MetadataCaller] })
class FirstModule {}

@Module({ imports: [HardcoverPaceModule], providers: [AuthorWorksCaller], exports: [AuthorWorksCaller] })
class SecondModule {}

function importsOf(module: object): unknown[] {
  return (Reflect.getMetadata('imports', module) as unknown[] | undefined) ?? [];
}

describe('HardcoverPaceModule', () => {
  it('gives every module that imports it the same pace, so one limit covers every caller of the shared key', async () => {
    const module = await Test.createTestingModule({ imports: [FirstModule, SecondModule] }).compile();
    expect(module.get(MetadataCaller).pace).toBe(module.get(AuthorWorksCaller).pace);
    await module.close();
  });

  it('is imported by every module whose clients use the shared key, instead of each providing its own pace', () => {
    for (const owner of [MetadataFetchModule, AuthorWorksModule, SeriesCatalogModule]) {
      expect(importsOf(owner)).toContain(HardcoverPaceModule);
      expect(Reflect.getMetadata('providers', owner) as unknown[]).not.toContain(HardcoverPace);
    }
  });
});
