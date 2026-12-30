import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const WCAG_AA = 4.5;

const styles = readFileSync('packages/web/src/index.css', 'utf8');
const oranges = readFileSync('node_modules/@radix-ui/themes/tokens/colors/orange.css', 'utf8');

// Linear-light channel weights of relative luminance, which differ between the two color spaces.
const WEIGHTS = { srgb: [0.2126, 0.7152, 0.0722], p3: [0.229, 0.6917, 0.0793] };

type Color = { channels: number[]; space: keyof typeof WEIGHTS };

function parseColor(css: string): Color {
  const hex = /^#([0-9a-f]{6})$/i.exec(css);
  if (hex) return { channels: [0, 2, 4].map((at) => parseInt(hex[1]!.slice(at, at + 2), 16) / 255), space: 'srgb' };
  const p3 = /^color\(display-p3 ([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(css);
  if (p3) return { channels: p3.slice(1).map(Number), space: 'p3' };
  throw new Error(`Cannot read the color ${css}`);
}

function luminance({ channels, space }: Color) {
  return channels
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, index) => sum + value * WEIGHTS[space][index]!, 0);
}

function contrast(first: Color, second: Color) {
  const [darker, lighter] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (lighter! + 0.05) / (darker! + 0.05);
}

function declaredColors(css: string, token: string) {
  return [...css.matchAll(new RegExp(`${token}:\\s*([^;]+);`, 'g'))].map((match) => match[1]!);
}

describe('text on a solid orange button', () => {
  const [text, ...others] = declaredColors(styles, '--orange-contrast');

  it.each([
    ['at rest', '--orange-9'],
    ['hovered', '--orange-10'],
  ])('passes WCAG AA %s, in light and dark', (_state, token) => {
    const backgrounds = declaredColors(oranges, token);

    // Light and dark, each in sRGB and in P3.
    expect(backgrounds).toHaveLength(4);
    expect(others).toEqual([]);
    for (const background of backgrounds) {
      expect(contrast(parseColor(text!), parseColor(background)), background).toBeGreaterThanOrEqual(WCAG_AA);
    }
  });
});

type Element = { at: string; tag: string; attributes: Map<string, string> };

function elementsIn(file: string): Element[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(`packages/web/src/${file}`, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: Element[] = [];
  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attributes = new Map<string, string>();
      for (const property of node.attributes.properties) {
        if (ts.isJsxAttribute(property)) {
          attributes.set(property.name.getText(), property.initializer?.getText() ?? '');
        }
      }
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      found.push({ at: `${file}:${line}`, tag: node.tagName.getText(), attributes });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

const elements = readdirSync('packages/web/src')
  .filter((file) => file.endsWith('.tsx'))
  .flatMap(elementsIn);

const isOrange = ({ attributes }: Element) => [undefined, '"orange"'].includes(attributes.get('color'));

function withoutHighContrast(wanted: (element: Element) => boolean) {
  const matching = elements.filter(wanted);
  expect(matching).not.toEqual([]);
  return matching.filter(({ attributes }) => !attributes.has('highContrast')).map(({ at }) => at);
}

// Radix's usual orange text is below 4.5 to 1 on a light page; `highContrast` is what passes.
describe('orange text', () => {
  it('is darkened on every pale and text button', () => {
    const missing = withoutHighContrast(
      (element) =>
        /Button$/.test(element.tag) && /soft|ghost/.test(element.attributes.get('variant') ?? '') && isOrange(element),
    );

    expect(missing).toEqual([]);
  });

  it('is darkened on every link and badge', () => {
    const missing = withoutHighContrast((element) => ['ThemeLink', 'Badge'].includes(element.tag) && isOrange(element));

    expect(missing).toEqual([]);
  });
});

it('darkens the text of every red message box, which is too pale otherwise', () => {
  const missing = withoutHighContrast(
    ({ tag, attributes }) => tag === 'Callout.Root' && attributes.get('color') === '"red"',
  );

  expect(missing).toEqual([]);
});
