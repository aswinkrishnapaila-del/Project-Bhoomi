import type { MouseEvent } from "react";
import { RiLeafLine, RiRefreshLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import type { BackendWakeStatus } from "@/services/bhoomiApi";
import { cx } from "@/utils/cx";

export type BhoomiNavSection =
  | "live-monitor"
  | "prevention-afforestation"
  | "open-data";

interface NavItem {
  readonly id: BhoomiNavSection;
  readonly label: string;
  readonly href: string;
}

const NAV_ITEMS: readonly NavItem[] = [
  { id: "live-monitor", label: "Live Monitor", href: "#live-monitor" },
  {
    id: "prevention-afforestation",
    label: "Prevention & Afforestation",
    href: "#prevention-afforestation",
  },
  { id: "open-data", label: "Open Data", href: "#open-data" },
];

const STATUS_PILL_META: Record<
  BackendWakeStatus,
  { readonly label: string; readonly dotClass: string; readonly pillClass: string }
> = {
  idle: {
    label: "Waking satellite engine…",
    dotClass: "bg-alert-warning animate-pulse",
    pillClass: "border-alert-warning/30 bg-alert-warning-subtle text-alert-warning",
  },
  waking: {
    label: "Waking satellite engine…",
    dotClass: "bg-alert-warning animate-pulse",
    pillClass: "border-alert-warning/30 bg-alert-warning-subtle text-alert-warning",
  },
  online: {
    label: "Live Sentinel-2 · U-Net",
    dotClass: "bg-canopy",
    pillClass: "border-canopy/30 bg-canopy-subtle text-canopy",
  },
  offline: {
    label: "Demo Mode",
    dotClass: "bg-text-tertiary",
    pillClass: "border-separator-border bg-background-secondary-default text-text-secondary",
  },
};

export interface NavbarProps {
  activeSection?: BhoomiNavSection;
  onSelectSection?: (section: BhoomiNavSection) => void;
  onReplayReveal: () => void;
  isReplaying?: boolean;
  backendStatus?: BackendWakeStatus;
  className?: string;
}

export function Navbar({
  activeSection = "live-monitor",
  onSelectSection,
  onReplayReveal,
  isReplaying = false,
  backendStatus = "waking",
  className,
}: NavbarProps) {
  const statusMeta = STATUS_PILL_META[backendStatus];
  const handleLinkClick = (
    event: MouseEvent<HTMLAnchorElement>,
    section: BhoomiNavSection,
  ) => {
    if (!onSelectSection) return;
    event.preventDefault();
    onSelectSection(section);
  };

  return (
    <div
      className={cx(
        "pointer-events-none sticky top-4 z-40 mx-auto w-full max-w-7xl px-4 sm:px-6",
        className,
      )}
    >
      <div className="bhoomi-glass-lite pointer-events-auto w-full rounded-2xl border border-mineral-border px-3 py-2 shadow-sidebar">
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <a
            href="#live-monitor"
            onClick={(event) => handleLinkClick(event, "live-monitor")}
            className="flex items-center gap-2.5 rounded-xl px-2 py-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-mineral-border bg-canopy-subtle text-canopy">
              <RiLeafLine className="size-4 shrink-0" aria-hidden />
            </span>
            <span className="flex flex-col">
              <span className="text-headline-medium text-text-primary">
                Project Bhoomi
              </span>
              <span className="text-caption-1-medium text-text-tertiary">
                Canopy Observatory
              </span>
            </span>
          </a>

          <nav
            aria-label="Primary navigation"
            className="flex flex-wrap items-center gap-1"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = item.id === activeSection;
              return (
                <a
                  key={item.id}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  onClick={(event) => handleLinkClick(event, item.id)}
                  className={cx(
                    "rounded-xl px-3 py-1.5 text-body-2-medium whitespace-nowrap transition-colors duration-150 outline-none",
                    "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                    isActive
                      ? "border border-separator-border bg-background-secondary-default text-text-primary"
                      : "border border-transparent text-text-secondary hover:bg-background-primary-hover hover:text-text-primary",
                  )}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-2">
            <span
              role="status"
              aria-live="polite"
              className={cx(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption-1-medium whitespace-nowrap",
                statusMeta.pillClass,
              )}
            >
              <span
                aria-hidden
                className={cx("size-2 shrink-0 rounded-full", statusMeta.dotClass)}
              />
              <span>{statusMeta.label}</span>
            </span>

            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiRefreshLine}
              disabled={isReplaying}
              aria-busy={isReplaying}
              onClick={onReplayReveal}
              className="shrink-0"
            >
              Replay Reveal
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
