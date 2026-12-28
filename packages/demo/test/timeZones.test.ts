import { describe, expect, it } from 'vitest';
import { TIMEZONES } from '../../core/src/families';
import { CURRENT_IDS, zonesFor } from '../../web/src/timeZones';

// Here because this package may import both the API's list and the web app's names.
describe('the time zone names the web app sends', () => {
  it('are all on the API’s list, whichever name a browser lists', () => {
    const sent = zonesFor([...TIMEZONES, ...Object.values(CURRENT_IDS), 'Etc/UTC', 'Etc/GMT', 'GMT']);
    expect(sent.filter((zone) => !TIMEZONES.includes(zone))).toEqual([]);
  });
});
