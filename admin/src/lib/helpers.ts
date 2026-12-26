import { displayId, MODULE_TYPES, REGIONS, type Config, type Module, type Placement, type Translate } from './shared';

export const typeLabel = (m: Module, t: Translate) => t(MODULE_TYPES[m.type]?.label || m.type);
export const moduleName = (m: Module, t: Translate) => m.title || typeLabel(m, t);
export const onPage = (m: Module, pageId: string) => m.pages.includes('*') || m.pages.includes(pageId);

/** Where and how large a module is on a page: its own placement there, else its defaults. */
export const placement = (m: Module, pageId: string): Required<Placement> => {
  const p = m.placements?.[pageId];
  return {
    region: p?.region ?? m.region,
    order: p?.order ?? m.order,
    width: p?.width || m.width || 'full',
    height: p?.height || m.height || 'auto',
  };
};

/** Pages a module is shown on (ids). */
const pagesOf = (m: Module, allPages: string[]) => (m.pages.includes('*') ? allPages : m.pages);

/**
 * Moves a module on one page only. A module that is on just this page keeps it as its
 * default position; on several pages this page gets its own position.
 */
export function setPlacement(m: Module, pageId: string, region: string, order: number, allPages: string[]) {
  setLayout(m, pageId, { region, order }, allPages);
}

/**
 * Changes position and/or size of a module on one page only (same rule as above). Its own
 * placement on a page keeps the full picture, so other pages are never affected.
 */
export function setLayout(m: Module, pageId: string, patch: Partial<Placement>, allPages: string[]) {
  const shown = pagesOf(m, allPages);
  if (shown.length <= 1 && (shown[0] ?? pageId) === pageId) {
    Object.assign(m, patch);
    if (m.placements) delete m.placements[pageId];
    return;
  }
  m.placements = { ...(m.placements || {}), [pageId]: { ...placement(m, pageId), ...patch } };
}

/** A copied page looks like the original: modules with their own place there get the same on the copy. */
export function copyPlacements(modules: Module[], fromPage: string, toPage: string) {
  for (const m of modules) {
    const p = onPage(m, fromPage) && m.placements?.[fromPage];
    if (p) m.placements![toPage] = { ...p };
  }
}

/** Moves a module to the end of an area on one page only. */
export function moveToRegion(m: Module, pageId: string, region: string, cfg: Config) {
  const there = cfg.modules.filter((x) => x !== m && x.enabled && onPage(x, pageId) && placement(x, pageId).region === region);
  setPlacement(m, pageId, region, Math.max(-1, ...there.map((x) => placement(x, pageId).order)) + 1, cfg.pages.map((p) => p.id));
}

/**
 * The URL name of a mirror was edited: pages limited to it follow. `ids` remembers the name each
 * entry had; half-typed names (empty, or the same as another mirror's) are skipped.
 */
export function followDisplayIds(cfg: Config, ids: WeakMap<object, string>) {
  const list = (cfg.general.displays || []) as { id: string; name: string }[];
  for (const d of list) {
    const now = displayId(d);
    const before = ids.get(d);
    if (!now || now === before || list.some((x) => x !== d && (ids.get(x) ?? displayId(x)) === now)) continue;
    if (before) for (const p of cfg.pages) if (p.displays?.includes(before)) p.displays = p.displays.map((x) => (x === before ? now : x));
    ids.set(d, now);
  }
}
export const regionLabel = (id: string, t: Translate) => t(REGIONS.find((r) => r.id === id)?.label || id);

export function pagesSummary(m: Module, cfg: Config, t: Translate) {
  if (m.pages.includes('*')) return t('All pages');
  if (!m.pages.length) return t('Not on any page yet');
  return m.pages.map((id) => cfg.pages.find((p) => p.id === id)?.name || id).join(', ');
}

/** Modules that are identical except for id/pages/order (e.g. from an older "duplicate page"). */
export function duplicateGroups(modules: Module[]): Module[][] {
  const groups = new Map<string, Module[]>();
  for (const m of modules) {
    if (!m.pages.length) continue; // not placed yet (e.g. just added with default settings)
    const { id, pages, order, ...rest } = m;
    const key = JSON.stringify(rest);
    groups.set(key, [...(groups.get(key) || []), m]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

/** Keeps the first module of each group and shows it on all pages of the group. */
export function mergeDuplicates(modules: Module[]): number {
  let removed = 0;
  for (const [keep, ...rest] of duplicateGroups(modules)) {
    const pages = new Set(keep.pages);
    for (const m of rest) {
      m.pages.forEach((p) => pages.add(p));
      modules.splice(modules.indexOf(m), 1);
      removed++;
    }
    keep.pages = pages.has('*') ? ['*'] : [...pages];
  }
  return removed;
}
