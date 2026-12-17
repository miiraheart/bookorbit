import { Logger } from '@nestjs/common';

import type { ResolvedAiConnection } from './ai-connection.service';
import { AiModelLevels } from './ai-model-levels.service';
import type { AiHttpResponse, AiHttpService } from './ai-network';

const DEEPSEEK = {
  id: 'deepseek/deepseek-v4.1-flash',
  supported_parameters: ['reasoning', 'reasoning_effort', 'response_format'],
  reasoning: { mandatory: false, supported_efforts: ['max', 'high', 'low', 'none'], default_effort: 'high' },
};
const PLAIN = { id: 'acme/plain', supported_parameters: ['response_format'] };
const UNKNOWN = { id: 'acme/unknown' };

function list(models: unknown[]): AiHttpResponse {
  return { status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: JSON.stringify({ data: models }), durationMs: 5 };
}

function connection(overrides: Partial<ResolvedAiConnection> = {}): ResolvedAiConnection & { id: number } {
  return {
    id: 2,
    name: 'Router',
    apiType: 'openai-chat',
    baseUrl: 'https://openrouter.ai/api/v1',
    key: 'sk-or-test-0000',
    headers: [],
    networkProfile: null,
    timeoutMs: 120_000,
    maxParallel: 8,
    requestsPerMinute: null,
    jsonSupport: 'schema',
    ...overrides,
  } as ResolvedAiConnection & { id: number };
}

function setup(responses: Array<AiHttpResponse | Error>) {
  let call = 0;
  const send = vi.fn(() => {
    const next = responses[Math.min(call++, responses.length - 1)]!;
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  let now = 1_000_000;
  const levels = new AiModelLevels({ send } as unknown as AiHttpService);
  levels.clock = () => now;
  return { levels, send, advance: (ms: number) => (now += ms) };
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

describe('AiModelLevels', () => {
  it('reads the levels a model lists, lowest first', async () => {
    const { levels } = setup([list([DEEPSEEK, PLAIN, UNKNOWN])]);
    await expect(levels.levelsFor(connection(), DEEPSEEK.id)).resolves.toEqual(['none', 'low', 'high', 'max']);
    await expect(levels.levelsFor(connection(), PLAIN.id)).resolves.toEqual([]);
    await expect(levels.levelsFor(connection(), UNKNOWN.id)).resolves.toBeNull();
    await expect(levels.levelsFor(connection(), 'acme/not-listed')).resolves.toBeNull();
  });

  it('reads the list once for requests that arrive together, and keeps it', async () => {
    const { levels, send } = setup([list([DEEPSEEK])]);
    await Promise.all(Array.from({ length: 12 }, () => levels.levelsFor(connection(), DEEPSEEK.id)));
    await levels.levelsFor(connection(), DEEPSEEK.id);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reads again after six hours, and for another connection or URL', async () => {
    const { levels, send, advance } = setup([list([DEEPSEEK])]);
    await levels.levelsFor(connection(), DEEPSEEK.id);
    await levels.levelsFor(connection({ id: 3 }), DEEPSEEK.id);
    await levels.levelsFor(connection({ baseUrl: 'https://openrouter.ai/api/v2' }), DEEPSEEK.id);
    expect(send).toHaveBeenCalledTimes(3);
    advance(6 * 60 * 60_000 + 1);
    await levels.levelsFor(connection(), DEEPSEEK.id);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('gives up on a list that hangs sooner than a request would', async () => {
    const { levels, send } = setup([list([DEEPSEEK])]);
    await levels.levelsFor(connection(), DEEPSEEK.id);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET' }), expect.objectContaining({ timeoutMs: 15_000 }));
  });

  it('keeps the last good list when a later read fails', async () => {
    const { levels, advance } = setup([list([DEEPSEEK]), new Error('socket hang up')]);
    await levels.levelsFor(connection(), DEEPSEEK.id);
    advance(6 * 60 * 60_000 + 1);
    await expect(levels.levelsFor(connection(), DEEPSEEK.id)).resolves.toEqual(['none', 'low', 'high', 'max']);
  });

  it('answers unknown when the list cannot be read, and tries again after ten minutes', async () => {
    const { levels, send, advance } = setup([{ status: 500, headers: new Headers(), text: 'down', durationMs: 5 }, list([DEEPSEEK])]);
    await expect(levels.levelsFor(connection(), DEEPSEEK.id)).resolves.toBeNull();
    await expect(levels.levelsFor(connection(), DEEPSEEK.id)).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    advance(10 * 60_000 + 1);
    await expect(levels.levelsFor(connection(), DEEPSEEK.id)).resolves.toEqual(['none', 'low', 'high', 'max']);
  });
});
