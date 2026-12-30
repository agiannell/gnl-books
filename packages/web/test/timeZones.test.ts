import { describe, expect, it } from 'vitest';
import { findPlaces, LARGE_CITY_ZONES, placeFor, zonesFor } from '../src/timeZones.ts';

const WINTER = new Date('2026-01-15T12:00:00Z');
const places = (...zones: string[]) => zones.map((zone) => placeFor(zone, WINTER));
const WORLD = places(
  'America/Denver',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'America/Indiana/Knox',
  'Europe/Paris',
  'Indian/Reunion',
  'Asia/Calcutta',
  'Europe/Kiev',
  'Asia/Saigon',
  'UTC',
);
const found = (query: string) => findPlaces(WORLD, query).map((place) => place.city);

describe('finding a time zone', () => {
  it('matches part of a city', () => {
    expect(found('denv')).toEqual(['Denver']);
  });

  it('matches a region', () => {
    expect(found('europe')).toEqual(['Paris', 'Kyiv']);
  });

  it('matches the middle part of a three-part name', () => {
    expect(found('indiana')).toEqual(['Knox']);
  });

  it('matches the usual name of the zone', () => {
    expect(found('Pacific Time')).toEqual(['Los Angeles']);
  });

  it('ignores case, accents and underscores', () => {
    expect(found('SÃO_PAU')).toEqual(['Sao Paulo']);
    expect(found('reunion time')).toEqual(['Reunion']);
  });

  it('puts a city that matches ahead of a region that does', () => {
    expect(findPlaces(places('America/Denver', 'Europe/Amsterdam', 'Pacific/Guam'), 'am')[0]!.city).toBe('Amsterdam');
  });

  it('puts a region typed in full ahead of a usual name with the same word', () => {
    const cities = findPlaces(places('Africa/Algiers', 'Europe/Paris'), 'europe').map((place) => place.city);
    expect(cities).toEqual(['Paris', 'Algiers']);
  });

  it('finds nothing for a place that is not there', () => {
    expect(found('Springfield')).toEqual([]);
  });

  it('finds nothing for an empty box', () => {
    expect(found('  ')).toEqual([]);
  });

  it('finds UTC', () => {
    expect(found('utc')).toEqual(['UTC']);
  });

  it.each([
    ['Kolkata', 'Kolkata'],
    ['Calcutta', 'Kolkata'],
    ['Kyiv', 'Kyiv'],
    ['Kiev', 'Kyiv'],
    ['Ho Chi Minh', 'Ho Chi Minh City'],
    ['Saigon', 'Ho Chi Minh City'],
  ])('finds %s and shows %s', (query, city) => {
    expect(found(query)).toEqual([city]);
  });
});

it('ignores periods and apostrophes', () => {
  const list = places('America/St_Johns', 'Antarctica/DumontDUrville');
  const cities = (query: string) => findPlaces(list, query).map((place) => place.city);
  expect(cities('st. john')).toEqual(['St Johns']);
  expect(cities("st. john's")).toEqual(['St Johns']);
  expect(cities('st. john’s')).toEqual(['St Johns']);
  expect(cities('dumont d’urville')).toEqual(['DumontDUrville']);
});

describe('among every zone there is', () => {
  const everywhere = places(...zonesFor(Intl.supportedValuesOf('timeZone')));
  const shown = (query: string) =>
    findPlaces(everywhere, query)
      .slice(0, 8)
      .map((place) => place.city);

  it.each([
    ['eastern time', ['New York']],
    ['eastern', ['New York']],
    ['pacific', ['Los Angeles']],
    ['pacific time', ['Los Angeles']],
    ['central time', ['Chicago']],
    ['europe', ['London', 'Paris']],
    ['eastern standard time', ['New York']],
    ['mountain standard time', ['Denver']],
    ['pacific daylight time', ['Los Angeles']],
    ['central standard time', ['Chicago']],
    ['central time', ['Chicago', 'Mexico City']],
    ['chile summer time', ['Santiago']],
    ['atlantic', ['Halifax']],
  ])('shows the large cities for %s', (query, cities) => {
    expect(shown(query)).toEqual(expect.arrayContaining(cities));
  });

  it.each(['standard', 'daylight', 'summer'])('does not take "%s" alone as matching every name', (query) => {
    expect(shown(query)).toEqual([]);
  });

  it.each([
    ['eastern standard time', 'New York'],
    ['mountain standard time', 'Denver'],
    ['pacific daylight time', 'Los Angeles'],
    ['india standard time', 'Kolkata'],
  ])('shows the city all the way through typing %s', (query, city) => {
    const firstWord = query.indexOf(' ');
    const beginnings = [...query].map((_, i) => query.slice(0, i + 1)).slice(firstWord - 1);
    expect(beginnings.filter((typed) => !shown(typed).includes(city))).toEqual([]);
  });

  it.each(['south', 'africa s', 'south africa standard time'])('still finds a usual name by "%s"', (query) => {
    expect(shown(query)).toContain('Johannesburg');
  });

  it.each(['st', 'su', 'da'])('does not take "%s" alone as the start of a season word in a name', (query) => {
    expect(findPlaces(places('Asia/Tokyo'), query)).toEqual([]);
  });

  it('puts large cities of a region typed in full ahead of one with the word in its zone name', () => {
    const cities = findPlaces(places('Africa/Cairo', 'Europe/London', 'Europe/Istanbul'), 'europe');
    expect(cities.map((place) => place.city)).toEqual(['London', 'Istanbul', 'Cairo']);
  });

  it('keeps those words when matching a city', () => {
    expect(findPlaces(places('Etc/Summer_Hill'), 'summer')).toHaveLength(1);
  });

  it('keeps a city that matches ahead of a large city that matches otherwise', () => {
    expect(findPlaces(places('America/New_York', 'Pacific/Easter'), 'east')[0]!.city).toBe('Easter');
  });

  it('has every large city on its list of zones', () => {
    const zones = everywhere.map((place) => place.zone);
    expect(LARGE_CITY_ZONES.filter((zone) => !zones.includes(zone))).toEqual([]);
  });
});

describe('a browser that lists a city under its new name', () => {
  it('is given the name the API takes', () => {
    expect(zonesFor(['Asia/Kolkata', 'America/Argentina/Salta', 'America/Argentina/Cordoba'])).toEqual([
      'Asia/Calcutta',
      'America/Argentina/Salta',
      'America/Cordoba',
      'UTC',
    ]);
  });

  it('lists a zone once when it has both names', () => {
    expect(zonesFor(['Europe/Kiev', 'Europe/Kyiv'])).toEqual(['Europe/Kiev', 'UTC']);
  });

  it('reads the other names of UTC as UTC', () => {
    expect(zonesFor(['Etc/UTC'])).toEqual(['UTC']);
  });
});

describe('what a zone is called', () => {
  it('has a city, a region and a usual name', () => {
    expect(placeFor('America/North_Dakota/New_Salem', WINTER)).toMatchObject({
      city: 'New Salem',
      region: 'America, North Dakota',
      usualName: 'Central Time',
    });
  });

  it('has no usual name when Intl only has an offset', () => {
    expect(placeFor('UTC', WINTER).usualName).toBeNull();
  });

  it('has no usual name when this browser does not know the zone', () => {
    expect(placeFor('Etc/Brand_New_Zone', WINTER)).toMatchObject({ city: 'Brand New Zone', usualName: null });
  });
});
