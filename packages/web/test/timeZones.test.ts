import { describe, expect, it } from 'vitest';
import { findPlaces, placeFor, zonesFor } from '../src/timeZones.ts';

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
    expect(found('europe')).toEqual(['Kyiv', 'Paris']);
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
