import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import * as dtos from './index';

describe('book dock coverUrl', () => {
  const Dto = Object.values(dtos).find((value) => typeof value === 'function' && value.name.includes('Metadata')) as new () => object;

  async function accepts(coverUrl: unknown): Promise<boolean> {
    const errors = await validate(plainToInstance(Dto, { coverUrl }));
    return errors.every((error) => error.property !== 'coverUrl');
  }

  it('takes web addresses only', async () => {
    await expect(accepts('https://img.example/a b_(1).jpg')).resolves.toBe(true);
    await expect(accepts('http://shelf:8080/cover.jpg')).resolves.toBe(true);
    await expect(accepts(undefined)).resolves.toBe(true);
    await expect(accepts('file:///etc/hosts')).resolves.toBe(false);
    await expect(accepts('/cover.jpg')).resolves.toBe(false);
  });
});
