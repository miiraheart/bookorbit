import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { SeriesUnnumberedQueryDto } from './series-index-suggestions.dto';

describe('SeriesUnnumberedQueryDto', () => {
  it.each([{}, { offset: '0' }, { offset: '200' }])('takes %j', async (query) => {
    expect(await validate(plainToInstance(SeriesUnnumberedQueryDto, query))).toEqual([]);
  });

  it.each([{ offset: '-1' }, { offset: 'next' }, { offset: '1.5' }])('refuses %j', async (query) => {
    expect(await validate(plainToInstance(SeriesUnnumberedQueryDto, query))).not.toEqual([]);
  });
});
