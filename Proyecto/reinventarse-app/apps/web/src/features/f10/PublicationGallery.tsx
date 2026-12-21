import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { MaxInventoryPhotos } from "@reinventarse/contracts";
import {
  ApiClientError,
  requestJson,
  uploadImage,
} from "../../shared/api-client.js";
import {
  AdministrativeIconView,
  IconActionButton,
} from "../../shared/ui/AdministrativeUi.js";
import {
  ConfirmDialog,
  type ConfirmationRequest,
  useFeedback,
} from "../../shared/ui/Feedback.js";
import {
  managementApi,
  type PublicationDetailData,
} from "./management-client.js";
import { ShopIcon } from "./ShopIcon.js";
import { ShopGallery } from "./ShopGallery.js";
import { PhotoUploadPanel } from "../../shared/ui/PhotoUploadPanel.js";

type Photo = { key: string; photoId?: string; url: string | null; file?: File };
type Draft = { revision: string; photos: Photo[] };

function useGalleryLeaveWarning(
  dirty: boolean,
  saving: boolean,
  prompt: (path: string) => void,
) {
  useEffect(() => {
    if (!dirty && !saving) return;
    const navigation = (window as Window & { navigation?: EventTarget })
      .navigation;
    const currentIndex: unknown = window.history.state?.idx;
    let acceptedTraversal = false;
    let returning = false;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const linkClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest("a[href]");
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target ||
        link.origin !== location.origin
      )
        return;
      if (
        link.pathname === location.pathname &&
        link.search === location.search
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!saving) prompt(link.pathname + link.search + link.hash);
    };
    function confirmTraversal() {
      return (
        !saving &&
        window.confirm(
          "Hay cambios de fotos sin guardar. ¿Querés salir y descartarlos?",
        )
      );
    }
    function traverse(event: Event) {
      const move = event as Event & {
        navigationType?: string;
        destination?: { sameDocument: boolean };
      };
      if (
        move.navigationType === "traverse" &&
        move.destination?.sameDocument &&
        event.cancelable &&
        !returning
      ) {
        acceptedTraversal = confirmTraversal();
        if (!acceptedTraversal) event.preventDefault();
      }
    }
    function restoreLocation(event: PopStateEvent) {
      const targetIndex: unknown = event.state?.idx;
      if (returning) {
        returning = false;
        return;
      }
      if (acceptedTraversal) {
        acceptedTraversal = false;
        return;
      }
      if (
        typeof currentIndex !== "number" ||
        typeof targetIndex !== "number" ||
        targetIndex === currentIndex ||
        confirmTraversal()
      )
        return;
      // BrowserRouter stores an index for each entry. Restore that entry before the route unmounts.
      event.stopImmediatePropagation();
      returning = true;
      window.history.go(currentIndex - targetIndex);
    }
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", linkClick, true);
    navigation?.addEventListener("navigate", traverse);
    window.addEventListener("popstate", restoreLocation, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", linkClick, true);
      navigation?.removeEventListener("navigate", traverse);
      window.removeEventListener("popstate", restoreLocation, true);
    };
  }, [dirty, saving, prompt]);
}

