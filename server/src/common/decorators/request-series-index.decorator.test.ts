import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { BulkRequestItemDto } from '../../modules/book-complete/dto/create-bulk-request.dto';
import { CreateBookRequestDto } from '../../modules/book-request/dto/create-book-request.dto';

const dtos = [
  ['CreateBookRequestDto', (seriesIndex: unknown) => plainToInstance(CreateBookRequestDto, { title: 'A book', mediaKind: 'ebook', seriesIndex })],
  ['BulkRequestItemDto', (seriesIndex: unknown) => plainToInstance(BulkRequestItemDto, { key: 'k', title: 'A book', seriesIndex })],
] as const;

describe.each(dtos)('%s seriesIndex', (_name, build) => {
  it.each([
    [3.5, '3.5'],
    [3, '3'],
    [0, '0'],
    ['3.5', '3.5'],
    ['3.10', '3.10'],
    ['02', '02'],
  ])('keeps %j as the position %j, a label sent as text exactly as written', async (input, stored) => {
    const dto = build(input);
    expect(await validate(dto)).toEqual([]);
    expect(dto.seriesIndex).toBe(stored);
  });

  it.each(['1-2', '-1', -1, 'one', '1.', 1e21, Number.NaN, true])('refuses %j', async (input) => {
    expect(await validate(build(input))).not.toEqual([]);
  });

  it('allows it to be left out', async () => {
    expect(await validate(build(undefined))).toEqual([]);
  });
});
