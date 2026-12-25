import { describe, expect, it } from 'vitest';
import { codeFromHash, parseCode } from '../src/generator/code';

describe('codeFromHash', () => {
  it('reads the code from a shared link', () => {
    expect(codeFromHash('#p=2h1a2b3c')).toBe('2h1a2b3c');
    expect(codeFromHash('#p=v2%2Ehard%2E482913')).toBe('v2.hard.482913');
  });

  it('returns null when the hash is not a puzzle link', () => {
    for (const hash of ['', '#', '#p=', '#other']) expect(codeFromHash(hash)).toBeNull();
  });

  it('survives malformed percent-escapes', () => {
    expect(codeFromHash('#p=%E0%A4%A')).toBe('%E0%A4%A');
    expect(parseCode(codeFromHash('#p=%')!)).toBeNull();
  });
});
