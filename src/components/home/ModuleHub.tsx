import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { NavDestination, NavHub } from '@/lib/navigation';
import { cn } from '@/lib/utils';

/** Large tile for one screen of a hub. Counts are real or absent, never zero by default. */
const DestinationTile = ({ dest, count, onOpen }: { dest: NavDestination; count?: number | null; onOpen: (dest: NavDestination) => void }) => {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      data-nav-item={dest.label}
      onClick={() => onOpen(dest)}
      className="group flex min-h-[7.5rem] flex-col justify-between gap-3 rounded-2xl border bg-card p-4 text-start shadow-sm transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-primary"><dest.icon className="h-5 w-5" aria-hidden /></span>
        {typeof count === 'number' && count > 0 && (
          <span className="rounded-full bg-primary px-2.5 py-0.5 text-sm font-semibold tabular-nums text-primary-foreground">{count}</span>
        )}
      </div>
      <div className="space-y-0.5">
        <p className="flex items-center gap-1.5 font-display text-lg font-semibold">
          {t(dest.labelKey, { defaultValue: dest.label })}
          <ArrowRight className="h-4 w-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
        </p>
        <p className="text-sm text-muted-foreground">{t(dest.descriptionKey, { defaultValue: '' })}</p>
      </div>
    </button>
  );
};

/** One workspace: its screens as tiles. Used as the hub page and, for managers, on the home screen. */
export function ModuleHubSection({ hub, counts = {}, onOpen, heading = 'h3', className }: {
  hub: NavHub;
  counts?: Partial<Record<string, number | null>>;
  onOpen: (dest: NavDestination) => void;
  heading?: 'h2' | 'h3';
  className?: string;
}) {
  const { t } = useTranslation();
  const Heading = heading;
  const destinations = hub.destinations.filter((dest) => dest.tab !== 'home');
  if (destinations.length === 0) return null;
  return (
    <section className={cn('space-y-3', className)}>
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-secondary text-muted-foreground"><hub.icon className="h-4 w-4" aria-hidden /></span>
        <div>
          <Heading className={cn('font-display font-semibold', heading === 'h2' ? 'text-2xl' : 'text-lg')}>
            {heading === 'h2' ? t('hubs.hubTitle', { hub: t(hub.labelKey, { defaultValue: hub.label }) }) : t(hub.labelKey, { defaultValue: hub.label })}
          </Heading>
          <p className="text-sm text-muted-foreground">{t(`hubs.intro.${hub.id}`, { defaultValue: '' })}</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {destinations.map((dest) => <DestinationTile key={dest.key} dest={dest} count={counts[dest.key]} onOpen={onOpen} />)}
      </div>
    </section>
  );
}

/** The hub page reached from the top bar (`?tab=home&view=hub-<id>`). */
export function ModuleHubPage({ hub, counts, onOpen }: { hub: NavHub; counts?: Partial<Record<string, number | null>>; onOpen: (dest: NavDestination) => void }) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <p className="text-sm text-muted-foreground">{t('hubs.hubSubtitle')}</p>
      <ModuleHubSection hub={hub} counts={counts} onOpen={onOpen} heading="h2" />
    </div>
  );
}
