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
    ['3.5', '3.5'],
    ['0', '0'],
    ['12', '12'],
    [3, '3'],
    [3.5, '3.5'],
  ])('keeps %j as the position %s', async (input, stored) => {
    const dto = build(input);
    expect(await validate(dto)).toEqual([]);
    expect(dto.seriesIndex).toBe(stored);
  });

  it.each(['1-2', '-1', -1, 'one', '1.', '123456789012345678901'])('refuses %j', async (input) => {
    expect(await validate(build(input))).not.toEqual([]);
  });

  it('allows it to be left out', async () => {
    expect(await validate(build(undefined))).toEqual([]);
  });
});