export function PublicationGallery({
  detail,
  csrf,
  publicationBusy,
  onSaving,
}: {
  readonly detail: PublicationDetailData;
  readonly csrf: string;
  readonly publicationBusy: boolean;
  readonly onSaving: (saving: boolean) => void;
}) {
  const cache = useQueryClient();
  const feedback = useFeedback();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preview, setPreview] = useState<{
    index: number;
    attempt: number;
  } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(
    null,
  );
  const [progress, setProgress] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | null>(null);
  const working = useRef(false);
  const detailKey = ["publication", "detail", detail.id];
  const path = `${managementApi}/${detail.id}`;
  const headers = { "content-type": "application/json", "x-csrf-token": csrf };
  const save = useMutation({
    async mutationFn(changes: Draft) {
      const staged: string[] = [];
      const photos: { photoId?: string; draftId?: string }[] = [];
      const uploads = changes.photos.filter(({ file }) => file).length;
      try {
        for (const { photoId, file } of changes.photos) {
          const slot: { photoId?: string; draftId?: string } = photoId
            ? { photoId }
            : {};
          if (file) {
            setProgress(`Cargando foto ${staged.length + 1} de ${uploads}…`);
            const { id } = await uploadImage<{ id: string }>(
              `${path}/photos/drafts`,
              file,
              csrf,
            );
            staged.push(id);
            slot.draftId = id;
          }
          photos.push(slot);
        }
        setProgress("Guardando la galería…");
        return await requestJson<PublicationDetailData>(`${path}/gallery`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ expected: changes.revision, photos }),
        });
      } catch (error) {
        if (staged.length)
          await requestJson(`${path}/photos/drafts/discard`, {
            method: "POST",
            headers,
            body: JSON.stringify({ ids: staged }),
          }).catch(() => undefined);
        throw error;
      }
    },
    onSuccess(saved) {
      cache.setQueryData(detailKey, saved);
      setDraft(null);
      feedback.notify({
        kind: "success",
        dismissible: false,
        recentOnly: true,
        title: "Fotografías guardadas",
        message: "La galería guardada ya está actualizada.",
      });
    },
    async onSettled() {
      setProgress("");
      try {
        await Promise.all([
          cache.invalidateQueries({ queryKey: ["publication"] }),
          cache.invalidateQueries({ queryKey: ["shop"] }),
          cache.invalidateQueries({ queryKey: ["f03"] }),
        ]);
      } finally {
        onSaving(false);
      }
    },
  });
  const savedPhotos = detail.photos.map<Photo>(({ id, url }) => ({
    key: id,
    photoId: id,
    url,
  }));
  const photos = draft?.photos ?? savedPhotos;
  const previewPhotos = photos.flatMap(({ url }) =>
    url ? [{ url, thumbnail: url }] : [],
  );
  const available = detail.status === "available";
  const isBusy = preparing || publicationBusy || save.isPending;
  const conflict = Boolean(draft && draft.revision !== detail.galleryRevision);
  const guarded = detail.published && photos.length <= 1;
  const atLimit = photos.length >= MaxInventoryPhotos;

  function update(next: Photo[]) {
    save.reset();
    setError("");
    const same =
      next.length === savedPhotos.length &&
      next.every(
        ({ photoId, file }, index) =>
          !file && photoId === savedPhotos[index]?.photoId,
      );
    setDraft(
      same && !conflict
        ? null
        : { revision: draft?.revision ?? detail.galleryRevision, photos: next },
    );
  }

  function confirmDiscard(path?: string) {
    setConfirmation({
      title: "Descartar cambios de fotografías",
      message:
        "Se descartará el borrador. La galería guardada seguirá disponible.",
      confirmLabel: "Descartar cambios",
      risk: "destructive",
      onConfirm: () => {
        setConfirmation(null);
        setDraft(null);
        setError("");
        save.reset();
        if (path) void navigate(path);
      },
    });
  }
  useGalleryLeaveWarning(
    Boolean(draft) || preparing,
    save.isPending,
    confirmDiscard,
  );

  async function choose(file: File, replace: string | null) {
    if (working.current || isBusy || (!replace && atLimit)) return;
    setError("");
    if (
      !file.size ||
      file.size > 10 * 1024 * 1024 ||
      !["image/jpeg", "image/png", "image/webp"].includes(file.type)
    ) {
      setError("Elegí una foto JPEG, PNG o WebP de hasta 10 MiB.");
      return;
    }
    working.current = true;
    setPreparing(true);
    try {
      // Data URLs stay in the page and are covered by the existing image CSP.
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === "string"
            ? resolve(reader.result)
            : reject(new Error());
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const image = new Image();
      image.src = url;
      await image.decode();
      if (image.naturalWidth * image.naturalHeight > 24_000_000)
        throw new Error();
      update(
        replace
          ? photos.map((photo) =>
              photo.key === replace ? { ...photo, url, file } : photo,
            )
          : [...photos, { key: crypto.randomUUID(), url, file }],
      );
    } catch {
      setError("No pudimos leer la foto o supera el límite de 24 megapíxeles.");
    } finally {
      setPreparing(false);
      working.current = false;
    }
  }

  function openPicker(replace: string | null = null) {
    replacing.current = replace;
    fileInput.current?.click();
  }

  const possibleUncertain =
    save.error instanceof ApiClientError &&
    (save.error.status === 0 ||
      (save.error.status >= 500 && save.error.code !== "MEDIA_UPLOAD_FAILED"));
  return (
    <div className="catalog-admin-photo-section" aria-busy={isBusy}>
      <div className="catalog-admin-gallery-heading">
        <h3>Fotos de la prenda</h3>
        <span role="status">
          {photos.length} de {MaxInventoryPhotos} fotografías
        </span>
      </div>
      {available && (
        <PhotoUploadPanel
          hint={
            <>
              Seleccioná o arrastrá una foto JPEG, PNG o WebP de hasta 10 MiB.{" "}
              {atLimit && "Alcanzaste el máximo de fotografías."}
            </>
          }
          onDropFiles={(files) => {
            if (files.length > 1) {
              setError("Soltá una foto por vez.");
              return;
            }
            const file = files[0];
            if (file) void choose(file, null);
          }}
        >
            <button
              type="button"
              className="button button--quiet catalog-admin-secondary"
              disabled={isBusy || atLimit}
              onClick={() => openPicker()}
            >
              <AdministrativeIconView name="arrow-up" /> Agregar fotografías
            </button>
            <button
              type="button"
              className="button button--quiet catalog-admin-secondary catalog-admin-button-info catalog-admin-camera"
              disabled={isBusy || atLimit}
              onClick={() => camera.current?.click()}
            >
              <ShopIcon name="camera" /> Tomar fotografía
            </button>
          <input
            ref={fileInput}
            type="file"
            hidden
            aria-label="Seleccionar archivo de foto"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void choose(file, replacing.current);
            }}
          />
          <input
            ref={camera}
            type="file"
            hidden
            aria-label="Capturar foto con la cámara"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void choose(file, null);
            }}
          />
        </PhotoUploadPanel>
      )}
      {preparing && <p role="status">Preparando vista previa…</p>}
      {progress && <p role="status">{progress}</p>}
      {error && (
        <p className="message message--error" role="alert">
          {error}
        </p>
      )}
      {save.error && (
        <p className="message message--error" role="alert">
          {possibleUncertain
            ? "Consultá el estado guardado antes de reintentar. "
            : ""}
          {save.error.message}
        </p>
      )}
      {conflict && (
        <p role="alert">
          La galería guardada cambió. Descartá este borrador para usar la
          versión actual.
        </p>
      )}
      {draft && (
        <p className="catalog-admin-draft-notice">
          Cambios pendientes. La tienda sigue mostrando la galería guardada.
        </p>
      )}
      {guarded && (
        <p>Para eliminar la última foto, agregá otra o despublicá primero.</p>
      )}
      {photos.length ? (
        <ol className="catalog-management-photos">
          {photos.map((photo, index) => {
            const pending =
              Boolean(photo.file) ||
              savedPhotos[index]?.photoId !== photo.photoId;
            return (
              <li key={photo.key} data-pending={pending}>
                {photo.url ? (
                  <button
                    className="catalog-admin-photo-preview"
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={`Ampliar foto ${index + 1} de ${detail.name}`}
                    onClick={() =>
                      setPreview((previous) => ({
                        index: photos.slice(0, index).filter(({ url }) => url)
                          .length,
                        attempt: (previous?.attempt ?? 0) + 1,
                      }))
                    }
                  >
                    <img width="160" height="160" src={photo.url} alt="" />
                  </button>
                ) : (
                  <p>Vista previa no disponible.</p>
                )}
                <div className="catalog-admin-photo-labels">
                  <span
                    className="catalog-admin-badge"
                    data-tone={index === 0 ? "success" : "neutral"}
                  >
                    {index === 0 ? "Foto principal" : `Foto ${index + 1}`}
                  </span>
                  {pending && (
                    <span className="catalog-admin-badge" data-tone="warning">
                      Pendiente
                    </span>
                  )}
                </div>
                {available && (
                  <div className="catalog-admin-photo-actions">
                    <IconActionButton
                      icon="arrow-up"
                      label={`Mover antes foto ${index + 1}`}
                      hideTooltipAfterClick="until-next-hover"
                      disabled={isBusy || index === 0}
                      onClick={() => {
                        const next = [...photos];
                        [next[index - 1], next[index]] = [
                          next[index]!,
                          next[index - 1]!,
                        ];
                        update(next);
                      }}
                    />
                    <span className="catalog-admin-replace">
                      <IconActionButton
                        icon="edit"
                        label={`Reemplazar foto ${index + 1}`}
                        hideTooltipAfterClick="until-next-hover"
                        disabled={isBusy}
                        onClick={() => openPicker(photo.key)}
                      />
                    </span>
                    <IconActionButton
                      icon="delete"
                      label={`Eliminar foto ${index + 1}`}
                      hideTooltipAfterClick="until-next-hover"
                      danger
                      disabled={isBusy || guarded}
                      disabledReason={
                        guarded
                          ? "Agregá otra foto o despublicá primero"
                          : "Esperá a que termine el guardado"
                      }
                      onClick={() =>
                        update(photos.filter(({ key }) => key !== photo.key))
                      }
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="catalog-admin-empty">
          <AdministrativeIconView name="layers" /> Esta prenda todavía no tiene
          fotos.
        </p>
      )}
      {draft && (
        <div className="page-actions catalog-admin-save">
          <button
            className="button button--cancel catalog-admin-secondary catalog-admin-button-discard"
            type="button"
            disabled={isBusy}
            onClick={() => confirmDiscard()}
          >
            <AdministrativeIconView name="close" /> Descartar cambios
          </button>
          <button
            className="button button--quiet catalog-admin-secondary catalog-admin-button-save"
            type="button"
            disabled={
              isBusy ||
              !available ||
              conflict ||
              photos.length > MaxInventoryPhotos ||
              (guarded && !photos.length)
            }
            onClick={() => {
              onSaving(true);
              save.mutate(draft);
            }}
          >
            <AdministrativeIconView name="check" /> Guardar cambios en las
            fotografías
          </button>
        </div>
      )}
      {preview && (
        <ShopGallery
          key={preview.attempt}
          name={detail.name}
          photos={previewPhotos}
          initialViewerPhoto={preview.index}
        />
      )}
      <ConfirmDialog
        request={confirmation}
        onCancel={() => setConfirmation(null)}
      />
    </div>
  );
}
