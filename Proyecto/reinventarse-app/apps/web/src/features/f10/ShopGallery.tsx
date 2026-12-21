import {
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { Photo } from "./ShopProducts.js";
import { ShopDialog } from "./ShopDialog.js";
import { useShopSwipe, type Step } from "./shop-swipe.js";
import "./shop.css";

function GalleryArrows({
  current,
  total,
  move,
}: {
  readonly current: number;
  readonly total: number;
  readonly move: (step: Step) => void;
}) {
  if (total < 2) return null;
  return (
    <div className="shop-gallery-navigation">
      <button
        className="shop-icon-button"
        type="button"
        aria-label="Foto anterior"
        disabled={current === 0}
        onClick={() => move(-1)}
      >
        <AdministrativeIconView name="chevron-left" />
      </button>
      <span aria-live="polite">
        Foto {current + 1} de {total}
      </span>
      <button
        className="shop-icon-button"
        type="button"
        aria-label="Foto siguiente"
        disabled={current === total - 1}
        onClick={() => move(1)}
      >
        <AdministrativeIconView name="chevron-right" />
      </button>
    </div>
  );
}

export type ShopGalleryPhoto = {
  readonly url: string;
  readonly thumbnail: string;
  readonly width?: number;
  readonly height?: number;
};

export function ShopGallery({
  name,
  photos,
  initialViewerPhoto,
  onViewerExit,
}: {
  readonly name: string;
  readonly photos: readonly ShopGalleryPhoto[];
  readonly initialViewerPhoto?: number;
  readonly onViewerExit?: () => void;
}) {
  const preview = initialViewerPhoto !== undefined;
  const [current, setCurrent] = useState(initialViewerPhoto ?? 0);
  const [open, setOpen] = useState(preview);
  const [zoom, setZoom] = useState(1);
  const viewer = useRef<HTMLDivElement>(null);
  const zoomPoint = useRef({ x: 0.5, y: 0.5, viewX: 0.5, viewY: 0.5 });
  const id = useId();
  const total = photos.length;
  const photo = photos[current] ?? photos[0];
  useLayoutEffect(() => {
    const element = viewer.current;
    const content = element?.firstElementChild;
    if (!open || !element || !content || zoom <= 1) return;
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      // Wait for the scaled layout before moving the scroll position.
      if (
        Math.abs(element.scrollWidth - width * zoom) > 2 ||
        Math.abs(element.scrollHeight - height * zoom) > 2
      )
        return;
      const point = zoomPoint.current;
      element.scrollTo(
        point.x * element.scrollWidth - point.viewX * width,
        point.y * element.scrollHeight - point.viewY * height,
      );
      observer.disconnect();
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [open, zoom]);
  useEffect(() => {
    const element = viewer.current;
    if (!open || !element) return;
    let pinch: { distance: number; zoom: number } | null = null;
    function pinchZoom(event: TouchEvent) {
      const a = event.touches[0];
      const b = event.touches[1];
      if (!element || !a || !b) {
        pinch = null;
        return;
      }
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (distance < 1) return;
      event.preventDefault();
      if (!pinch) {
        const bounds = element.getBoundingClientRect();
        const x = (a.clientX + b.clientX) / 2 - bounds.left;
        const y = (a.clientY + b.clientY) / 2 - bounds.top;
        zoomPoint.current = {
          x: (element.scrollLeft + x) / element.scrollWidth,
          y: (element.scrollTop + y) / element.scrollHeight,
          viewX: x / element.clientWidth,
          viewY: y / element.clientHeight,
        };
        pinch = { distance, zoom: element.scrollWidth / element.clientWidth };
      }
      setZoom(
        Math.max(1, Math.min(3, (pinch.zoom * distance) / pinch.distance)),
      );
    }
    element.addEventListener("touchstart", pinchZoom, { passive: false });
    element.addEventListener("touchmove", pinchZoom, { passive: false });
    element.addEventListener("touchend", pinchZoom);
    return () => {
      element.removeEventListener("touchstart", pinchZoom);
      element.removeEventListener("touchmove", pinchZoom);
      element.removeEventListener("touchend", pinchZoom);
    };
  }, [open, current]);
  function move(step: Step) {
    setCurrent((position) => Math.min(total - 1, Math.max(0, position + step)));
    setZoom(1);
  }
  const { handlers: swipe, lastSwipe } = useShopSwipe(move, total > 1);
  const { handlers: viewerSwipe } = useShopSwipe(move, total > 1 && zoom === 1);
  if (!photo) return null;
  const alt = total > 1 ? `${name} · Foto ${current + 1} de ${total}` : name;
  function thumbnails(label: string) {
    if (total < 2) return null;
    return (
      <ul className="shop-thumbnails" aria-label={label}>
        {photos.map((image, index) => (
          <li key={`${index}-${image.url}`}>
            <button
              type="button"
              aria-label={`Ver foto ${index + 1}`}
              aria-pressed={index === current}
              onClick={() => {
                setCurrent(index);
                setZoom(1);
              }}
            >
              <Photo
                src={image.thumbnail}
                alt=""
                width={image.width}
                height={image.height}
              />
            </button>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="shop-gallery">
      {!preview && (
        <div className="shop-detail-photo" {...swipe}>
          <button
            className="shop-photo-trigger"
            aria-label="Ampliar foto"
            aria-haspopup="dialog"
            type="button"
            onClick={() => {
              if (performance.now() - lastSwipe.current < 300) return;
              setZoom(1);
              setOpen(true);
            }}
          >
            <Photo
              key={photo.url}
              src={photo.url}
              alt={alt}
              width={photo.width}
              height={photo.height}
              eager
            />
          </button>
          <GalleryArrows current={current} total={total} move={move} />
        </div>
      )}
      {!preview && thumbnails("Miniaturas de la prenda")}
      <ShopDialog
        titleId={id}
        variant="viewer"
        className={preview ? "shop catalog-admin-viewer" : ""}
        open={open}
        onClose={() => setOpen(false)}
        {...(onViewerExit ? { onExit: onViewerExit } : {})}
        onKeyDown={(event) => {
          if (
            total < 2 ||
            (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
          )
            return;
          if (
            zoom > 1 &&
            event.target instanceof HTMLElement &&
            event.target.classList.contains("shop-viewer-photo")
          )
            return;
          event.preventDefault();
          move(event.key === "ArrowLeft" ? -1 : 1);
        }}
      >
        <div className="shop-viewer-heading">
          <h2 id={id}>{name}</h2>
          <button
            className="shop-icon-button shop-close-button"
            data-initial-focus
            type="button"
            aria-label="Cerrar imagen"
            onClick={() => setOpen(false)}
          >
            <AdministrativeIconView name="close" />
          </button>
        </div>
        <div className="shop-viewer-stage">
          <div
            className="shop-viewer-photo"
            ref={viewer}
            key={photo.url}
            data-zoomed={zoom > 1}
            tabIndex={zoom > 1 ? 0 : undefined}
            aria-label={
              zoom > 1 ? "Foto ampliada, área desplazable" : undefined
            }
            style={{ "--photo-zoom": zoom } as CSSProperties}
            {...viewerSwipe}
            onClick={(event) => {
              if (
                event.nativeEvent instanceof PointerEvent &&
                event.nativeEvent.pointerType === "touch"
              )
                return;
              const element = event.currentTarget;
              const bounds = element.getBoundingClientRect();
              const x = (event.clientX - bounds.left) / element.clientWidth;
              const y = (event.clientY - bounds.top) / element.clientHeight;
              zoomPoint.current = { x, y, viewX: x, viewY: y };
              setZoom(zoom > 1 ? 1 : 2);
            }}
          >
            <div>
              <Photo
                src={photo.url}
                alt={alt}
                width={photo.width}
                height={photo.height}
                eager
              />
            </div>
          </div>
          <GalleryArrows current={current} total={total} move={move} />
        </div>
        <div className="shop-viewer-actions">
          {thumbnails("Miniaturas del visor")}
          <div
            className="shop-gallery-navigation"
            aria-label="Zoom"
            role="group"
          >
            <button
              className="shop-icon-button"
              type="button"
              aria-label="Alejar foto"
              disabled={zoom <= 1}
              onClick={() => {
                zoomPoint.current = { x: 0.5, y: 0.5, viewX: 0.5, viewY: 0.5 };
                setZoom((value) => Math.max(1, value - 0.5));
              }}
            >
              −
            </button>
            <span aria-live="polite">{Math.round(zoom * 100)} %</span>
            <button
              className="shop-icon-button"
              type="button"
              aria-label="Acercar foto"
              disabled={zoom >= 3}
              onClick={() => {
                zoomPoint.current = { x: 0.5, y: 0.5, viewX: 0.5, viewY: 0.5 };
                setZoom((value) => Math.min(3, value + 0.5));
              }}
            >
              +
            </button>
          </div>
        </div>
      </ShopDialog>
    </div>
  );
}
