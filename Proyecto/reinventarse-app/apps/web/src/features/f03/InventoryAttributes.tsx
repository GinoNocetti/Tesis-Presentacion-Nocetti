import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import {
  physicalColors,
  physicalColorSample,
} from "../../shared/ui/physical-colors.js";

const range = (from: number, to: number, step = 1) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) =>
    String(from + index * step),
  );

const alphabetic = {
  label: "Alfabético",
  values: ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "XXXXL"],
};
const clothing = {
  label: "Numérico de indumentaria",
  values: range(28, 64, 2),
};
const shoes = { label: "Numeración de calzado", values: range(16, 49) };
const child = {
  label: "Infantil",
  values: [
    ...range(2, 16, 2),
    ...[0, 3, 6, 9, 12, 18, 24].map((value) => `${value} meses`),
  ],
};
const single = { label: "Talle único", values: ["Único"] };

export function inventorySizeGroups(
  classification: readonly (string | undefined)[],
) {
  const names = classification
    .filter(Boolean)
    .join(" ")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  if (
    /\b(calzado|zapatos?|zapatillas?|botas?|botines?|sandalias?|mocasines?|ojotas?)\b/u.test(
      names,
    )
  )
    return [shoes];
  if (/\b(infantil(?:es)?|ninos?|ninas?|bebes?)\b/u.test(names))
    return [child, alphabetic, single];
  if (/\b(pantalon(?:es)?|jeans?)\b/u.test(names))
    return [clothing, alphabetic];
  if (/\b(accesorios?|carteras?|bolsos?|bufandas?|panuelos?)\b/u.test(names))
    return [single, alphabetic];
  return [alphabetic, clothing, single];
}

export function availableInventorySize(
  size: string,
  classification: readonly (string | undefined)[],
) {
  return (
    !size ||
    inventorySizeGroups(classification).some(({ values }) =>
      values.includes(size),
    )
  );
}

export function InventoryAttributes({
  id,
  color,
  size,
  classification,
  onColor,
  onSize,
  disabled = false,
  historicalSize,
  historicalColor,
  useFilterDropdown = false,
}: {
  readonly id: string;
  readonly color: string;
  readonly size: string;
  readonly classification: readonly (string | undefined)[];
  readonly onColor: (value: string) => void;
  readonly onSize: (value: string) => void;
  readonly disabled?: boolean;
  readonly historicalSize?: string | null;
  readonly historicalColor?: string | null;
  readonly useFilterDropdown?: boolean;
}) {
  const Select = useFilterDropdown ? FilterDropdown : "select";
  const sample = physicalColorSample(color);
  const sizes = inventorySizeGroups(classification);
  const legacyColor =
    color &&
    color === historicalColor &&
    !physicalColors.some(({ name }) => name === color);
  const legacySize =
    size &&
    size === historicalSize &&
    !availableInventorySize(size, classification);
  const sizeNeedsReview = Boolean(
    size && !legacySize && !availableInventorySize(size, classification),
  );
  return (
    <>
      <label className="form-field">
        <span>Color físico (opcional)</span>
        <span className="inventory-color-choice">
          <Select
            id={`${id}-color`}
            name={`${id}-color`}
            value={color}
            disabled={disabled}
            onChange={(event) => onColor(event.currentTarget.value)}
          >
            <option value="">Sin indicar</option>
            {legacyColor && <option value={color}>{color} (registrado)</option>}
            {physicalColors.map(({ name }) => (
              <option value={name} key={name}>
                {name}
              </option>
            ))}
          </Select>
          {sample && (
            <span
              className="inventory-color-sample"
              aria-hidden="true"
              style={{ backgroundColor: sample }}
            />
          )}
        </span>
      </label>
      <label className="form-field">
        <span>Talle (opcional)</span>
        <Select
          id={`${id}-size`}
          name={`${id}-size`}
          value={size}
          disabled={disabled}
          onChange={(event) => onSize(event.currentTarget.value)}
          aria-invalid={sizeNeedsReview || undefined}
          aria-describedby={sizeNeedsReview ? `${id}-size-review` : undefined}
        >
          <option value="">Sin indicar</option>
          {legacySize && <option value={size}>{size} (registrado)</option>}
          {sizeNeedsReview && (
            <option value={size} disabled>
              {size} (revisar)
            </option>
          )}
          {sizes.map(({ label, values }) => (
            <optgroup key={label} label={label}>
              {values.map((value) => (
                <option value={value} key={value}>
                  {value}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
        {sizeNeedsReview && (
          <span id={`${id}-size-review`} className="form-field__error">
            Elegí un talle compatible con la clasificación o dejalo sin indicar.
          </span>
        )}
      </label>
    </>
  );
}
