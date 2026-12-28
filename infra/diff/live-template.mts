// What ci.yml and infra-diff.yml synthesize with.
export const FAKE_ACCOUNT_ID = '111111111111';
export const FAKE_ZONE_ID = 'ZFAKE';
const ZONE_NAME = 'gnlfamily.com.';

export type Ids = { accountId: string; zoneId: string };

type Zone = { Id: string; Name: string; Config?: { PrivateZone?: boolean } };

// A parse error quotes its input, which here holds the real IDs.
function parseJson(text: string, description: string): any {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${description} is not JSON`);
  }
}

export function templateText(getTemplateResponse: string): string {
  const body = parseJson(getTemplateResponse, 'the get-template response').TemplateBody;
  // YAML can fold a long string in the middle of an ID, so only JSON is accepted.
  const template = typeof body === 'string' ? parseJson(body, 'the live template') : body;
  if (!template?.Resources) throw new Error('the live template has no resources');
  return JSON.stringify(template, null, 1);
}

export function zoneIdOf(listZonesResponse: string): string {
  const zones: Zone[] = parseJson(listZonesResponse, 'the hosted zone list').HostedZones ?? [];
  const matches = zones.filter((zone) => zone.Name === ZONE_NAME && !zone.Config?.PrivateZone);
  if (matches.length !== 1) throw new Error(`expected one public zone named ${ZONE_NAME}, found ${matches.length}`);
  return matches[0]!.Id.replace('/hostedzone/', '');
}

export function maskIds(text: string, real: Ids): string {
  if (!/^\d{12}$/.test(real.accountId)) throw new Error('the account ID is not 12 digits');
  if (!/^Z[A-Z0-9]{7,}$/.test(real.zoneId)) throw new Error('the hosted zone ID does not look like one');
  return text.replaceAll(real.accountId, FAKE_ACCOUNT_ID).replaceAll(real.zoneId, FAKE_ZONE_ID);
}

export function findUnmaskedIds(text: string, real: Ids): string[] {
  // A run of 12 digits next to a hex letter is part of an asset hash.
  const accountLike = text.match(/(?<![0-9a-fA-F])\d{12}(?![0-9a-fA-F])/g) ?? [];
  const found: [boolean, string][] = [
    [text.includes(real.accountId), 'the account ID'],
    [text.toUpperCase().includes(real.zoneId.toUpperCase()), 'the hosted zone ID'],
    [accountLike.some((number) => number !== FAKE_ACCOUNT_ID), 'a 12-digit number that could be an account ID'],
  ];
  return found.filter(([isThere]) => isThere).map(([, description]) => description);
}

export function maskLiveTemplate(getTemplateResponse: string, listZonesResponse: string, accountId: string): string {
  const real = { accountId: accountId.trim(), zoneId: zoneIdOf(listZonesResponse) };
  const masked = maskIds(templateText(getTemplateResponse), real);
  const unmasked = findUnmaskedIds(masked, real);
  if (unmasked.length > 0) throw new Error(`the masked template still holds ${unmasked.join(' and ')}`);
  return masked;
}
