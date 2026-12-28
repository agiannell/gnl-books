// The API's list comes from Node, which keeps these zones' old names. Each is shown under its current one.
export const CURRENT_IDS: Record<string, string> = {
  'Africa/Asmera': 'Africa/Asmara',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Coral_Harbour': 'America/Atikokan',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};

const API_IDS = new Map([
  ...Object.entries(CURRENT_IDS).map(([apiId, currentId]) => [currentId, apiId] as const),
  ...['Etc/UTC', 'Etc/GMT', 'GMT'].map((alias) => [alias, 'UTC'] as const),
]);

const CITY_SPELLINGS: Record<string, string> = { 'Asia/Ho_Chi_Minh': 'Ho Chi Minh City' };

export interface Place {
  /** The name the API takes. */
  zone: string;
  city: string;
  region: string;
  usualName: string | null;
  formerCity: string;
}

export const apiZoneName = (zone: string) => API_IDS.get(zone) ?? zone;

// The browser's list leaves UTC out.
export const zonesFor = (browserZones: string[]) => [...new Set([...browserZones.map(apiZoneName), 'UTC'])];

export function isKnownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

function usualName(zone: string, moment: Date): string | null {
  if (!isKnownZone(zone)) return null;
  const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' });
  const name = format.formatToParts(moment).find((part) => part.type === 'timeZoneName')?.value;
  return name === undefined || /^GMT([+-]|$)/.test(name) ? null : name;
}

const words = (idPart: string) => idPart.replaceAll('_', ' ');

export function placeFor(zone: string, moment: Date): Place {
  const apiId = apiZoneName(zone);
  const currentId = CURRENT_IDS[apiId] ?? apiId;
  const parts = currentId.split('/');
  const lastPart = words(parts.pop()!);
  return {
    zone: apiId,
    city: CITY_SPELLINGS[currentId] ?? lastPart,
    region: words(parts.join(', ')),
    usualName: usualName(apiId, moment),
    formerCity: words(apiId.split('/').at(-1)!),
  };
}

const searchable = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim();

function matchRank(place: Place, wanted: string): number | null {
  const cities = [place.city, place.formerCity].map(searchable);
  const region = searchable(place.region);
  const ranks = [
    cities.some((city) => city.startsWith(wanted)),
    cities.some((city) => city.includes(wanted)),
    region.split(', ')[0] === wanted,
    searchable(place.usualName ?? '').includes(wanted),
    region.includes(wanted),
  ];
  const rank = ranks.indexOf(true);
  return rank === -1 ? null : rank;
}

export function findPlaces(places: Place[], query: string): Place[] {
  const wanted = searchable(query);
  if (!wanted) return [];
  return places
    .flatMap((place) => {
      const rank = matchRank(place, wanted);
      return rank === null ? [] : [{ place, rank }];
    })
    .sort((a, b) => a.rank - b.rank || a.place.city.localeCompare(b.place.city, 'en-US'))
    .map(({ place }) => place);
}
