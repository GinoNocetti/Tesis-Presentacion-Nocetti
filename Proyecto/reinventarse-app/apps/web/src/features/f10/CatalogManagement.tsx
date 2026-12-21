import { useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { useSession } from "../security/session-context.js";
import { ApiClientError, requestJson } from "../../shared/api-client.js";
import {
  ConfirmDialog,
  useFeedback,
  type ConfirmationRequest,
} from "../../shared/ui/Feedback.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import {
  CatalogManagementList,
  PublicationBadge,
  type CatalogListPosition,
} from "./CatalogManagementList.js";
import {
  managementApi as api,
  publicationRestriction,
  type PublicationDetailData as Detail,
  type PublicationEntry as Entry,
} from "./management-client.js";
import { PublicationGallery } from "./PublicationGallery.js";
import { discount } from "./ShopProducts.js";
import { itemUrl, money } from "./catalog-client.js";

import "./catalog-management.css";

function PublicationDetail({
  id,
  csrf,
  canInventory,
  listSearch,
}: {
  readonly id: string;
  readonly csrf: string;
  readonly canInventory: boolean;
  readonly listSearch: string;
}) {
  const cache = useQueryClient();
  const feedback = useFeedback();
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(
    null,
  );
  const [uncertain, setUncertain] = useState(false);
  const [savingGallery, setSavingGallery] = useState(false);
  const details = useQuery({
    queryKey: ["publication", "detail", id],
    staleTime: 0,
    queryFn: ({ signal }) => requestJson<Detail>(`${api}/${id}`, { signal }),
  });
  const detail = details.data;
  const write = useMutation({
    mutationFn(operation: { published: boolean; expectedVersion: number }) {
      return requestJson<Entry>(`${api}/${id}/publication`, {
        method: "PUT",
        headers: { "content-type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify(operation),
      });
    },
    onSuccess(_result, { published }) {
      feedback.notify({
        kind: "success",
        dismissible: false,
        recentOnly: true,
        title: published ? "Prenda publicada" : "Prenda despublicada",
        message: "El estado actualizado ya está disponible para consultar.",
      });
    },
    async onSettled(_result, error) {
      if (
        error instanceof ApiClientError &&
        (error.status === 0 || error.status >= 500)
      )
        setUncertain(true);
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["publication"] }),
        cache.invalidateQueries({ queryKey: ["f03"] }),
        cache.invalidateQueries({ queryKey: ["shop"] }),
      ]);
    },
  });
  const disabled = write.isPending || uncertain || savingGallery;
  const backLink = (
    <Link
      className="button button--quiet button--small catalog-admin-back"
      to={{ pathname: "/gestion/catalogo", search: listSearch }}
    >
      <AdministrativeIconView name="chevron-left" /> Volver
    </Link>
  );
  if (details.isPending)
    return (
      <section className="surface-card catalog-admin-detail-state">
        <p role="status">Cargando prenda…</p>
        {backLink}
      </section>
    );
  if (details.isError || !detail)
    return (
      <section className="surface-card catalog-admin-detail-state">
        <div role="alert">
          <p>{details.error?.message ?? "No pudimos cargar la prenda."}</p>
          <button type="button" onClick={() => void details.refetch()}>
            Reintentar
          </button>
        </div>
        {backLink}
      </section>
    );
  const available = detail.status === "available";
  const restriction = detail.published ? "" : publicationRestriction(detail);
  const cover = detail.photos[0];
  const attributes = [
    ["Código", detail.code],
    ["Nombre", detail.name],
    ["Categoría", detail.category],
    ["Subcategoría", detail.subcategory],
    ["Segmento", detail.segment],
    ["Tarifa", detail.tariffLabel],
    ["Talle", detail.size],
    ["Color físico", detail.color],
    ["Marca", detail.brand],
    [
      "Precio vigente",
      detail.quote
        ? money.format(detail.quote.basePriceCents / 100)
        : "Sin precio configurado",
    ],
    ...(detail.quote?.appliedCampaignName
      ? [
          ["Promoción", `${detail.quote.appliedCampaignName} (${discount.format(detail.quote.discountBasisPoints / 10_000)})`],
          ["Precio final", money.format(detail.quote.finalPriceCents / 100)],
        ]
      : []),
  ];
  return (
    <section
      className="surface-card"
      aria-labelledby="publication-detail-title"
    >
      <div className="catalog-admin-detail-heading">
        <div className="catalog-admin-thumb">
          {cover?.url && <img src={cover.url} alt="" width="88" height="88" />}
          <AdministrativeIconView name="layers" />
        </div>
        <div className="catalog-admin-detail-identity">
          <h2 id="publication-detail-title">
            {detail.name} <small>· {detail.code}</small>
          </h2>
          <p>
            {[detail.subcategory ?? detail.category, detail.segment]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <PublicationBadge entry={detail} />
          {restriction && <p id="publication-restriction">{restriction}</p>}
        </div>
        {backLink}
        <div className="page-actions">
          {available && (
            <button
              className={
                detail.published
                  ? "button button--quiet catalog-admin-secondary catalog-admin-button-warning"
                  : "button button--primary"
              }
              type="button"
              disabled={disabled || Boolean(restriction)}
              aria-describedby={
                restriction ? "publication-restriction" : undefined
              }
              onClick={() => {
                const published = !detail.published;
                setConfirmation({
                  title: published ? "Publicar prenda" : "Despublicar prenda",
                  message: published
                    ? "La foto, los atributos comerciales y el precio vigente quedarán visibles en la tienda."
                    : "La prenda dejará de aparecer en la tienda y su enlace público indicará que ya no está disponible.",
                  confirmLabel: published
                    ? "Confirmar publicación"
                    : "Confirmar despublicación",
                  onConfirm: () => {
                    setConfirmation(null);
                    write.mutate({
                      published,
                      expectedVersion: detail.version,
                    });
                  },
                });
              }}
            >
              {detail.published ? "Despublicar" : "Publicar"}
            </button>
          )}
          {detail.published && (
            <Link
              className="button button--quiet catalog-admin-secondary"
              to={itemUrl(detail.code)}
            >
              <AdministrativeIconView name="view" /> Ver en la tienda
            </Link>
          )}
          {canInventory && (
            <Link
              className="button button--quiet catalog-admin-secondary"
              to={`/gestion/inventario?prenda=${id}`}
            >
              <AdministrativeIconView name="inventory" /> Ver ficha de
              inventario
            </Link>
          )}
        </div>
      </div>
      {write.isPending && <p role="status">Guardando cambios…</p>}
      {write.isError && !uncertain && <p role="alert">{write.error.message}</p>}
      {uncertain && (
        <div role="alert">
          <p>
            El resultado del cambio es incierto. Consultá el estado actual antes
            de volver a intentarlo.
          </p>
          <button
            type="button"
            onClick={() => {
              void details.refetch().then((value) => {
                if (value.isSuccess) {
                  setUncertain(false);
                  write.reset();
                }
              });
            }}
          >
            Consultar estado actual
          </button>
        </div>
      )}
      <section
        className="catalog-admin-attributes"
        aria-labelledby="publication-attributes"
      >
        <h3 id="publication-attributes">Datos de la prenda</h3>
        <dl>
          {attributes.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value || "Sin indicar"}</dd>
            </div>
          ))}
        </dl>
      </section>
      <PublicationGallery
        detail={detail}
        csrf={csrf}
        publicationBusy={write.isPending || uncertain}
        onSaving={setSavingGallery}
      />
      <ConfirmDialog
        request={confirmation}
        onCancel={() => setConfirmation(null)}
      />
    </section>
  );
}

