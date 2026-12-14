import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cx } from "@/utils/cx";

export interface SkeletonRevealProps {
  /** Controls whether the skeleton placeholder or resolved content is shown. */
  isLoading: boolean;
  /** Placeholder geometry matching the resolved content layout. */
  skeleton: ReactNode;
  /** Resolved content revealed with the cross-fade/cross-blur transition. */
  children: ReactNode;
  className?: string;
  skeletonClassName?: string;
  contentClassName?: string;
}

/**
 * React wrapper for the transitions.dev `skeleton-reveal` pattern.
 * Stacks skeleton and content in the same grid slot so dimensions match
 * and async reveals occur without layout shift.
 */
export function SkeletonReveal({
  isLoading,
  skeleton,
  children,
  className,
  skeletonClassName,
  contentClassName,
}: SkeletonRevealProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const skeletonRef = useRef<HTMLDivElement>(null);
  const wasLoadingRef = useRef(isLoading);

  const isRevealed = !isLoading;

  useLayoutEffect(() => {
    const root = rootRef.current;
    const skel = skeletonRef.current;
    if (!root || !skel) return;

    const wasLoading = wasLoadingRef.current;
    wasLoadingRef.current = isLoading;

    if (!isLoading) {
      skel.classList.remove("is-pulsing");
      return;
    }

    if (!wasLoading) {
      // Snap back to loading state immediately before restarting the pulse.
      root.classList.add("is-resetting");
      skel.classList.remove("is-pulsing");
      void skel.offsetWidth;
      root.classList.remove("is-resetting");
    }

    skel.classList.add("is-pulsing");
  }, [isLoading]);

  return (
    <div
      ref={rootRef}
      className={cx("t-skel", isRevealed && "is-revealed", className)}
      data-state={isLoading ? "loading" : "ready"}
      aria-busy={isLoading}
    >
      <div
        ref={skeletonRef}
        className={cx("t-skel-skeleton flex flex-col", skeletonClassName)}
        aria-hidden={!isLoading}
      >
        {skeleton}
      </div>
      <div
        className={cx("t-skel-content min-w-0", contentClassName)}
        aria-hidden={isLoading}
      >
        {children}
      </div>
    </div>
  );
}
