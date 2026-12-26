import { ApiKeyRepository, type NewApiKey } from './api-key.repository';

function setup(owner: { id: number; isSuperuser: boolean }) {
  const ownerLock = { from: () => ({ where: () => ({ for: vi.fn().mockResolvedValue([owner]) }) }) };
  const activeCount = { from: () => ({ where: vi.fn().mockResolvedValue([{ active: 0 }]) }) };
  const insert = vi.fn().mockReturnValue({ values: () => ({ returning: vi.fn().mockResolvedValue([{ id: 40 }]) }) });
  const tx = { select: vi.fn().mockReturnValueOnce(ownerLock).mockReturnValueOnce(activeCount), insert };
  const db = { transaction: (work: (tx: unknown) => unknown) => work(tx) };
  return { repo: new ApiKeyRepository(db as never), insert };
}

const row = { userId: 5, name: 'key' } as NewApiKey;

describe('ApiKeyRepository.insert', () => {
  it('stores nothing when a manager issues a key for an owner who is an administrator by then', async () => {
    const { repo, insert } = setup({ id: 5, isSuperuser: true });
    await expect(repo.insert(row, null, 25, undefined, false)).resolves.toEqual({ status: 'owner_is_administrator' });
    expect(insert).not.toHaveBeenCalled();
  });

  it.each([
    ['an administrator issues it', true, true],
    ['the administrator makes it', true, undefined],
    ['the owner is no administrator', false, false],
  ])('stores the key when %s', async (_case, isSuperuser, mayBeAdministrator) => {
    const { repo } = setup({ id: 5, isSuperuser });
    await expect(repo.insert(row, null, 25, undefined, mayBeAdministrator)).resolves.toEqual({ status: 'created', id: 40 });
  });
});
