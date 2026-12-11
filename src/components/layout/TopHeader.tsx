import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { RealtimeIndicator } from "@/components/layout/RealtimeIndicator";
import { APP_TAB_META } from "@/lib/appTabs";
import { Button } from "@/components/ui/button";
import { NotificationCenter } from "@/components/notifications";
import { cn } from "@/lib/utils";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { AiGuide } from "@/components/ai-guide/AiGuide";
import { BrandLogo } from "@/components/branding/BrandLogo";
import { useBranding } from "@/hooks/useBranding";
import { AccountMenu } from "./AccountMenu";
import { isDestinationActive, type HubId, type NavDestination, type NavHub } from "@/lib/navigation";

// Page titles arrive in French from the shell; each one has a key so it reads in the chosen language.
const PAGE_TITLE_KEYS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(APP_TAB_META).map(([tab, meta]) => [meta.pageTitle, tab])),
  "Accès réservé": "restricted",
  "Contrôle qualité": "qc",
  "Fiches techniques": "fiches",
};

interface TopHeaderProps {
  onRefresh: () => void | Promise<void>;
  pageTitle: string;
  /** Workspace hubs for supervisors and direction; floor workers get none (their dock is enough). */
  hubs?: NavHub[] | null;
  activeHub?: NavHub;
  activeTab: string;
  activeView?: string;
  canInspect: boolean;
  onOpenHub: (hub: NavHub) => void;
  onOpenDestination: (dest: NavDestination) => void;
  /** Where a floor worker is working, shown beside the factory name. */
  station?: string | null;
}

/** The application bar. There is no sidebar: hubs sit across the top, screens of the current hub just below. */
export const TopHeader = ({
  onRefresh, pageTitle, hubs, activeHub, activeTab, activeView, canInspect, onOpenHub, onOpenDestination, station,
}: TopHeaderProps) => {
  const { t } = useTranslation();
  const { companyName, plantName } = useBranding();
  const title = PAGE_TITLE_KEYS[pageTitle] ? t(`pageTitle.${PAGE_TITLE_KEYS[pageTitle]}`, { defaultValue: pageTitle }) : pageTitle;
  const openSearch = () => window.dispatchEvent(new Event("open-command-menu"));
  const managed = Boolean(hubs && hubs.length > 1);
  const modules = activeHub && activeHub.destinations.length > 1 ? activeHub.destinations : [];

  return (
    <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-2 px-3 sm:gap-3 sm:px-5">
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary p-1.5 shadow-sm">
            <BrandLogo className="h-full w-full" imgClassName="h-full w-full rounded-lg object-contain" alt={companyName} />
          </span>
          <div className="hidden min-w-0 max-w-[10.5rem] sm:block 2xl:max-w-[13rem]">
            <p className="truncate font-display text-base font-semibold leading-tight">{companyName}</p>
            <p className="truncate text-xs text-muted-foreground">{[plantName, station].filter(Boolean).join(" · ") || title}</p>
          </div>
        </div>

        {managed && (
          <nav aria-label={t("hubs.navLabel")} className="ms-1 hidden min-w-0 flex-1 items-center gap-0.5 overflow-x-auto scrollbar-hide lg:flex">
            {hubs!.map((hub) => {
              const active = hub.id === activeHub?.id;
              return (
                <button
                  key={hub.id}
                  type="button"
                  data-nav-item={hub.id === "today" ? "Accueil" : hub.id === "system" ? "Paramètres" : undefined}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onOpenHub(hub)}
                  className={cn(
                    "flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[13px] font-semibold transition-colors xl:px-3 xl:text-sm",
                    active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                  )}
                >
                  <hub.icon className="h-4 w-4 shrink-0" aria-hidden />
                  {t(hub.labelKey, { defaultValue: hub.label })}
                </button>
              );
            })}
          </nav>
        )}

        <h1 className={cn("min-w-0 flex-1 truncate font-display text-lg font-semibold sm:hidden", managed && "lg:hidden")}>{title}</h1>
        <span className={cn("hidden flex-1 sm:block", managed && "lg:hidden")} />

        <button
          type="button"
          onClick={openSearch}
          aria-label={t("header.searchLong")}
          className="hidden h-11 w-40 shrink-0 items-center gap-2 rounded-full border border-border bg-secondary px-3 text-sm text-muted-foreground hover:text-foreground xl:flex 2xl:w-56"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate text-start">{t("header.search")}</span>
          <kbd className="text-xs">Ctrl K</kbd>
        </button>
        <Button variant="ghost" size="icon" onClick={openSearch} aria-label={t("header.search")} className="h-11 w-11 shrink-0 rounded-full xl:hidden">
          <Search className="h-5 w-5" />
        </Button>

        <div className="flex shrink-0 items-center gap-0.5 [&_button]:min-h-11 [&_button]:min-w-11">
          <span className="hidden md:inline-flex"><RealtimeIndicator /></span>
          <LanguageSwitcher />
          <span className="hidden sm:inline-flex"><AiGuide /></span>
          <NotificationCenter />
          <AccountMenu onRefresh={onRefresh} />
        </div>
      </div>

      {managed && modules.length > 0 && (
        <div className="border-t bg-card">
          <nav aria-label={t("hubs.modulesLabel", { hub: t(activeHub!.labelKey, { defaultValue: activeHub!.label }) })}
            className="mx-auto flex max-w-[1600px] items-center gap-1.5 overflow-x-auto px-3 py-2 scrollbar-hide sm:px-5">
            {modules.map((dest) => {
              const active = isDestinationActive(dest, activeTab, activeView, canInspect) && !(dest.tab === "home" && activeView?.startsWith("hub-"));
              return (
                <button
                  key={dest.key}
                  type="button"
                  data-nav-item={dest.label}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onOpenDestination(dest)}
                  className={cn(
                    "flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors",
                    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:border-primary/40 hover:bg-accent",
                  )}
                >
                  <dest.icon className="h-4 w-4 shrink-0" aria-hidden />
                  {t(dest.labelKey, { defaultValue: dest.label })}
                </button>
              );
            })}
          </nav>
        </div>
      )}
    </header>
  );
};

export type { HubId };
