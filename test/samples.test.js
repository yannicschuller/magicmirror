import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleData, notSetUp } from '../src/samples.js';
import { defaultConfig, defaultModule, MODULE_TYPES } from '../public/shared/modules.js';

const general = defaultConfig('de-DE').general;

test('modules with an empty list of linked sources count as not set up', () => {
  assert.equal(notSetUp(defaultModule('calendar')), true);
  assert.equal(notSetUp(defaultModule('camera')), true);
  const cal = defaultModule('calendar');
  cal.settings.calendars = [{ url: 'https://example.com/a.ics', name: 'A' }];
  assert.equal(notSetUp(cal), false);
  assert.equal(notSetUp(defaultModule('clock')), false);
  assert.equal(notSetUp(defaultModule('weather')), false);
});

test('sample data exists for modules that fetch data', async () => {
  for (const type of ['weather', 'calendar', 'transit', 'tasks', 'homeassistant']) {
    const data = await sampleData(defaultModule(type), general);
    assert.ok(data && typeof data === 'object' && Object.keys(data).length, type);
  }
  assert.equal(await sampleData(defaultModule('clock'), general), null, 'no server data → no sample');
  assert.ok(Object.keys(MODULE_TYPES).length > 20);
});
