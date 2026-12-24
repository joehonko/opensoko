import { expect, it } from 'vitest';
import { curate } from '../src/generator/curate';
import { generate } from '../src/generator/generate';

it('curate can pick a single level', () => {
  const picks = curate(generate(1, 300), 1);
  expect(picks).toHaveLength(1);
  expect(picks[0]).toBeDefined();
});
