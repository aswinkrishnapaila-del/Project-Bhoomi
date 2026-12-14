import type { ReactNode } from "react";
import { Glass, type GlassOptics, type GlassProps } from "@samasante/liquid-glass";
import { cx } from "@/utils/cx";
import { SkeletonReveal } from "./skeleton-reveal";

const DEFAULT_BHOOMI_OPTICS: Partial<GlassOptics> = {
  strength: 0.04,
  depth: 0.45,
  curvature: 0.3,
  dispersion: 0.25,
  frost: 2,
  brightness: -0.06,
  sheen: 0.24,
  glow: 0.08,
  specular: 0.75,
};

const DEFAULT_SKELETON = (
  <div className="flex flex-col gap-2.5" aria-hidden="true">
    <div className="h-4 w-2/5 rounded-md bg-background-tertiary-default" />
    <div className="h-7 w-3/4 rounded-lg bg-background-tertiary-default" />
    <div className="h-4 w-full rounded-md bg-background-secondary-default" />
  </div>
);

export interface BhoomiGlassCardProps
  extends Omit<GlassProps, "children" | "title"> {
  /** Async loading state forwarded to `<SkeletonReveal />`. */
  isLoading?: boolean;
  /** Custom skeleton matching the card's resolved content geometry. */
  skeleton?: ReactNode;
  /** Optional card heading rendered in the translucent glass header. */
  title?: ReactNode;
  /** Optional supporting caption rendered under `title`. */
  subtitle?: ReactNode;
  /** Optional trailing action slot in the card header. */
  headerAction?: ReactNode;
  /** Dense analytical content rendered inside the crisp BoardUI surface. */
  children: ReactNode;
  /** Classes applied to the outer `<Glass>` card shell. */
  className?: string;
  /** Classes applied to the inner high-contrast BoardUI data surface. */
  surfaceClassName?: string;
}

/**
 * Elevated liquid-glass container for Project Bhoomi analytical surfaces.
 * Uses `@samasante/liquid-glass` for the translucent rim/frost frame and a solid
 * high-contrast BoardUI surface inside so dense metrics and labels stay sharp.
 */
export function BhoomiGlassCard({
  isLoading = false,
  skeleton = DEFAULT_SKELETON,
  title,
  subtitle,
  headerAction,
  children,
  optics,
  style,
  className,
  surfaceClassName,
  ...glassProps
}: BhoomiGlassCardProps) {
  const hasHeader = Boolean(title || subtitle || headerAction);

  return (
    <Glass
      {...glassProps}
      optics={optics ? { ...DEFAULT_BHOOMI_OPTICS, ...optics } : DEFAULT_BHOOMI_OPTICS}
      style={{ display: "block", ...style }}
      className={cx(
        "w-full rounded-3xl border border-mineral-border bg-glass-surface p-2 text-start shadow-card",
        className,
      )}
    >
      <div className="relative flex flex-col gap-2">
        {hasHeader ? (
          <header className="flex items-start justify-between gap-3 px-2.5 pt-1.5 pb-0.5">
            <div className="flex min-w-0 flex-col gap-0.5">
              {title ? (
                <h2 className="text-headline-medium text-text-primary">{title}</h2>
              ) : null}
              {subtitle ? (
                <p className="text-body-2-regular text-text-secondary">{subtitle}</p>
              ) : null}
            </div>
            {headerAction ? <div className="shrink-0">{headerAction}</div> : null}
          </header>
        ) : null}

        <div
          className={cx(
            "rounded-2xl border border-separator-border bg-background-primary-default p-4 text-text-primary",
            surfaceClassName,
          )}
        >
          <SkeletonReveal isLoading={isLoading} skeleton={skeleton}>
            {children}
          </SkeletonReveal>
        </div>
      </div>
    </Glass>
  );
}
