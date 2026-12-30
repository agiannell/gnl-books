import * as fs from 'node:fs';
import * as path from 'node:path';
import type * as cognito from 'aws-cdk-lib/aws-cognito';

// Radix's orange and sand scales, as Cognito writes colors: RRGGBBAA without `#`.
const white = 'ffffffff';
const onOrange = '2a1200ff';
const orange = {
  light: { 3: 'ffefd6ff', 4: 'ffdfb5ff', 8: 'ec9455ff', 9: 'f76b15ff', 10: 'ef5f00ff', 11: 'cc4e00ff', 12: '582d1dff' },
  dark: { 3: '331e0bff', 4: '462100ff', 8: 'a35829ff', 9: 'f76b15ff', 10: 'ff801fff', 11: 'ffa057ff', 12: 'ffe0c2ff' },
};
const sand = {
  light: { 2: 'f9f9f8ff', 6: 'dad9d6ff', 9: '8d8d86ff', 11: '63635eff', 12: '21201cff' },
  dark: { 1: '111110ff', 2: '191918ff', 6: '3b3a37ff', 9: '6f6d66ff', 11: 'b5b3adff', 12: 'eeeeecff' },
};

const primaryButtonColors = (hoverBackground: string) => ({
  defaults: { backgroundColor: orange.light[9], textColor: onOrange },
  hover: { backgroundColor: hoverBackground, textColor: onOrange },
  active: { backgroundColor: hoverBackground, textColor: onOrange },
});

const secondaryButtonColors = (scale: typeof orange.light, background: string, textColor: string) => ({
  defaults: { backgroundColor: background, borderColor: scale[8], textColor },
  hover: { backgroundColor: scale[3], borderColor: scale[8], textColor },
  active: { backgroundColor: scale[4], borderColor: scale[8], textColor },
});

const pageTextColors = (headingColor: string, textColor: string) => ({
  headingColor,
  bodyColor: textColor,
  descriptionColor: textColor,
});

export const signInBrandingSettings = {
  categories: {
    // Cognito's own illustrations.
    form: { displayGraphics: false },
    global: { colorSchemeMode: 'DYNAMIC' },
  },
  components: {
    alert: {
      borderRadius: 12,
      lightMode: { error: { backgroundColor: 'fff7f7ff', borderColor: 'd91515ff' } },
      darkMode: { error: { backgroundColor: '1a0000ff', borderColor: 'eb6f6fff' } },
    },
    favicon: { enabledTypes: ['SVG'] },
    form: {
      borderRadius: 12,
      backgroundImage: { enabled: false },
      logo: { enabled: true, formInclusion: 'IN', location: 'CENTER', position: 'TOP' },
      lightMode: { backgroundColor: white, borderColor: sand.light[6] },
      darkMode: { backgroundColor: sand.dark[2], borderColor: sand.dark[6] },
    },
    pageBackground: {
      // The default background picture is Cognito's.
      image: { enabled: false },
      lightMode: { color: sand.light[2] },
      darkMode: { color: sand.dark[1] },
    },
    pageText: {
      lightMode: pageTextColors(sand.light[12], sand.light[11]),
      darkMode: pageTextColors(sand.dark[12], sand.dark[11]),
    },
    primaryButton: {
      lightMode: primaryButtonColors(orange.light[10]),
      darkMode: primaryButtonColors(orange.dark[10]),
    },
    secondaryButton: {
      lightMode: secondaryButtonColors(orange.light, white, orange.light[12]),
      darkMode: secondaryButtonColors(orange.dark, sand.dark[2], orange.dark[11]),
    },
  },
  componentClasses: {
    buttons: { borderRadius: 10 },
    focusState: {
      lightMode: { borderColor: orange.light[11] },
      darkMode: { borderColor: orange.dark[11] },
    },
    input: {
      borderRadius: 10,
      lightMode: { defaults: { backgroundColor: white, borderColor: sand.light[9] }, placeholderColor: sand.light[11] },
      darkMode: {
        defaults: { backgroundColor: sand.dark[1], borderColor: sand.dark[9] },
        placeholderColor: sand.dark[11],
      },
    },
    inputDescription: {
      lightMode: { textColor: sand.light[11] },
      darkMode: { textColor: sand.dark[11] },
    },
    inputLabel: {
      lightMode: { textColor: sand.light[12] },
      darkMode: { textColor: sand.dark[12] },
    },
    link: {
      lightMode: { defaults: { textColor: orange.light[12] }, hover: { textColor: sand.light[12] } },
      darkMode: { defaults: { textColor: orange.dark[11] }, hover: { textColor: orange.dark[12] } },
    },
    optionControls: {
      lightMode: {
        defaults: { backgroundColor: white, borderColor: sand.light[9] },
        selected: { backgroundColor: orange.light[9], foregroundColor: onOrange },
      },
      darkMode: {
        defaults: { backgroundColor: sand.dark[1], borderColor: sand.dark[9] },
        selected: { backgroundColor: orange.dark[9], foregroundColor: onOrange },
      },
    },
  },
};

const base64File = (...pathFromRoot: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...pathFromRoot)).toString('base64');

export function signInBrandingAssets(): cognito.CfnManagedLoginBranding.AssetTypeProperty[] {
  return [
    {
      category: 'FORM_LOGO',
      colorMode: 'LIGHT',
      extension: 'PNG',
      bytes: base64File('infra', 'sign-in', 'logo-light.png'),
    },
    {
      category: 'FORM_LOGO',
      colorMode: 'DARK',
      extension: 'PNG',
      bytes: base64File('infra', 'sign-in', 'logo-dark.png'),
    },
    {
      category: 'FAVICON_SVG',
      colorMode: 'DYNAMIC',
      extension: 'SVG',
      bytes: base64File('packages', 'web', 'public', 'favicon.svg'),
    },
  ];
}