export function CatalogManagement() {
  const { session } = useSession();
  const [params, setParams] = useSearchParams();
  const [filterOpen, setFilterOpen] = useState(false);
  const id = params.get("prenda");
  const heading = useRef<HTMLHeadingElement>(null);
  const previousItem = useRef<string | null>(null);
  const listPositionRef = useRef<CatalogListPosition | null>(null);
  const allowed = Boolean(
    session &&
    (session.actor.role === "socia" ||
      session.actor.capabilities.includes("catalog.manage")),
  );
  const canInventory = Boolean(
    session &&
    (session.actor.role === "socia" ||
      session.actor.capabilities.includes("inventory.manage")),
  );
  useLayoutEffect(() => {
    if (!allowed || previousItem.current === id) return;
    previousItem.current = id;
    heading.current?.focus({ preventScroll: true });
    if (id) window.scrollTo({ top: 0, behavior: "instant" });
  }, [allowed, id]);

  if (!allowed || !session)
    return (
      <section className="surface-card">
        <h1>Catálogo público</h1>
        <p>Tu cuenta no tiene permiso para gestionar publicaciones.</p>
      </section>
    );
  if (id) {
    const listParams = new URLSearchParams(params);
    listParams.delete("prenda");
    return (
      <div className="catalog-management">
        <h1 className="visually-hidden" ref={heading} tabIndex={-1}>
          Detalle de publicación
        </h1>
        <PublicationDetail
          key={id}
          id={id}
          csrf={session.csrfToken}
          canInventory={canInventory}
          listSearch={listParams.toString()}
        />
      </div>
    );
  }
  return (
    <CatalogManagementList
      heading={heading}
      params={params}
      apply={setParams}
      canInventory={canInventory}
      listPositionRef={listPositionRef}
      filterOpen={filterOpen}
      toggleFilters={() => setFilterOpen((open) => !open)}
    />
  );
}
