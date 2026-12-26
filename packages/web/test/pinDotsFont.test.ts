import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fontUrl from '../src/pin-dots.ttf?inline';

const bytes = Uint8Array.from(atob(fontUrl.slice(fontUrl.indexOf(',') + 1)), (char) => char.charCodeAt(0));
const font = new DataView(bytes.buffer);

function tableOffset(tag: string): number {
  for (let entry = 12; entry < 12 + 16 * font.getUint16(4); entry += 16) {
    if (String.fromCharCode(...bytes.subarray(entry, entry + 4)) === tag) return font.getUint32(entry + 8);
  }
  throw new Error(`the font has no ${tag} table`);
}

function glyphFor(code: number): number {
  const cmap = tableOffset('cmap');
  let table = 0;
  for (let record = cmap + 4; record < cmap + 4 + 8 * font.getUint16(cmap + 2); record += 8) {
    const offset = cmap + font.getUint32(record + 4);
    if (font.getUint16(offset) === 4) table = offset;
  }
  if (!table) throw new Error('the font has no format 4 cmap');

  const segments = font.getUint16(table + 6) / 2;
  const ends = table + 14;
  const starts = ends + 2 * segments + 2;
  const deltas = starts + 2 * segments;
  const rangeOffsets = deltas + 2 * segments;
  for (let i = 0; i < segments; i++) {
    const start = font.getUint16(starts + 2 * i);
    if (code < start || code > font.getUint16(ends + 2 * i)) continue;
    const rangeOffset = font.getUint16(rangeOffsets + 2 * i);
    const found = rangeOffset ? font.getUint16(rangeOffsets + 2 * i + rangeOffset + 2 * (code - start)) : code;
    return rangeOffset && !found ? 0 : (found + font.getUint16(deltas + 2 * i)) & 0xffff;
  }
  return 0;
}

function outline(glyph: number): number[] {
  const loca = tableOffset('loca');
  const longOffsets = font.getInt16(tableOffset('head') + 50) === 1;
  const at = (i: number) => (longOffsets ? font.getUint32(loca + 4 * i) : 2 * font.getUint16(loca + 2 * i));
  return [...bytes.subarray(tableOffset('glyf') + at(glyph), tableOffset('glyf') + at(glyph + 1))];
}

function width(glyph: number): number {
  const entries = font.getUint16(tableOffset('hhea') + 34);
  return font.getUint16(tableOffset('hmtx') + 4 * Math.min(glyph, entries - 1));
}

const printableAscii = Array.from({ length: 0x7f - 0x20 }, (_, i) => 0x20 + i);
const passwordDots = [0x2022, 0x25cf];
const dot = glyphFor(0x2022);

describe('the PIN box font', () => {
  it('draws every printable ASCII character and password dot with the one glyph', () => {
    expect(dot).toBeGreaterThan(0);
    expect([...printableAscii, ...passwordDots].filter((code) => glyphFor(code) !== dot)).toEqual([]);
  });

  it('draws a missing character as that same dot, at the same width', () => {
    expect(outline(dot).length).toBeGreaterThan(0);
    expect(outline(0)).toEqual(outline(dot));
    expect(width(0)).toBe(width(dot));
  });

  it('is applied to the PIN box, unseen until loaded, from a file rather than a data: URL', () => {
    const styles = readFileSync('packages/web/src/index.css', 'utf8');
    expect(styles).toMatch(/src: url\('\.\/pin-dots\.ttf\?no-inline'\)[^}]*font-display: block;/);
    expect(styles).toMatch(/\.pin-box \.rt-TextFieldInput \{\s*font-family: 'PIN Dots',/);
  });
});
