import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { CatalogCard } from "@reinventarse/contracts";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { ProductCard, type Favorites } from "./ShopProducts.js";
import { useShopSwipe, type Step } from "./shop-swipe.js";

const travelMs = 240;
const wrap = (index: number, length: number) =>
  ((index % length) + length) % length;

export function ShopCarousel({
  title,
  items,
  favorites,
}: {
  readonly title: string;
  readonly items: CatalogCard[];
  readonly favorites: Favorites;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);
  const [first, setFirst] = useState(0);
  const [direction, setDirection] = useState<Step | 0>(0);
  const [pending, setPending] = useState<Step[]>([]);
  const looping = items.length > columns;
  const start = wrap(first, items.length);
  const visible = Math.min(columns, items.length);
  const nextStep = pending[0];

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    function measure() {
      if (!element) return;
      const width = element.clientWidth;
      const gap =
        Number.parseFloat(
          getComputedStyle(element).getPropertyValue("--carousel-gap"),
        ) || 14;
      const minimum = width < 550 ? 146 : 168;
      setColumns(
        Math.max(1, Math.min(6, Math.floor((width + gap) / (minimum + gap)))),
      );
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!looping || direction !== 0 || nextStep === undefined) return;
    let frame = requestAnimationFrame(() => {
      // Paint the equivalent resting frame before beginning the next queued step.
      frame = requestAnimationFrame(() => setDirection(nextStep));
    });
    return () => cancelAnimationFrame(frame);
  }, [direction, looping, nextStep]);

  useEffect(() => {
    if (direction === 0) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(
      () => {
        setFirst((current) => current + direction);
        setPending((current) => current.slice(1));
        setDirection(0);
      },
      looping && !reduced ? travelMs : 0,
    );
    return () => window.clearTimeout(timer);
  }, [direction, items.length, looping]);

  function move(step: Step) {
    if (looping) setPending((queue) => [...queue, step]);
  }
  const { lastSwipe, handlers: swipe } = useShopSwipe(move, looping);
  const slots = looping
    ? Array.from({ length: visible + 2 }, (_, index) => ({
        item: items[wrap(start + index - 1, items.length)]!,
        edge: index === 0 || index === visible + 1,
        slot: first + index - 1,
      }))
    : items.map((item, slot) => ({ item, edge: false, slot }));

  return (
    <div
      className="shop-carousel"
      role="group"
      aria-label={title}
      data-looping={looping}
      style={{ "--carousel-columns": columns } as CSSProperties}
    >
      <div
        className="shop-carousel-viewport"
        ref={viewport}
        {...swipe}
        onClickCapture={(event) => {
          if (performance.now() - lastSwipe.current > 350) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <ul
          className="shop-carousel-track"
          data-moving={looping && direction !== 0}
          style={
            {
              "--carousel-offset": looping ? -1 - direction : 0,
              "--carousel-ms": `${travelMs}ms`,
            } as CSSProperties
          }
        >
          {slots.map(({ item, edge, slot }) => (
            <ProductCard
              key={`${slot}-${item.code}`}
              item={item}
              edge={edge}
              favorites={favorites}
            />
          ))}
        </ul>
      </div>
      {looping && (
        <>
          <button
            className="shop-carousel-arrow shop-carousel-arrow--previous"
            type="button"
            onClick={() => move(-1)}
            aria-label={`Anterior en ${title}`}
          >
            <AdministrativeIconView name="chevron-left" />
          </button>
          <button
            className="shop-carousel-arrow shop-carousel-arrow--next"
            type="button"
            onClick={() => move(1)}
            aria-label={`Siguiente en ${title}`}
          >
            <AdministrativeIconView name="chevron-right" />
          </button>
          <span className="sr-only" aria-live="polite">
            Desde la prenda {start + 1} de {items.length}
          </span>
        </>
      )}
    </div>
  );
}
