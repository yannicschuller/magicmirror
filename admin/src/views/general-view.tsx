import { useEffect, useRef, useState } from 'react';
import { Archive, Bell, Bot, Clock, Monitor, Moon, Palette, Radar, Settings2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FieldsForm } from '@/components/fields';
import { GENERAL_FIELDS, GENERAL_GROUPS } from '@/lib/shared';
import { followDisplayIds } from '@/lib/helpers';
import { useStore } from '@/lib/store';
import { SystemCard } from './system-card';
import { useActiveTabVisible } from '@/lib/use-active-tab-visible';

const ICONS: Record<string, typeof Clock> = { basics: Settings2, look: Palette, pages: Clock, night: Moon, system: Monitor, sensors: Radar, notify: Bell, backup: Archive, assistant: Bot };
const DESCRIPTIONS: Record<string, string> = {
  basics: 'Name, location, time zone and language of the mirror.',
  look: 'Font, colours, margins and orientation.',
  pages: 'How and when pages switch.',
  night: 'Dim the mirror at night, show only the clock or switch the screen off.',
  system: 'Housekeeping and the state of the device.',
  sensors: 'Presence and ambient light from Home Assistant.',
  notify: 'Messages on the mirror from automations and ntfy.',
  backup: 'Nightly backups on the Pi, a USB stick, a network share or WebDAV.',
  assistant: 'Set up pages and modules by describing them – with Claude by Anthropic and your own API key.',
};
export const TAB_KEY = 'mm.general.tab';
export const TAB_EVENT = 'mm-general-tab'; // the settings search switches tabs

/** General settings, split into tabs by the fields' `group`. */
export function GeneralView() {
  const { cfg, t, touch } = useStore();
  const [tab, setTab] = useState(() => {
    try {
      return localStorage.getItem(TAB_KEY) || 'basics';
    } catch {
      return 'basics';
    }
  });
  const pick = (v: string) => {
    setTab(v);
    try {
      localStorage.setItem(TAB_KEY, v);
    } catch {
      /* storage unavailable */
    }
  };
  useEffect(() => {
    const on = (e: Event) => setTab((e as CustomEvent<string>).detail);
    window.addEventListener(TAB_EVENT, on);
    return () => window.removeEventListener(TAB_EVENT, on);
  }, []);
  const displayIds = useRef(new WeakMap<object, string>());
  useEffect(() => followDisplayIds(cfg, displayIds.current), [cfg]); // the names before editing
  const change = () => {
    followDisplayIds(cfg, displayIds.current);
    touch();
  };
  const bar = useActiveTabVisible<HTMLDivElement>(tab);
  return (
    <Tabs value={tab} onValueChange={pick} className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div ref={bar} className="-mx-3 touch-pan-x overflow-x-auto overflow-y-hidden overscroll-x-contain px-3 py-px [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
        <TabsList className="h-9">
          {GENERAL_GROUPS.map((g) => {
            const Icon = ICONS[g.id] || Settings2;
            return (
              <TabsTrigger key={g.id} value={g.id} className="gap-1.5 px-3">
                <Icon className="size-3.5" />
                {t(g.label)}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>
      {GENERAL_GROUPS.map((g) => (
        <TabsContent key={g.id} value={g.id} className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg font-semibold">{t(g.label)}</CardTitle>
              <CardDescription>{t(DESCRIPTIONS[g.id] || '')}</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldsForm fields={GENERAL_FIELDS.filter((f) => (f.group || 'basics') === g.id)} values={cfg.general} onChange={change} />
            </CardContent>
          </Card>
          {g.id === 'system' && <SystemCard />}
        </TabsContent>
      ))}
    </Tabs>
  );
}
