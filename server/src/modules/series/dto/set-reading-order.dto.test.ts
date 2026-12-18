import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { SetSeriesReadingOrderDto } from './set-reading-order.dto';

const build = (body: Record<string, unknown>) => plainToInstance(SetSeriesReadingOrderDto, body);

describe('SetSeriesReadingOrderDto', () => {
  it.each([
    { position: '0', readAfter: '10' },
    { position: '0', readAfter: 'first' },
    { position: '0', readAfter: null },
    { position: '3.5', readAfter: '3.10' },
  ])('takes %j', async (body) => {
    expect(await validate(build(body))).toEqual([]);
  });

  it.each([
    { position: '0' },
    { position: '1-2', readAfter: '3' },
    { position: '0', readAfter: 'last' },
    { position: '0', readAfter: 10 },
    { readAfter: '10' },
  ])('refuses %j', async (body) => {
    expect(await validate(build(body))).not.toEqual([]);
  });
});
