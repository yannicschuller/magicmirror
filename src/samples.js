// Sample data for the admin's live preview: a module that is not set up yet (no calendar
// link, no stop, no key …) shows how it will look with made-up data instead of an error.
// The samples are the layout-test data (test/layout/fixtures), shipped in the image.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MODULE_TYPES } from '../public/shared/modules.js';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../test/layout/fixtures/index.js');
let loader = null;

export async function sampleData(mod, general) {
  if (!fs.existsSync(FIXTURES)) return null;
  loader ||= import(pathToFileURL(FIXTURES).href);
  const { fixtureFor } = await loader;
  const data = await fixtureFor(mod.type, { now: new Date(), settings: mod.settings, long: false, general });
  return data && Object.keys(data).length ? data : null;
}

// Nothing to fetch yet: a list of sources whose entries need a link or key is empty (calendars,
// camera streams, waste iCal links). Other unconfigured modules report an error instead.
export function notSetUp(mod) {
  const fields = MODULE_TYPES[mod.type]?.fields || [];
  return fields.some((f) => f.type === 'list' && f.fields?.some((x) => x.secret) && Array.isArray(mod.settings?.[f.key]) && !mod.settings[f.key].length
    // only when this list is the module's only source (waste: also the town search)
    && !fields.some((o) => o !== f && o.secret && o.type !== 'list' && mod.settings?.[o.key]));
}
