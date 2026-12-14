import { useEffect, useMemo, useRef, useState } from "react";
import {
  RiAlertLine,
  RiCloseLine,
  RiFullscreenLine,
  RiMapPinLine,
  RiRadarLine,
  RiSeedlingLine,
  RiShieldCheckLine,
} from "@remixicon/react";
import { Chip, type ChipColor } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { Divider } from "@/components/base/divider/divider";
import { Skeleton } from "@/components/base/skeleton/skeleton";
import { Switch } from "@/components/base/switch/switch";
import { BhoomiGlassCard, ImageCompare } from "@/components/ui";
import type { SentinelImageryMetadata } from "@/services/bhoomiApi";
import { cx } from "@/utils/cx";
import type {
  ForestSectorFeature,
  MapTimeframe,
  SectorStatus,
} from "./sectors";

const STATUS_BADGE: Record<
  SectorStatus,
  { label: string; color: ChipColor }
> = {
  healthy: { label: "Healthy Canopy", color: "lime" },
  warning: { label: "Elevated Alert", color: "yellow" },
  critical: { label: "Critical Alert", color: "rose" },
};

type NdviSeverity = {
  readonly label: string;
  readonly chipColor: ChipColor;
  readonly textClass: string;
  readonly fillClass: string;
};

function getNdviSeverity(ndviDelta: number): NdviSeverity {
  if (ndviDelta <= -0.15) {
    return {
      label: "Severe Canopy Loss",
      chipColor: "rose",
      textClass: "text-alert-critical",
      fillClass: "bg-alert-critical",
    };
  }
  if (ndviDelta <= -0.05) {
    return {
      label: "Moderate Stress",
      chipColor: "yellow",
      textClass: "text-alert-warning",
      fillClass: "bg-alert-warning",
    };
  }
  return {
    label: "Stable / Recovery",
    chipColor: "lime",
    textClass: "text-canopy",
    fillClass: "bg-canopy",
  };
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function formatSignedNdvi(value: number): string {
  const formatted = Math.abs(value).toFixed(2);
  if (value > 0) return `+${formatted}`;
  if (value < 0) return `-${formatted}`;
  return "0.00";
}

function SatelliteTerrainScene({
  variant,
  sectorId,
  sectorName,
  status,
  canopyCoverPct,
}: {
  variant: "before" | "after";
  sectorId: string;
  sectorName: string;
  status: SectorStatus;
  canopyCoverPct: number;
}) {
  const isBefore = variant === "before";
  const isAlertState =
    !isBefore && (status === "warning" || status === "critical");

  const seed = sectorId.charCodeAt(sectorId.length - 1) % 4;
  const shiftX = seed * 10 - 15;
  const shiftY = (seed % 2) * 8 - 4;

  return (
    <svg
      viewBox="0 0 320 200"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label={`${sectorName} ${isBefore ? "baseline canopy" : "current Sentinel-2 imagery"}`}
      className="block size-full"
    >
      <defs>
        <linearGradient
          id={`ground-${sectorId}-${variant}`}
          x1="0"
          y1="0"
          x2="1"
          y2="1"
        >
          <stop offset="0%" stopColor="#0b1210" />
          <stop offset="55%" stopColor="#10211a" />
          <stop offset="100%" stopColor="#0d1714" />
        </linearGradient>
        <radialGradient
          id={`canopy-${sectorId}-${variant}`}
          cx="50%"
          cy="50%"
          r="65%"
        >
          <stop
            offset="0%"
            stopColor={isAlertState ? "#065f46" : "#10b981"}
            stopOpacity={isBefore ? 0.52 : 0.38}
          />
          <stop offset="100%" stopColor="#064e3b" stopOpacity="0.1" />
        </radialGradient>
      </defs>

      <rect
        width="320"
        height="200"
        fill={`url(#ground-${sectorId}-${variant})`}
      />
      <rect
        width="320"
        height="200"
        fill={`url(#canopy-${sectorId}-${variant})`}
      />

      {/* Dense emerald canopy clusters */}
      <g
        transform={`translate(${shiftX}, ${shiftY})`}
        opacity={isBefore ? 0.92 : isAlertState ? 0.58 : 0.96}
      >
        <path
          d="M-20 42 Q 48 16 112 46 T 242 36 T 340 52 L 340 164 Q 246 184 166 158 T -20 172 Z"
          fill="#064e3b"
        />
        <ellipse cx="74" cy="76" rx="54" ry="34" fill="#047857" opacity="0.85" />
        <ellipse cx="186" cy="64" rx="68" ry="38" fill="#059669" opacity="0.72" />
        <ellipse cx="268" cy="112" rx="58" ry="42" fill="#047857" opacity="0.8" />
        <ellipse cx="118" cy="134" rx="62" ry="36" fill="#065f46" opacity="0.88" />
        <circle cx="62" cy="68" r="18" fill="#10b981" opacity="0.48" />
        <circle cx="174" cy="54" r="22" fill="#34d399" opacity="0.34" />
        <circle cx="252" cy="108" r="20" fill="#10b981" opacity="0.42" />
        <circle cx="104" cy="138" r="16" fill="#10b981" opacity="0.4" />
      </g>

      {/* Exposed bare earth clearing scar in disturbed after-imagery */}
      {isAlertState ? (
        <g transform={`translate(${shiftX}, ${shiftY})`}>
          <path
            d="M 142 198 L 166 132 L 214 92"
            fill="none"
            stroke="#92400e"
            strokeWidth="2.4"
            opacity="0.8"
          />
          <path
            d="M 138 78 L 194 68 L 222 104 L 196 134 L 146 122 Z"
            fill="#1f1a16"
            opacity="0.82"
          />
          {status === "critical" ? (
            <path
              d="M 218 118 L 254 114 L 266 144 L 228 152 Z"
              fill="#1f1a16"
              opacity="0.78"
            />
          ) : null}
        </g>
      ) : null}

      {/* Co-registered tributary river across both frames */}
      <path
        d="M -10 156 C 64 132, 114 96, 178 112 C 232 125, 268 74, 332 58"
        fill="none"
        stroke="#0f766e"
        strokeWidth="6"
        strokeLinecap="round"
        opacity="0.72"
      />
      <path
        d="M -10 156 C 64 132, 114 96, 178 112 C 232 125, 268 74, 332 58"
        fill="none"
        stroke="#2dd4bf"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.4"
      />

      {/* Co-registered Sentinel-2 spatial coordinate grid */}
      <g stroke="rgba(242, 246, 244, 0.14)" strokeWidth="0.75">
        <line x1="80" y1="0" x2="80" y2="200" />
        <line x1="160" y1="0" x2="160" y2="200" />
        <line x1="240" y1="0" x2="240" y2="200" />
        <line x1="0" y1="66" x2="320" y2="66" />
        <line x1="0" y1="133" x2="320" y2="133" />
      </g>

      {/* Bottom telemetry bar */}
      <g fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fontSize="9">
        <rect
          x="10"
          y="174"
          width="116"
          height="16"
          rx="4"
          fill="rgba(11, 18, 16, 0.72)"
        />
        <text x="16" y="185" fill="#f2f6f4" opacity="0.85">
          {isBefore
            ? "S2-L2A · BASELINE"
            : `S2-L2A · ${canopyCoverPct.toFixed(0)}% CANOPY`}
        </text>
      </g>
    </svg>
  );
}

function UnetMaskOverlay({
  sectorId,
  status,
}: {
  sectorId: string;
  status: SectorStatus;
}) {
  const seed = sectorId.charCodeAt(sectorId.length - 1) % 4;
  const shiftX = seed * 10 - 15;
  const shiftY = (seed % 2) * 8 - 4;
  const primaryFill =
    status === "critical"
      ? "rgba(239, 68, 68, 0.52)"
      : status === "warning"
        ? "rgba(245, 158, 11, 0.48)"
        : "rgba(245, 158, 11, 0.28)";

  return (
    <svg
      viewBox="0 0 320 200"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className="block size-full"
    >
      <g transform={`translate(${shiftX}, ${shiftY})`}>
        {status === "healthy" ? (
          <path
            d="M 196 54 L 214 50 L 220 68 L 202 74 Z"
            fill={primaryFill}
            stroke="#fca5a5"
            strokeWidth="1.2"
          />
        ) : (
          <>
            <path
              d="M 136 79 L 168 65 L 196 70 L 224 103 L 204 136 L 168 131 L 143 118 Z"
              fill={primaryFill}
              stroke="#fca5a5"
              strokeWidth="1.4"
            />
            <path
              d="M 218 119 L 253 113 L 268 142 L 241 155 L 224 146 Z"
              fill={
                status === "critical"
                  ? "rgba(239, 68, 68, 0.44)"
                  : "rgba(245, 158, 11, 0.36)"
              }
              stroke="#fca5a5"
              strokeWidth="1.2"
            />
            {status === "critical" ? (
              <path
                d="M 98 112 L 122 106 L 130 132 L 104 138 Z"
                fill="rgba(245, 158, 11, 0.42)"
                stroke="#fca5a5"
                strokeWidth="1.1"
              />
            ) : null}
          </>
        )}
      </g>
    </svg>
  );
}

function InspectorSkeleton({ loadingLabel }: { loadingLabel?: string }) {
  return (
    <div className="flex flex-col gap-3.5">
      {loadingLabel ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-xl border border-canopy/30 bg-canopy-subtle px-3 py-2 text-caption-1-medium text-canopy"
        >
          <span
            aria-hidden
            className="size-2 shrink-0 animate-pulse rounded-full bg-canopy"
          />
          <span>{loadingLabel}</span>
        </div>
      ) : null}

      <div className="flex flex-col gap-3.5" aria-hidden="true">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton shape="text" className="h-6 w-4/5" />
            <Skeleton shape="text" className="h-4 w-1/2" />
          </div>
          <Skeleton shape="rect" className="h-6 w-24 rounded-md" />
        </div>

        <Skeleton shape="rect" className="aspect-[16/11] w-full rounded-[14px]" />

        {/* U-Net control bar placeholder */}
        <Skeleton shape="rect" className="h-[46px] w-full rounded-xl" />

        {/* NDVI Delta readout placeholder */}
        <Skeleton shape="rect" className="h-[136px] w-full rounded-2xl" />

        <div className="grid grid-cols-2 gap-2.5">
          <Skeleton shape="rect" className="h-[74px] w-full" />
          <Skeleton shape="rect" className="h-[74px] w-full" />
        </div>

        <Divider />

        <Skeleton shape="rect" className="h-[76px] w-full" />
        <Skeleton shape="rect" className="h-[92px] w-full" />
        <Skeleton shape="text" className="h-4 w-3/4" />
      </div>
    </div>
  );
}

