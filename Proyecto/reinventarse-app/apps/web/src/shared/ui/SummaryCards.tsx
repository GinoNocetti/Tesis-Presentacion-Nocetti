import type { ReactNode } from "react";
import {
  AdministrativeIconView,
  type AdministrativeIcon,
} from "./AdministrativeUi.js";
import { formatArgentineMoney, wholeNumber } from "./format-display.js";
import "./summary-cards.css";

type SummaryTone =
  "brand" | "neutral" | "success" | "critical" | "warning" | "info" | "violet";

type SummaryMetric = {
  readonly label: string;
  readonly icon?: AdministrativeIcon | undefined;
  readonly tone?: SummaryTone | undefined;
  readonly iconTone?: SummaryTone;
} & (
  | { readonly value: number | string | undefined }
  | { readonly description: string }
);

export interface SummaryCardDefinition {
  readonly title: string;
  readonly icon?: AdministrativeIcon;
  readonly tone?: SummaryTone;
  readonly width?: "compact" | "wide";
  readonly primary?: SummaryMetric;
  readonly note?: string;
  readonly metrics: readonly SummaryMetric[];
}

function SummaryMetrics({
  metrics,
  loading,
  primary = false,
}: {
  readonly metrics: readonly SummaryMetric[];
  readonly loading: boolean;
  readonly primary?: boolean;
}) {
  return (
    <dl
      className="summary-card__metrics"
      data-single={metrics.length === 1}
      data-four={metrics.length === 4 || undefined}
      data-five={metrics.length === 5 || undefined}
      data-primary={primary || undefined}
    >
      {metrics.map((metric) => {
        const { label, icon, tone, iconTone } = metric;
        const iconBadge = icon && (
          <span className="summary-card__icon" data-tone={iconTone}>
            <AdministrativeIconView name={icon} />
          </span>
        );
        if ("description" in metric) {
          return (
            <div className="summary-card__metric" data-tone={tone} key={label}>
              <dt className="summary-card__metric-heading">
                {iconBadge}
                {label}
              </dt>
              <dd className="summary-card__metric-description">
                {metric.description}
              </dd>
            </div>
          );
        }
        const { value } = metric;
        return (
          <div className="summary-card__metric" data-tone={tone} key={label}>
            <dt className={primary ? "visually-hidden" : undefined}>{label}</dt>
            <dd data-amount={typeof value === "string" || undefined}>
              {iconBadge}
              {loading ? (
                <span
                  className="summary-card__placeholder"
                  aria-hidden="true"
                />
              ) : value === undefined ? (
                <span aria-label="Dato no disponible">—</span>
              ) : (
                <span>
                  {typeof value === "number"
                    ? wholeNumber.format(value)
                    : formatArgentineMoney(value)}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function SummaryCards({
  label,
  cards,
  loading = false,
  message,
  proportional = false,
  neutralValues = false,
}: {
  readonly label: string;
  readonly cards: readonly SummaryCardDefinition[];
  readonly loading?: boolean;
  readonly message?: ReactNode;
  readonly proportional?: boolean;
  readonly neutralValues?: boolean;
}) {
  return (
    <section
      className="summary-cards"
      aria-label={label}
      data-proportional={proportional || undefined}
      data-neutral-values={neutralValues || undefined}
    >
      {loading && (
        <p className="visually-hidden" role="status">
          Cargando indicadores…
        </p>
      )}
      <div className="summary-cards__grid" aria-busy={loading}>
        {cards.map(({ title, icon, tone, width, primary, note, metrics }) => (
          <article
            className="summary-card"
            key={title}
            data-tone={tone}
            data-width={width}
          >
            <h2 className="summary-card__title">
              {icon && (
                <span className="summary-card__icon">
                  <AdministrativeIconView name={icon} />
                </span>
              )}
              {title}
            </h2>
            {primary && (
              <SummaryMetrics metrics={[primary]} loading={loading} primary />
            )}
            {metrics.length > 0 && <SummaryMetrics metrics={metrics} loading={loading} />}
            {note && <p className="summary-card__note">{note}</p>}
          </article>
        ))}
      </div>
      {message}
    </section>
  );
}
