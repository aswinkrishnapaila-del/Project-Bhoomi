import { Component, type ErrorInfo, type ReactNode } from "react";
import { RiAlertLine, RiRefreshLine } from "@remixicon/react";
import { Chip } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { cx } from "@/utils/cx";

export interface ErrorBoundaryProps {
  children: ReactNode;
  title?: string;
  description?: string;
  onReset?: () => void;
  resetKeys?: readonly unknown[];
  className?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
  prevResetKeys?: readonly unknown[];
}

function haveResetKeysChanged(
  prevKeys?: readonly unknown[],
  nextKeys?: readonly unknown[],
): boolean {
  if (prevKeys === nextKeys) return false;
  if (!prevKeys || !nextKeys) return true;
  if (prevKeys.length !== nextKeys.length) return true;
  return prevKeys.some((key, index) => !Object.is(key, nextKeys[index]));
}

/**
 * React Error Boundary presenting a high-contrast BoardUI recovery card when
 * a dashboard section or map layer throws during rendering.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  public state: ErrorBoundaryState;

  public constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: null,
      prevResetKeys: props.resetKeys,
    };
  }

  public static getDerivedStateFromError(
    error: Error,
  ): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error.message || "Unexpected rendering error.",
    };
  }

  public static getDerivedStateFromProps(
    props: ErrorBoundaryProps,
    state: ErrorBoundaryState,
  ): Partial<ErrorBoundaryState> | null {
    if (!haveResetKeysChanged(state.prevResetKeys, props.resetKeys)) {
      return null;
    }

    return {
      prevResetKeys: props.resetKeys,
      ...(state.hasError ? { hasError: false, errorMessage: null } : {}),
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Project Bhoomi boundary caught error:", error, info);
  }

  private handleReset = (): void => {
    this.setState({
      hasError: false,
      errorMessage: null,
      prevResetKeys: this.props.resetKeys,
    });
    this.props.onReset?.();
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const {
      title = "Section Unavailable",
      description = "This telemetry module encountered an unexpected display error. Retry loading to restore the view.",
      className,
    } = this.props;

    return (
      <section
        role="alert"
        className={cx(
          "flex flex-col justify-between gap-4 rounded-3xl border border-border-error-default/40 bg-background-primary-default p-6 shadow-card",
          className,
        )}
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-error-default/40 bg-alert-critical-subtle text-alert-critical">
              <RiAlertLine className="size-4 shrink-0" aria-hidden />
            </span>
            <Chip variant="caption" color="rose">
              Recovery Fallback
            </Chip>
          </div>

          <div className="flex flex-col gap-1">
            <h2 className="text-title-3-semibold text-text-primary">{title}</h2>
            <p className="text-body-2-regular text-text-secondary">
              {description}
            </p>
            {this.state.errorMessage ? (
              <p className="mt-1 text-caption-1-regular text-text-tertiary">
                {this.state.errorMessage}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center justify-start">
          <Button
            variant="secondary"
            size="small"
            leadingIcon={RiRefreshLine}
            onClick={this.handleReset}
          >
            Retry Section
          </Button>
        </div>
      </section>
    );
  }
}
