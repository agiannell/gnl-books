import { describe, expect, it } from 'vitest';
import stack from '../../../infra/lib/gnl-books-stack.ts?raw';
import { COVER_ORIGIN } from '../src/coverAddress.ts';

function remoteImageSources(stackSource: string): string[] {
  const directive = /^\s*"img-src ([^"]*)",?$/m.exec(stackSource);
  if (!directive) throw new Error('no img-src line found in the stack’s content security policy');
  return directive[1]!.split(' ').filter((source) => source !== "'self'" && source !== 'data:');
}

describe('the content security policy’s image sources', () => {
  it('allow the origin covers are shown from, and no other remote one', () => {
    expect(remoteImageSources(stack)).toEqual([COVER_ORIGIN]);
  });

  it('are not taken from a comment that mentions img-src', () => {
    expect(() => remoteImageSources('    // - img-src: Hardcover serves book covers.')).toThrow('no img-src line');
  });
});