export interface RegionInspectorProps {
  sector: ForestSectorFeature | null;
  imagery?: SentinelImageryMetadata;
  statusNote?: string;
  loadingLabel?: string;
  onCloseMobile?: () => void;
  timeframe: MapTimeframe;
  isLoading: boolean;
  className?: string;
}

export function RegionInspector({
  sector,
  imagery,
  statusNote,
  loadingLabel,
  onCloseMobile,
  timeframe,
  isLoading,
  className,
}: RegionInspectorProps) {
  const snapshot = sector?.properties.byTimeframe[timeframe] ?? null;
  const badge = snapshot ? STATUS_BADGE[snapshot.status] : null;

  const [showUnetMask, setShowUnetMask] = useState<boolean>(true);
  const [maskOpacity, setMaskOpacity] = useState<number>(65);
  const [isTheaterOpen, setIsTheaterOpen] = useState<boolean>(false);

  const compareWrapRef = useRef<HTMLDivElement>(null);
  const [compareWidth, setCompareWidth] = useState<number>(420);

  const modalWrapRef = useRef<HTMLDivElement>(null);
  const [modalCompareWidth, setModalCompareWidth] = useState<number>(860);

  useEffect(() => {
    const node = compareWrapRef.current;
    if (!node) return;

    const updateWidth = (measured: number) => {
      const next = Math.max(240, Math.round(measured));
      setCompareWidth((prev) => (prev === next ? prev : next));
    };

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      if (entry.contentRect.width > 0) {
        updateWidth(entry.contentRect.width);
      }
    });

    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, [sector?.properties.id]);

  useEffect(() => {
    if (!isTheaterOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsTheaterOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isTheaterOpen]);

  useEffect(() => {
    if (!isTheaterOpen) return;
    const node = modalWrapRef.current;
    if (!node) return;

    const updateWidth = (measured: number) => {
      const next = Math.min(900, Math.max(260, Math.round(measured)));
      setModalCompareWidth((prev) => (prev === next ? prev : next));
    };

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      if (entry.contentRect.width > 0) {
        updateWidth(entry.contentRect.width);
      }
    });

    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [isTheaterOpen]);

  const compareHeight = Math.round(compareWidth * 0.72);
  const modalCompareHeight = Math.min(560, Math.round(modalCompareWidth * 0.625));
  const beforeLabel =
    sector?.properties.beforeLabel ?? imagery?.beforeLabel ?? "2024 Baseline";
  const afterLabel =
    sector?.properties.afterLabel ?? imagery?.afterLabel ?? "2026 Current";
  const beforeImageUrl =
    sector?.properties.beforeImageUrl ?? imagery?.beforeImageUrl;
  const afterImageUrl =
    sector?.properties.afterImageUrl ?? imagery?.afterImageUrl;

  const unetMaskUrl = imagery?.unetMaskUrl ?? snapshot?.unetMaskUrl;
  const unetConfidence =
    imagery?.unetConfidence ?? snapshot?.unetConfidence ?? 0.94;
  const ndviBaseline =
    imagery?.ndviBaseline ?? snapshot?.ndviBaseline ?? 0.78;
  const ndviCurrent =
    imagery?.ndviCurrent ?? snapshot?.ndviCurrent ?? snapshot?.ndviMean ?? 0.41;
  const ndviDelta =
    imagery?.ndviDelta ??
    snapshot?.ndviDelta ??
    Number((ndviCurrent - ndviBaseline).toFixed(2));

  const ndviSeverity = getNdviSeverity(ndviDelta);
  const baselinePct = clampUnit(ndviBaseline) * 100;
  const currentPct = clampUnit(ndviCurrent) * 100;
  const spanStartPct = Math.min(baselinePct, currentPct);
  const spanWidthPct = Math.max(2, Math.abs(currentPct - baselinePct));

  const beforeNode = useMemo(() => {
    if (!sector || !snapshot) return null;
    if (beforeImageUrl && afterImageUrl) {
      return (
        <img
          className="cmp-img"
          src={beforeImageUrl}
          alt={`${sector.properties.name} ${beforeLabel}`}
          draggable={false}
        />
      );
    }
    return (
      <SatelliteTerrainScene
        variant="before"
        sectorId={sector.properties.id}
        sectorName={sector.properties.name}
        status={snapshot.status}
        canopyCoverPct={sector.properties.byTimeframe["2024"].canopyCoverPct}
      />
    );
  }, [afterImageUrl, beforeImageUrl, beforeLabel, sector, snapshot]);

  const afterNode = useMemo(() => {
    if (!sector || !snapshot) return null;
    return (
      <div className="relative size-full">
        {beforeImageUrl && afterImageUrl ? (
          <img
            className="cmp-img"
            src={afterImageUrl}
            alt={`${sector.properties.name} ${afterLabel}`}
            draggable={false}
          />
        ) : (
          <SatelliteTerrainScene
            variant="after"
            sectorId={sector.properties.id}
            sectorName={sector.properties.name}
            status={snapshot.status}
            canopyCoverPct={snapshot.canopyCoverPct}
          />
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            opacity: showUnetMask ? maskOpacity / 100 : 0,
            transition: "opacity 160ms ease",
          }}
        >
          {unetMaskUrl ? (
            <img
              className="cmp-img"
              src={unetMaskUrl}
              alt=""
              draggable={false}
            />
          ) : (
            <UnetMaskOverlay
              sectorId={sector.properties.id}
              status={snapshot.status}
            />
          )}
        </div>
      </div>
    );
  }, [
    afterImageUrl,
    afterLabel,
    beforeImageUrl,
    maskOpacity,
    sector,
    showUnetMask,
    snapshot,
    unetMaskUrl,
  ]);

  return (
    <aside
      aria-label="Sector inspection details"
      className={cx("h-full", className)}
    >
      <BhoomiGlassCard
        title="Region Inspector"
        subtitle="Click any map polygon or coordinate to inspect"
        headerAction={
          <div className="flex items-center gap-1.5">
            <Chip variant="caption" color="soft">
              {timeframe}
            </Chip>
            {onCloseMobile ? (
              <Button
                variant="secondary"
                size="small"
                leadingIcon={RiCloseLine}
                onClick={onCloseMobile}
                aria-label="Close inspector drawer"
                className="lg:hidden"
              />
            ) : null}
          </div>
        }
        isLoading={isLoading}
        skeleton={<InspectorSkeleton loadingLabel={loadingLabel} />}
        className="h-full"
      >
        {sector && snapshot && badge ? (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h3 className="truncate text-title-3-semibold text-text-primary">
                  {sector.properties.name}
                </h3>
                <p className="text-caption-1-regular text-text-tertiary">
                  {sector.properties.id} · {sector.properties.watershed}
                </p>
              </div>
              <Chip variant="caption" color={badge.color}>
                {badge.label}
              </Chip>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption-1-medium text-text-tertiary">
                  Sentinel-2 Before / After Comparison
                </span>
                <Button
                  variant="secondary"
                  size="small"
                  leadingIcon={RiFullscreenLine}
                  onClick={() => setIsTheaterOpen(true)}
                  aria-label="Expand View"
                >
                  Expand View
                </Button>
              </div>

              {statusNote ? (
                <div
                  role="status"
                  className="rounded-xl border border-alert-warning/40 bg-alert-warning-subtle px-3 py-2 text-caption-1-medium text-alert-warning"
                >
                  {statusNote}
                </div>
              ) : null}

              <div
                ref={compareWrapRef}
                dir="ltr"
                className="w-full overflow-hidden rounded-[14px] border border-separator-border"
              >
                <ImageCompare
                  w={compareWidth}
                  h={compareHeight}
                  corner={14}
                  tags={[beforeLabel, afterLabel]}
                  before={beforeNode}
                  after={afterNode}
                />
              </div>
            </div>

            {/* U-Net Mask Toggle & Opacity Control Bar */}
            <div className="bhoomi-unet-accent flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-separator-border bg-background-secondary-default px-3 py-2">
              <div className="flex items-center gap-2">
                <Switch
                  size="sm"
                  isSelected={showUnetMask}
                  onChange={setShowUnetMask}
                  className="[&>span:last-child]:text-caption-1-semibold"
                >
                  U-Net Mask
                </Switch>
                <Chip
                  variant="caption"
                  color={showUnetMask ? "rose" : "soft"}
                >
                  {Math.round(unetConfidence * 100)}% conf.
                </Chip>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={maskOpacity}
                  disabled={!showUnetMask}
                  onChange={(event) =>
                    setMaskOpacity(Number(event.target.value))
                  }
                  aria-label="U-Net mask opacity"
                  className={cx(
                    "h-1.5 w-20 cursor-pointer accent-alert-critical outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                    !showUnetMask && "cursor-not-allowed opacity-40",
                  )}
                />
                <span
                  className={cx(
                    "w-9 text-end text-caption-1-medium tabular-nums",
                    showUnetMask ? "text-text-primary" : "text-text-tertiary",
                  )}
                >
                  {maskOpacity}%
                </span>
              </div>
            </div>

            {/* NDVI Delta Readout Panel */}
            <div className="flex flex-col gap-3 rounded-2xl border border-mineral-border bg-background-secondary-default p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-caption-1-semibold text-text-secondary">
                  NDVI Vegetation Index
                </span>
                <Chip variant="caption" color={ndviSeverity.chipColor}>
                  {ndviSeverity.label}
                </Chip>
              </div>

              <div className="grid grid-cols-3 gap-2 tabular-nums">
                <div className="flex flex-col gap-0.5 rounded-lg border border-separator-border bg-background-primary-default px-2.5 py-2">
                  <span className="text-caption-2-medium text-text-tertiary">
                    Baseline
                  </span>
                  <span className="text-body-medium text-text-primary">
                    {ndviBaseline.toFixed(2)}
                  </span>
                </div>

                <div className="flex flex-col gap-0.5 rounded-lg border border-separator-border bg-background-primary-default px-2.5 py-2">
                  <span className="text-caption-2-medium text-text-tertiary">
                    Current
                  </span>
                  <span className="text-body-medium text-text-primary">
                    {ndviCurrent.toFixed(2)}
                  </span>
                </div>

                <div className="flex flex-col gap-0.5 rounded-lg border border-separator-border bg-background-primary-default px-2.5 py-2">
                  <span className="text-caption-2-medium text-text-tertiary">
                    Delta (Δ)
                  </span>
                  <span
                    className={cx(
                      "text-body-semibold",
                      ndviSeverity.textClass,
                    )}
                  >
                    {formatSignedNdvi(ndviDelta)}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <div
                  dir="ltr"
                  className="relative h-1.5 w-full rounded-full bg-background-tertiary-default"
                  aria-label={`NDVI baseline ${ndviBaseline.toFixed(2)} to current ${ndviCurrent.toFixed(2)}`}
                >
                  <span
                    aria-hidden
                    className={cx(
                      "absolute inset-y-0 rounded-full opacity-75",
                      ndviSeverity.fillClass,
                    )}
                    style={{
                      left: `${spanStartPct}%`,
                      width: `${spanWidthPct}%`,
                    }}
                  />
                  <span
                    aria-hidden
                    className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-text-secondary ring-2 ring-background-secondary-default"
                    style={{ left: `${baselinePct}%` }}
                  />
                  <span
                    aria-hidden
                    className={cx(
                      "absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background-secondary-default",
                      ndviSeverity.fillClass,
                    )}
                    style={{ left: `${currentPct}%` }}
                  />
                </div>
                <div
                  dir="ltr"
                  className="flex items-center justify-between text-caption-2-regular text-text-tertiary tabular-nums"
                >
                  <span>0.0</span>
                  <span>0.5</span>
                  <span>1.0</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default p-3">
                <span className="inline-flex items-center gap-1 text-caption-1-medium text-text-tertiary">
                  <RiMapPinLine className="size-3.5 shrink-0" aria-hidden />
                  Coordinates
                </span>
                <span
                  dir="ltr"
                  className="text-body-2-medium text-text-primary tabular-nums"
                >
                  {sector.properties.coordinatesLabel}
                </span>
                <span className="text-caption-1-regular text-text-tertiary tabular-nums">
                  {sector.properties.areaHa.toLocaleString("en-US")} ha sector
                </span>
              </div>

              <div className="flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default p-3">
                <span className="inline-flex items-center gap-1 text-caption-1-medium text-text-tertiary">
                  <RiAlertLine className="size-3.5 shrink-0" aria-hidden />
                  Est. Hectare Loss
                </span>
                <span className="text-body-2-medium text-text-primary tabular-nums">
                  {snapshot.estimatedLossHa.toLocaleString("en-US")} ha
                </span>
                <span className="text-caption-1-regular text-text-tertiary tabular-nums">
                  {snapshot.canopyCoverPct.toFixed(1)}% canopy · NDVI{" "}
                  {ndviCurrent.toFixed(2)}
                </span>
              </div>
            </div>

            <Divider />

            <div className="flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default p-3">
              <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-text-secondary">
                <RiShieldCheckLine
                  className="size-3.5 shrink-0 text-alert-warning"
                  aria-hidden
                />
                Primary Driver
              </span>
              <p className="text-body-2-regular text-text-primary">
                {snapshot.primaryDriver}
              </p>
            </div>

            <div className="flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default p-3">
              <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-canopy">
                <RiSeedlingLine className="size-3.5 shrink-0" aria-hidden />
                Recommended Intervention
              </span>
              <p className="text-body-2-regular text-text-secondary">
                {snapshot.recommendedIntervention}
              </p>
            </div>

            {imagery ? (
              <p className="inline-flex items-center gap-1.5 text-caption-1-regular text-text-tertiary tabular-nums">
                <RiRadarLine className="size-3.5 shrink-0" aria-hidden />
                <span dir="ltr">{imagery.sceneId}</span> ·{" "}
                {imagery.unetModelVersion} ({imagery.maskConfidencePct.toFixed(1)}
                % mask conf.)
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-body-regular text-text-secondary">
            Select a forest polygon on the map to inspect coordinates, estimated
            hectare loss, primary driver, and recommended interventions.
          </p>
        )}
      </BhoomiGlassCard>

      {isTheaterOpen && sector && snapshot && badge ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${sector.properties.name} expanded satellite comparison`}
          onClick={() => setIsTheaterOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(event) => event.stopPropagation()}
            className="flex max-h-[92vh] w-[92vw] max-w-[960px] flex-col gap-3.5 overflow-y-auto rounded-3xl border border-mineral-border bg-background-primary-default p-4 shadow-card sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h3 className="truncate text-title-3-semibold text-text-primary">
                  {sector.properties.name}
                </h3>
                <p className="text-caption-1-regular text-text-tertiary">
                  {sector.properties.id} · {sector.properties.coordinatesLabel} ·{" "}
                  {beforeLabel} vs. {afterLabel}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Chip variant="caption" color={badge.color}>
                  {badge.label}
                </Chip>
                <Button
                  variant="secondary"
                  size="small"
                  leadingIcon={RiCloseLine}
                  onClick={() => setIsTheaterOpen(false)}
                  aria-label="Close expanded view"
                >
                  Close
                </Button>
              </div>
            </div>

            <div
              ref={modalWrapRef}
              dir="ltr"
              className="mx-auto w-full max-w-[900px] overflow-hidden rounded-[14px] border border-separator-border"
            >
              <ImageCompare
                w={modalCompareWidth}
                h={modalCompareHeight}
                corner={14}
                tags={[beforeLabel, afterLabel]}
                before={beforeNode}
                after={afterNode}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="bhoomi-unet-accent flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-separator-border bg-background-secondary-default px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <Switch
                    size="sm"
                    isSelected={showUnetMask}
                    onChange={setShowUnetMask}
                    className="[&>span:last-child]:text-caption-1-semibold"
                  >
                    U-Net Mask
                  </Switch>
                  <Chip
                    variant="caption"
                    color={showUnetMask ? "rose" : "soft"}
                  >
                    {Math.round(unetConfidence * 100)}% conf.
                  </Chip>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={maskOpacity}
                    disabled={!showUnetMask}
                    onChange={(event) =>
                      setMaskOpacity(Number(event.target.value))
                    }
                    aria-label="Modal U-Net mask opacity"
                    className={cx(
                      "h-1.5 w-24 cursor-pointer accent-alert-critical outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      !showUnetMask && "cursor-not-allowed opacity-40",
                    )}
                  />
                  <span
                    className={cx(
                      "w-9 text-end text-caption-1-medium tabular-nums",
                      showUnetMask ? "text-text-primary" : "text-text-tertiary",
                    )}
                  >
                    {maskOpacity}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 rounded-xl border border-mineral-border bg-background-secondary-default p-2.5 tabular-nums">
                <div className="flex flex-col gap-0.5 rounded-lg border border-separator-border bg-background-primary-default px-2.5 py-1.5">
                  <span className="text-caption-2-medium text-text-tertiary">
                    Baseline
                  </span>
                  <span className="text-body-medium text-text-primary">
                    {ndviBaseline.toFixed(2)}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5 rounded-lg border border-separator-border bg-background-primary-default px-2.5 py-1.5">
                  <span className="text-caption-2-medium text-text-tertiary">
                    Current
                  </span>
                  <span className="text-body-medium text-text-primary">
                    {ndviCurrent.toFixed(2)}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5 rounded-lg border border-separator-border bg-background-primary-default px-2.5 py-1.5">
                  <span className="text-caption-2-medium text-text-tertiary">
                    Delta (Δ)
                  </span>
                  <span
                    className={cx(
                      "text-body-semibold",
                      ndviSeverity.textClass,
                    )}
                  >
                    {formatSignedNdvi(ndviDelta)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </aside>
  );
}
