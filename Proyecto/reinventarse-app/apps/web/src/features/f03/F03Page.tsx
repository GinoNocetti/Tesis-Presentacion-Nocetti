import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { ClearFieldButton } from "../../shared/ui/ClearFieldButton.js";
import {
  InventoryAttributes,
  availableInventorySize,
} from "./InventoryAttributes.js";
import { CatalogSearch, normalizeSearchText, useCatalogSearch } from "../f10/CatalogSearch.js";
import { ListPanel, ListPanelButton } from "../../shared/ui/ListPanel.js";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import type {
  Campaign,
  BulkSupplierDeletePreflight,
  BulkSupplierDeleteResult,
  Classification,
  CreateInventoryItemRequest,
  DonationConsent,
  InventoryDetail,
  InventoryItem,
  InventoryList,
  PriceQuote,
  RecentInventoryItem,
  Supplier,
  SupplierDetail,
  SupplierList,
  Tariff,
  StaffCapability,
} from "@reinventarse/contracts";
import { SUPPLIER_PHONE_PATTERN } from "@reinventarse/contracts";
import { SUPPLIER_EMAIL_PATTERN } from "@reinventarse/contracts";
import { useSession } from "../security/session-context.js";
import { PortalStaffAccess } from "../f09/PortalStaffAccess.js";
import {
  ApiClientError,
  requestJson,
  uploadImage,
} from "../../shared/api-client.js";
import { FormField } from "../../shared/ui/FormField.js";
import { PageNavigation } from "../../shared/ui/PageNavigation.js";
import { normalizeInventoryAttribute } from "./normalize-attribute.js";
import { PhotoUploadPanel } from "../../shared/ui/PhotoUploadPanel.js";
import { ShopGallery, type ShopGalleryPhoto } from "../f10/ShopGallery.js";
import { useDialogPresence } from "../../shared/ui/dialog-motion.js";
import { ExpandablePanel } from "../../shared/ui/ExpandablePanel.js";
import { stageSalePreload } from "../../shared/sale-preload.js";
import {
  ConfirmDialog,
  useFeedback,
  type ConfirmationRequest,
} from "../../shared/ui/Feedback.js";
import { SupplierLookup } from "./SupplierLookup.js";
import { SupplierSummary } from "./SupplierSummary.js";
import { CampaignSummary } from "./CampaignSummary.js";
import { InventorySummary } from "./InventorySummary.js";
import { TariffWorkspace } from "./TariffWorkspace.js";
import {
  EditDialog,
  IconActionButton,
  SelectionActionBar,
  AdministrativeIconView,
} from "../../shared/ui/AdministrativeUi.js";

function can(
  session: ReturnType<typeof useSession>["session"],
  capability: string,
): boolean {
  return Boolean(
    session &&
    (session.actor.role === "socia" ||
      session.actor.capabilities.includes(capability as StaffCapability)),
  );
}

function headers(
  csrfToken: string,
  idempotencyKey?: string,
  hasJsonBody = true,
) {
  return {
    ...(hasJsonBody ? { "content-type": "application/json" } : {}),
    "x-csrf-token": csrfToken,
    ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
  };
}

function centsFromInput(value: string): number | null {
  const match = /^(\d+)(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = (match[2] ?? "").padEnd(3, "0");
  const cents = whole * 100 + Number(fraction.slice(0, 2));
  return cents + (Number(fraction[2]) >= 5 ? 1 : 0);
}

function discountDraft(value: string, previous: string): string {
  const draft = value.trim();
  if (!/^(?:\d+(?:[.,]\d{0,2})?)?$/.test(draft)) return previous;
  const normalized = draft.replace(/^0+(?=\d)/, "") || "0";
  return Number(normalized.replace(",", ".")) > 100 ? "100" : normalized;
}

function money(cents: number): string {
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
  }).format(cents / 100);
}

function itemLabel(code: string, productName?: string | null): string {
  const name = productName?.trim();
  return `Prenda #${code}${name ? ` — ${name}` : ""}`;
}

const supplierEmailPattern = new RegExp(SUPPLIER_EMAIL_PATTERN);
const supplierPhonePattern = new RegExp(SUPPLIER_PHONE_PATTERN);

function validateSupplierContacts(email: string, phone: string) {
  const normalizedEmail = email.trim();
  const normalizedPhone = phone.trim();
  return {
    email:
      normalizedEmail && !supplierEmailPattern.test(normalizedEmail)
        ? "Ingresá un correo válido, por ejemplo nombre@example.invalid."
        : undefined,
    phone:
      normalizedPhone && !supplierPhonePattern.test(normalizedPhone)
        ? "Ingresá al menos 6 dígitos para el teléfono."
        : undefined,
  };
}

function formatSupplierPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  const local = (number: string) =>
    `${number.slice(0, 4)} ${number.slice(4, 6)}-${number.slice(6)}`;
  if (digits.length === 10) return local(digits);
  if (
    digits.startsWith("54") &&
    (digits.length === 12 || digits.length === 13)
  ) {
    const prefix = digits.length === 13 ? `+54 ${digits[2]}` : "+54";
    return `${prefix} ${local(digits.slice(-10))}`;
  }
  return digits;
}

function maskSupplierEmail(email: string): string {
  const separator = email.lastIndexOf("@");
  if (separator < 1) return "Correo registrado";
  const local = email.slice(0, separator);
  const visibleStart = local.slice(0, 1);
  const visibleEnd = local.length > 2 ? local.slice(-1) : "";
  return `${visibleStart}•••${visibleEnd}${email.slice(separator)}`;
}

function maskSupplierPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return "Teléfono registrado";
  const suffix = digits.slice(-4);
  return `${phone.trim().startsWith("+") ? "+" : ""}••• ${suffix}`;
}

function supplierContactReference(supplier: Supplier): string {
  const parts = [
    supplier.email ? maskSupplierEmail(supplier.email) : null,
    supplier.phone ? maskSupplierPhone(supplier.phone) : null,
  ].filter((value): value is string => Boolean(value));
  return parts.length ? parts.join(" · ") : "Sin contacto registrado";
}

type ItemEditDraft = {
  categoryId: string;
  subcategoryId: string;
  segmentId: string;
  productName: string;
  tariffLabel: string;
  color: string;
  size: string;
  brand: string;
};

function deleteEligibilityReason(
  reason: BulkSupplierDeletePreflight["results"][number]["reason"],
): string {
  switch (reason) {
    case "archived":
      return "Está archivada; restaurala antes de revisar el borrado.";
    case "related_records":
      return "Tiene prendas o relaciones que deben conservarse.";
    case "history_not_isolated":
      return "Su historial contiene cambios que impiden eliminarla.";
    case "missing_creation_history":
      return "No se pudo verificar que sea un alta aislada.";
    case "not_found":
      return "La ficha ya no está disponible.";
    case null:
      return "Cumple las condiciones de borrado aislado.";
  }
}

function supplierHistoryLabel(action: string): string {
  const labels: Record<string, string> = {
    created: "Ficha creada",
    updated: "Datos actualizados",
    archived: "Ficha archivada",
    restored: "Ficha restaurada",
  };
  return labels[action] ?? "Cambio registrado";
}

function historyValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "")
    return "Sin informar";
  if (key === "donation_consent" || key === "donationConsent") {
    return value === "yes" ? "Sí" : value === "no" ? "No" : "Desconocido";
  }
  if (key === "archived_at") return value ? "Archivada" : "Activa";
  if (key === "status") {
    return value === "available"
      ? "Disponible"
      : value === "returned"
        ? "Devuelta"
        : value === "donated"
          ? "Donada"
          : "Estado actualizado";
  }
  return String(value);
}

function supplierHistoryDetails(
  event: SupplierDetail["history"][number],
): string[] {
  const fields: readonly [string, string][] = [
    ["name", "Nombre"],
    ["email", "Correo"],
    ["phone", "Teléfono"],
    ["donation_consent", "Consentimiento de donación"],
    ["archived_at", "Estado"],
  ];
  return fields.flatMap(([key, label]) => {
    const before = event.beforeState?.[key];
    const after = event.afterState[key];
    if (before === after && event.action !== "created") return [];
    if (key === "archived_at" && event.action === "created") return [];
    return [
      `${label}: ${historyValue(key, before)} → ${historyValue(key, after)}`,
    ];
  });
}

function inventoryHistoryLabel(action: string): string {
  const labels: Record<string, string> = {
    received: "Ingreso registrado",
    updated: "Datos de la prenda actualizados",
    returned: "Devuelta a su proveedora",
    donated: "Donada",
    sold: "Vendida",
    photo_added: "Fotografía agregada",
    photo_replaced: "Fotografía reemplazada",
    photo_removed: "Fotografía eliminada",
    photos_reordered: "Orden de fotografías actualizado",
    price_override_blocked: "Intento de precio individual bloqueado",
  };
  return labels[action] ?? "Cambio registrado";
}

function inventoryHistoryDetails(
  event: InventoryDetail["history"][number],
): string[] {
  const fieldLabels: Record<string, string> = {
    receivedOn: "Fecha de ingreso",
    productName: "Nombre de la prenda",
    tariffLabel: "Etiqueta tarifaria",
    color: "Color físico",
    size: "Talle",
    brand: "Marca",
    status: "Estado",
    attemptedPriceCents: "Precio intentado",
  };
  const details = Object.entries(event.afterState)
    .filter(([key]) => key in fieldLabels)
    .map(
      ([key, value]) =>
        `${fieldLabels[key]}: ${key === "attemptedPriceCents" && typeof value === "number" ? money(value) : historyValue(key, value)}`,
    );
  if (event.action.startsWith("photo_"))
    return [
      "El código, la disponibilidad y el historial de la prenda se conservaron.",
    ];
  const hasClassification = ["categoryId", "subcategoryId", "segmentId"].some(
    (key) => key in event.afterState,
  );
  return hasClassification
    ? [
        ...details,
        event.action === "received"
          ? "Se conservaron los vínculos de clasificación elegidos al recibir."
          : "Se actualizaron los vínculos de clasificación por identificador estable.",
      ]
    : details;
}

function newIdempotencyKey(
  cache: React.MutableRefObject<{ body: string; key: string } | null>,
  body: unknown,
): string {
  const serialized = JSON.stringify(body);
  if (!cache.current || cache.current.body !== serialized)
    cache.current = { body: serialized, key: crypto.randomUUID() };
  return cache.current.key;
}

interface IntakeCartItem {
  readonly id: string;
  readonly body: Omit<CreateInventoryItemRequest, "supplierId">;
  readonly photos: readonly File[];
}

interface PhotoDraft {
  readonly id: string;
  readonly url: string;
  readonly file?: File;
  readonly markedForDeletion: boolean;
}

function photoFileError(files: readonly File[]): string | null {
  if (
    files.some(
      (file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type),
    )
  )
    return "Elegí fotografías JPEG, PNG o WebP.";
  if (files.some((file) => file.size > 10 * 1_024 * 1_024))
    return "Cada fotografía debe pesar hasta 10 MiB.";
  return null;
}

async function attachReceiptPhotos(
  itemId: string,
  files: readonly File[],
  csrfToken: string,
): Promise<{
  readonly failedFiles: readonly File[];
  readonly message?: string;
}> {
  if (files.length === 0) return { failedFiles: [] };
  let current = await requestJson<InventoryDetail>(
    `/api/v1/inventory/${itemId}`,
  );
  let nextIndex = current.photos.length;
  while (nextIndex < files.length) {
    try {
      current = await uploadImage<InventoryDetail>(
        `/api/v1/inventory/${itemId}/photos`,
        files[nextIndex]!,
        csrfToken,
      );
      nextIndex = current.photos.length;
    } catch (error) {
      try {
        current = await requestJson<InventoryDetail>(
          `/api/v1/inventory/${itemId}`,
        );
        if (current.photos.length > nextIndex) {
          nextIndex = current.photos.length;
          continue;
        }
      } catch {
        // The file remains available from the inventory detail after refresh.
      }
      return {
        failedFiles: files.slice(nextIndex),
        message:
          error instanceof Error
            ? error.message
            : "No se pudo confirmar el almacenamiento de una fotografía.",
      };
    }
  }
  return { failedFiles: [] };
}

export function F03Page() {
  const { session } = useSession();
  const { notify } = useFeedback();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const selectedArea = location.pathname
    .slice("/gestion".length)
    .replace(/^\/+|\/+$/g, "");
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(
    null,
  );
  const [mailRecipient, setMailRecipient] = useState<string>();
  const [receptionView, setReceptionView] = useState<
    "register" | "recent" | "classifications"
  >("register");
  const cancelConfirmation = useCallback(() => setConfirmation(null), []);
  const notifiedErrors = useRef(new WeakSet<Error>());
  const supplierReference = searchParams.get("ficha");
  const linkedSupplierId =
    selectedArea === "proveedoras" &&
    supplierReference &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(supplierReference)
      ? supplierReference.toLowerCase()
      : null;
  const [supplierSearch, setSupplierSearch] = useState(linkedSupplierId ?? "");
  const [supplierPanel, setSupplierPanel] = useState<
    "create" | "filters" | null
  >(null);
  const [supplierPage, setSupplierPage] = useState(1);
  const [supplierPageSize, setSupplierPageSize] = useState(25);
  const [supplierDonationFilter, setSupplierDonationFilter] = useState<
    DonationConsent | ""
  >("");
  const [supplierWithoutItems, setSupplierWithoutItems] = useState(false);
  const [supplierStatus, setSupplierStatus] = useState<
    "all" | "active" | "archived"
  >("active");
  const [selectedSupplierIds, setSelectedSupplierIds] = useState<string[]>([]);
  const [supplierEditOpen, setSupplierEditOpen] = useState(false);
  const [deleteEligibility, setDeleteEligibility] =
    useState<BulkSupplierDeletePreflight | null>(null);
  const [intakeSupplierSearch, setIntakeSupplierSearch] = useState("");
  const [intakeSupplierPage, setIntakeSupplierPage] = useState(1);
  const [inventorySupplierSearch, setInventorySupplierSearch] = useState("");
  const [inventorySupplierPage, setInventorySupplierPage] = useState(1);
  const [inventorySupplierChoice, setInventorySupplierChoice] =
    useState<Supplier | null>(null);
  const [itemSearch, setItemSearch] = useState("");
  const [inventoryPublication, setInventoryPublication] = useState("");
  const [inventoryPhotos, setInventoryPhotos] = useState("");
  const [itemStatus, setItemStatus] = useState("available");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [inventorySupplierId, setInventorySupplierId] = useState("");
  const [inventoryCategoryId, setInventoryCategoryId] = useState("");
  const [inventorySubcategoryId, setInventorySubcategoryId] = useState("");
  const [inventorySegmentId, setInventorySegmentId] = useState("");
  const inventoryReference = new URLSearchParams(location.search).get("prenda");
  const linkedInventoryItem =
    selectedArea === "inventario" &&
    inventoryReference &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(inventoryReference)
      ? inventoryReference.toLowerCase()
      : null;
  const [expandedInventoryItemId, setExpandedInventoryItemId] = useState<
    string | null
  >(null);
  const selectedItemId = linkedInventoryItem ?? expandedInventoryItemId;
  useEffect(() => {
    if (linkedInventoryItem) window.scrollTo({ top: 0, behavior: "instant" });
  }, [linkedInventoryItem, location.key]);
  const [checkedInventoryIds, setCheckedInventoryIds] = useState<string[]>([]);
  const [inventoryActionItem, setInventoryActionItem] =
    useState<InventoryItem | null>(null);
  const [inventoryEditOpen, setInventoryEditOpen] = useState(false);
  const [inventoryActionDialog, setInventoryActionDialog] = useState<
    "return" | "donate" | "price" | null
  >(null);
  const [inventoryPanel, setInventoryPanel] = useState<"filters" | null>(null);
  const [inventoryEditDraft, setInventoryEditDraft] =
    useState<ItemEditDraft | null>(null);
  const [supplierName, setSupplierName] = useState("");
  const [supplierEmail, setSupplierEmail] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [showSupplierContactErrors, setShowSupplierContactErrors] =
    useState(false);
  const [donationConsent, setDonationConsent] = useState<
    "yes" | "no" | "unknown"
  >("unknown");
  const [supplierId, setSupplierId] = useState("");
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(
    linkedSupplierId,
  );
  const showDonationEligible = searchParams.get("donacion") === "apta";
  const showWithoutTariff = searchParams.get("tarifa") === "sin";
  const effectiveItemStatus = showDonationEligible || showWithoutTariff ? "available" : itemStatus;
  function setInventoryAvailabilityFilters(donation: boolean, tariff: boolean) {
    const next = new URLSearchParams(searchParams);
    if (donation) next.set("donacion", "apta");
    else next.delete("donacion");
    if (tariff) next.set("tarifa", "sin");
    else next.delete("tarifa");
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  }
  const [categoryId, setCategoryId] = useState<string | undefined>(undefined);
  const [campaignCategoryId, setCampaignCategoryId] = useState("");
  const [subcategoryId, setSubcategoryId] = useState<string | undefined>(
    undefined,
  );
  const [segmentId, setSegmentId] = useState<string | undefined>(undefined);
  const [tariffLabel, setTariffLabel] = useState("");
  const [productName, setProductName] = useState("");
  const [receivedOn, setReceivedOn] = useState<string | undefined>(undefined);
  const [color, setColor] = useState("");
  const [size, setSize] = useState("");
  const [brand, setBrand] = useState("");
  const [intakePhotos, setIntakePhotos] = useState<File[]>([]);
  const [intakePhotoError, setIntakePhotoError] = useState<string | null>(null);
  const [intakeCart, setIntakeCart] = useState<IntakeCartItem[]>([]);
  const [batchOutcomeUncertain, setBatchOutcomeUncertain] = useState(false);
  const [batchCommittedWithPhotoFailures, setBatchCommittedWithPhotoFailures] =
    useState(false);
  const [photoRecovery, setPhotoRecovery] = useState<{
    item: InventoryItem;
    files: readonly File[];
  } | null>(null);
  const [retryingReceiptPhotos, setRetryingReceiptPhotos] = useState(false);
  const [photoEditRevision, setPhotoEditRevision] = useState(0);
  const [newCategory, setNewCategory] = useState("");
  const [newSubcategory, setNewSubcategory] = useState("");
  const [newSegment, setNewSegment] = useState("");
  const [itemReason, setItemReason] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [campaignScope, setCampaignScope] = useState<
    "all" | "category" | "segment"
  >("all");
  const [campaignSegmentId, setCampaignSegmentId] = useState("");
  const [campaignPercent, setCampaignPercent] = useState("0");
  const [campaignStatus, setCampaignStatus] = useState<CampaignStatus>("all");
  const [campaignSearch, setCampaignSearch] = useState("");
  const [campaignStart, setCampaignStart] = useState("");
  const [campaignEnd, setCampaignEnd] = useState("");
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(
    null,
  );
  const [campaignPanel, setCampaignPanel] = useState<"create" | null>(null);
  const [campaignEditOpen, setCampaignEditOpen] = useState(false);
  const supplierKey = useRef<{ body: string; key: string } | null>(null);
  const supplierBulkStateKey = useRef<{
    body: string;
    key: string;
  } | null>(null);
  const supplierBulkDeleteKey = useRef<{
    body: string;
    key: string;
  } | null>(null);
  const inventoryKey = useRef<{ body: string; key: string } | null>(null);
  const priceExceptionKey = useRef<{ body: string; key: string } | null>(null);
  const transitionKey = useRef<{ body: string; key: string } | null>(null);
  const batchKey = useRef<{ body: string; key: string } | null>(null);

  const canSuppliers = can(session, "suppliers.read");
  const canManagePortal = can(session, "providerLinks.manage");
  const canReadAccount =
    can(session, "supplierAccount.read") ||
    can(session, "supplierAccount.statement");
  const canInventory = can(session, "inventory.manage");
  const canTariffs = can(session, "priceList.manage");
  const canCampaigns = can(session, "campaigns.manage");
  const supplierContactErrors = validateSupplierContacts(
    supplierEmail,
    supplierPhone,
  );
  const suppliersQuery = useQuery({
    queryKey: [
      "f03",
      "suppliers",
      supplierSearch,
      supplierStatus,
      supplierDonationFilter,
      supplierWithoutItems,
      supplierPage,
      supplierPageSize,
    ],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        q: supplierSearch,
        status: supplierStatus,
        page: String(supplierPage),
        pageSize: String(supplierPageSize),
      });
      if (supplierDonationFilter)
        params.set("donationConsent", supplierDonationFilter);
      if (supplierWithoutItems) params.set("withoutItems", "true");
      return requestJson<SupplierList>(`/api/v1/suppliers?${params}`, {
        signal,
      });
    },
    enabled: Boolean(session && canSuppliers && selectedArea === "proveedoras"),
  });
  const supplierChoicesQuery = useQuery({
    queryKey: [
      "f03",
      "supplier-choices",
      selectedArea,
      selectedArea === "recepcion"
        ? intakeSupplierSearch
        : inventorySupplierSearch,
      selectedArea === "recepcion" ? intakeSupplierPage : inventorySupplierPage,
    ],
    queryFn: () => {
      const status = selectedArea === "recepcion" ? "active" : "all";
      const search =
        selectedArea === "recepcion"
          ? intakeSupplierSearch
          : inventorySupplierSearch;
      const lookupPage =
        selectedArea === "recepcion"
          ? intakeSupplierPage
          : inventorySupplierPage;
      return requestJson<SupplierList>(
        "/api/v1/suppliers?q=" +
          encodeURIComponent(search) +
          "&status=" +
          status +
          "&page=" +
          lookupPage +
          "&pageSize=20",
      );
    },
    enabled: Boolean(
      session &&
      canSuppliers &&
      (selectedArea === "recepcion" ||
        (selectedArea === "inventario" && inventoryPanel === "filters")),
    ),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const intakeSupplierAvailabilityQuery = useQuery({
    queryKey: ["f03", "active-supplier", supplierId],
    queryFn: () =>
      requestJson<SupplierList>(
        "/api/v1/suppliers?q=" +
          encodeURIComponent(supplierId) +
          "&status=active&page=1&pageSize=1",
      ),
    enabled: Boolean(
      session && canSuppliers && selectedArea === "recepcion" && supplierId,
    ),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const supplierDetailQuery = useQuery({
    queryKey: ["f03", "supplier", selectedSupplierId],
    queryFn: () =>
      requestJson<SupplierDetail>(`/api/v1/suppliers/${selectedSupplierId}`),
    enabled: Boolean(
      session &&
      canSuppliers &&
      selectedArea === "proveedoras" &&
      selectedSupplierId,
    ),
  });
  const categoriesQuery = useQuery({
    queryKey: ["f03", "classifications", "category"],
    queryFn: () =>
      requestJson<Classification[]>("/api/v1/classifications/category"),
    enabled: Boolean(
      session &&
      (canInventory || canCampaigns) &&
      ["recepcion", "inventario", "promociones"].includes(selectedArea),
    ),
  });
  const subcategoriesQuery = useQuery({
    queryKey: ["f03", "classifications", "subcategory"],
    queryFn: () =>
      requestJson<Classification[]>("/api/v1/classifications/subcategory"),
    enabled: Boolean(
      session &&
      (canInventory || canCampaigns) &&
      ["recepcion", "inventario", "promociones"].includes(selectedArea),
    ),
  });
  const segmentsQuery = useQuery({
    queryKey: ["f03", "classifications", "segment"],
    queryFn: () =>
      requestJson<Classification[]>("/api/v1/classifications/segment"),
    enabled: Boolean(
      session &&
      (canInventory || canCampaigns) &&
      ["recepcion", "inventario", "promociones"].includes(selectedArea),
    ),
  });
  const businessDateQuery = useQuery({
    queryKey: ["f03", "business-date"],
    queryFn: () =>
      requestJson<{ businessDate: string }>("/api/v1/business-date"),
    enabled: Boolean(
      session &&
      ((canInventory && selectedArea === "recepcion") ||
        (canCampaigns && selectedArea === "promociones")),
    ),
    staleTime: 0,
  });
  const activeIntakeCategories = categoriesQuery.data?.filter(
    (item) => item.isActive,
  );
  const intakeCategoryId =
    categoryId ??
    (activeIntakeCategories?.length === 1 ? activeIntakeCategories[0]!.id : "");
  const activeIntakeSubcategories = subcategoriesQuery.data?.filter(
    (item) => item.isActive && item.parentId === intakeCategoryId,
  );
  const intakeSubcategoryId =
    subcategoryId ??
    (activeIntakeSubcategories?.length === 1
      ? activeIntakeSubcategories[0]!.id
      : "");
  const activeIntakeSegments = segmentsQuery.data?.filter(
    (item) => item.isActive,
  );
  const intakeSegmentId =
    segmentId ??
    (activeIntakeSegments?.length === 1 ? activeIntakeSegments[0]!.id : "");
  const selectedIntakeSupplier =
    supplierId &&
    intakeSupplierAvailabilityQuery.isSuccess &&
    !intakeSupplierAvailabilityQuery.isFetching
      ? intakeSupplierAvailabilityQuery.data?.data.find(
          (supplier) => supplier.id === supplierId && !supplier.archivedAt,
        )
      : undefined;
  const intakeClassification = [
    categoriesQuery.data?.find(({ id }) => id === intakeCategoryId)?.name,
    subcategoriesQuery.data?.find(({ id }) => id === intakeSubcategoryId)?.name,
    segmentsQuery.data?.find(({ id }) => id === intakeSegmentId)?.name,
  ];
  const intakeSizeValid = availableInventorySize(size, intakeClassification);
  const intakeClassificationComplete =
    activeIntakeCategories?.some(({ id }) => id === intakeCategoryId) &&
    activeIntakeSubcategories?.some(({ id }) => id === intakeSubcategoryId) &&
    activeIntakeSegments?.some(({ id }) => id === intakeSegmentId);
  const intakeSupplierIsAvailable = Boolean(
    supplierId &&
    intakeSupplierAvailabilityQuery.isSuccess &&
    !intakeSupplierAvailabilityQuery.isFetching &&
    selectedIntakeSupplier,
  );
  const intakeSupplierUnavailable = Boolean(
    supplierId &&
    intakeSupplierAvailabilityQuery.isSuccess &&
    !intakeSupplierAvailabilityQuery.isFetching &&
    !selectedIntakeSupplier,
  );
  const inventoryQuery = useQuery({
    queryKey: [
      "f03",
      "inventory",
      itemSearch,
      effectiveItemStatus,
      inventoryPublication,
      inventoryPhotos,
      inventorySupplierId,
      inventoryCategoryId,
      inventorySubcategoryId,
      inventorySegmentId,
      showDonationEligible,
      showWithoutTariff,
      page,
      pageSize,
    ],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        status: effectiveItemStatus,
        page: String(page),
        pageSize: String(pageSize),
      });
      if (itemSearch.trim()) params.set("q", itemSearch.trim());
      if (inventoryPublication) params.set("publication", inventoryPublication);
      if (inventoryPhotos) params.set("inventoryPhotos", inventoryPhotos);
      if (inventorySupplierId) params.set("supplierId", inventorySupplierId);
      if (inventoryCategoryId) params.set("categoryId", inventoryCategoryId);
      if (inventorySubcategoryId)
        params.set("subcategoryId", inventorySubcategoryId);
      if (inventorySegmentId) params.set("segmentId", inventorySegmentId);
      if (showDonationEligible) params.set("donationEligible", "true");
      if (showWithoutTariff) params.set("withoutTariff", "true");
      return requestJson<InventoryList>(`/api/v1/inventory?${params}`, {
        signal,
      });
    },
    enabled: Boolean(session && canInventory && selectedArea === "inventario"),
  });
  const recentItemsQuery = useQuery({
    queryKey: ["f03", "inventory", "recent"],
    queryFn: ({ signal }) =>
      requestJson<RecentInventoryItem[]>("/api/v1/inventory/recent", {
        signal,
      }),
    enabled: Boolean(
      session &&
      canInventory &&
      selectedArea === "recepcion" &&
      receptionView === "recent",
    ),
  });
  const itemDetailQuery = useQuery({
    queryKey: ["f03", "inventory", "detail", selectedItemId],
    queryFn: () =>
      requestJson<InventoryDetail>(`/api/v1/inventory/${selectedItemId}`),
    enabled: Boolean(
      session &&
      canInventory &&
      selectedArea === "inventario" &&
      selectedItemId,
    ),
  });
  const tariffsQuery = useQuery({
    queryKey: ["f03", "tariffs"],
    queryFn: () => requestJson<Tariff[]>("/api/v1/pricing/tariffs"),
    enabled: Boolean(
      session &&
      canInventory &&
      (selectedArea === "recepcion" || inventoryEditOpen),
    ),
  });
  const campaignsQuery = useQuery({
    queryKey: ["f03", "campaigns"],
    queryFn: () => requestJson<Campaign[]>("/api/v1/pricing/campaigns"),
    enabled: Boolean(session && canCampaigns && selectedArea === "promociones"),
  });
  const intakeTariffValid = !tariffsQuery.isError && tariffsQuery.data?.some(({ label }) => label === tariffLabel);
  const quoteQuery = useQuery({
    queryKey: ["f03", "quote", selectedItemId],
    queryFn: () =>
      requestJson<PriceQuote>(`/api/v1/inventory/${selectedItemId}/quote`),
    enabled: Boolean(
      session &&
      canInventory &&
      selectedArea === "inventario" &&
      selectedItemId,
    ),
  });

  const selectedSupplierRecords = (suppliersQuery.data?.data ?? []).filter(
    (supplier) => selectedSupplierIds.includes(supplier.id),
  );
  const selectionIsCurrent =
    selectedSupplierRecords.length === selectedSupplierIds.length;
  const selectedSuppliersAreActive =
    selectionIsCurrent &&
    selectedSupplierRecords.length > 0 &&
    selectedSupplierRecords.every((supplier) => !supplier.archivedAt);
  const selectedSuppliersAreArchived =
    selectionIsCurrent &&
    selectedSupplierRecords.length > 0 &&
    selectedSupplierRecords.every((supplier) => Boolean(supplier.archivedAt));
  const selectedSupplierForEmail =
    selectedSupplierRecords.length === 1 ? selectedSupplierRecords[0] : null;
  const canComposeSelectedSupplierEmail = Boolean(
    selectedSupplierForEmail?.email &&
    supplierEmailPattern.test(selectedSupplierForEmail.email),
  );
  const today = businessDateQuery.data?.businessDate;
  const campaignBps = centsFromInput(campaignPercent.replace(/[.,]$/, "")) ?? 0;
  const campaignTargetValid = campaignScope === "all" ||
    (campaignScope === "category"
      ? categoriesQuery.data?.some(({ id, isActive }) => isActive && id === campaignCategoryId)
      : segmentsQuery.data?.some(({ id, isActive }) => isActive && id === campaignSegmentId));
  const campaignTerm = normalizeSearchText(campaignSearch);
  const visibleCampaigns = (campaignsQuery.data ?? []).filter((campaign) => {
    if (campaignTerm && !normalizeSearchText(campaign.name).includes(campaignTerm))
      return false;
    switch (campaignStatus) {
      case "active":
        return (
          today &&
          campaign.isActive &&
          campaign.startsOn <= today &&
          today < campaign.endsOn
        );
      case "inactive":
        return !campaign.isActive;
      case "past":
        return today && campaign.endsOn <= today;
      case "future":
        return today && campaign.startsOn > today;
      default:
        return true;
    }
  });
  const selectedCampaign = visibleCampaigns.find(
    (campaign) => campaign.id === selectedCampaignId,
  );
  const linkedItem =
    itemDetailQuery.data?.item.id === linkedInventoryItem
      ? itemDetailQuery.data.item
      : undefined;
  const inventoryItems = inventoryQuery.data?.data ?? [];
  const visibleInventoryItems = linkedItem
    ? [linkedItem, ...inventoryItems.filter(({ id }) => id !== linkedItem.id)]
    : inventoryItems;
  const checkedInventory = visibleInventoryItems.filter(({ id }) =>
    checkedInventoryIds.includes(id),
  );
  const checkedItem =
    checkedInventory.length === 1 ? checkedInventory[0] : undefined;
  const canPreloadSale = can(session, "sales.manage");
  const setSelectedItemId = (id: string | null) => {
    setExpandedInventoryItemId(id);
    if (linkedInventoryItem) {
      const params = new URLSearchParams(location.search);
      params.delete("prenda");
      void navigate(
        { pathname: location.pathname, search: params.toString() },
        { replace: true },
      );
    }
  };
  const resetInventoryList = (nextPage = 1) => {
    setPage(nextPage);
    setCheckedInventoryIds([]);
    setSelectedItemId(null);
  };
  const toggleInventoryCheck = (itemId: string) => {
    setCheckedInventoryIds((current) =>
      current.includes(itemId)
        ? current.filter((id) => id !== itemId)
        : [...current, itemId],
    );
  };
  const openSelectedInventoryEdit = () => {
    const item = checkedItem;
    if (!item || item.status !== "available") return;
    setInventoryActionItem(item);
    setInventoryEditDraft({
      categoryId: item.categoryId ?? "",
      subcategoryId: item.subcategoryId ?? "",
      segmentId: item.segmentId ?? "",
      productName: item.productName ?? "",
      tariffLabel: item.tariffLabel,
      color: item.color ?? "",
      size: item.size ?? "",
      brand: item.brand ?? "",
    });
    setInventoryEditOpen(true);
  };
  const openInventoryAction = (action: "donate" | "return" | "price") => {
    if (!checkedItem) return;
    setInventoryActionItem(checkedItem);
    setItemReason("");
    setInventoryActionDialog(action);
  };
  const addInventoryToSale = () => {
    if (
      !session ||
      !canPreloadSale ||
      !checkedInventory.length ||
      checkedInventory.some(({ status }) => status !== "available")
    )
      return;
    try {
      const count = stageSalePreload(
        session.actor.id,
        checkedInventory.map(({ code }) => code),
      );
      setCheckedInventoryIds([]);
      notify({
        kind: "success",
        title: "Prendas precargadas",
        message: `Abrí Ventas para continuar con ${count === 1 ? "la prenda precargada" : `las ${count} prendas precargadas`}.`,
      });
    } catch (error) {
      notify({
        kind: "warning",
        title: "No se pudo precargar la venta",
        message:
          error instanceof Error &&
          error.message === "La venta admite hasta 50 prendas."
            ? error.message
            : "La precarga no está disponible en esta pestaña.",
        persistent: true,
      });
    }
  };

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["f03"] });
  };

  const clearSupplierSelection = () => {
    setSelectedSupplierIds([]);
    setSelectedSupplierId(null);
    setSupplierEditOpen(false);
    setDeleteEligibility(null);
  };

  const suppliersSearchField = useCatalogSearch(supplierSearch, (value) => {
    setSupplierSearch(value);
    setSupplierPage(1);
    clearSupplierSelection();
  });
  const inventorySearchField = useCatalogSearch(itemSearch, (value) => {
    setItemSearch(value);
    resetInventoryList();
  });
  const toggleSupplierSelection = (supplier: Supplier) => {
    const next = selectedSupplierIds.includes(supplier.id)
      ? selectedSupplierIds.filter((id) => id !== supplier.id)
      : [...selectedSupplierIds, supplier.id];
    setSelectedSupplierIds(next);
    setDeleteEligibility(null);
  };

  const intakeDraftBody: Omit<CreateInventoryItemRequest, "supplierId"> = {
    categoryId: intakeCategoryId || null,
    subcategoryId: intakeSubcategoryId || null,
    segmentId: intakeSegmentId || null,
    productName: productName.trim() || null,
    tariffLabel: tariffLabel.trim(),
    color: color || null,
    size: size || null,
    brand: brand ? normalizeInventoryAttribute(brand) || null : null,
    ...(receivedOn ? { receivedOn } : {}),
  };
  const intakeBody: CreateInventoryItemRequest = {
    ...intakeDraftBody,
    supplierId,
  };
  const clearIntakeDraftFields = () => {
    setCategoryId(undefined);
    setSubcategoryId(undefined);
    setSegmentId(undefined);
    setProductName("");
    setTariffLabel("");
    setReceivedOn(undefined);
    setColor("");
    setSize("");
    setBrand("");
    setIntakePhotos([]);
    setIntakePhotoError(null);
  };
  const clearIntakeForm = () => {
    setSupplierId("");
    setIntakeSupplierSearch("");
    setIntakeSupplierPage(1);
    clearIntakeDraftFields();
  };
  const supplierCreate = useMutation({
    mutationFn: async () => {
      const body = {
        name: supplierName.trim(),
        email: supplierEmail.trim() || null,
        phone: supplierPhone.trim() || null,
        donationConsent,
      };
      const key = newIdempotencyKey(supplierKey, body);
      return requestJson<Supplier>("/api/v1/suppliers", {
        method: "POST",
        headers: headers(session?.csrfToken ?? "", key),
        body: JSON.stringify(body),
      });
    },
    onSuccess: async (supplier) => {
      supplierKey.current = null;
      setSupplierName("");
      setSupplierEmail("");
      setSupplierPhone("");
      setShowSupplierContactErrors(false);
      setDonationConsent("unknown");
      setSupplierId(supplier.id);
      notify({
        kind: "success",
        title: "Proveedora registrada",
        message: "La ficha conserva su identidad independiente.",
      });
      await refresh();
    },
  });
  const supplierUpdate = useMutation({
    mutationFn: (input: { id: string; body: Record<string, unknown> }) =>
      requestJson<Supplier>(`/api/v1/suppliers/${input.id}`, {
        method: "PATCH",
        headers: headers(session?.csrfToken ?? ""),
        body: JSON.stringify(input.body),
      }),
    onSuccess: async () => {
      setSupplierEditOpen(false);
      notify({
        kind: "success",
        title: "Cambios guardados",
        message: "La ficha de la proveedora se actualizó.",
      });
      await refresh();
    },
  });
  const supplierBulkState = useMutation({
    mutationFn: async (input: {
      supplierIds: readonly string[];
      restore: boolean;
    }) => {
      const body = { supplierIds: [...input.supplierIds] };
      const key = newIdempotencyKey(supplierBulkStateKey, body);
      return requestJson<{ data: Supplier[] }>(
        `/api/v1/suppliers/${input.restore ? "bulk-restore" : "bulk-archive"}`,
        {
          method: "POST",
          headers: headers(session?.csrfToken ?? "", key),
          body: JSON.stringify(body),
        },
      );
    },
    onSuccess: async ({ data }, input) => {
      supplierBulkStateKey.current = null;
      clearSupplierSelection();
      notify({
        kind: "success",
        title: input.restore
          ? "Proveedoras restauradas"
          : "Proveedoras archivadas",
        message: `Se ${input.restore ? "restauraron" : "archivaron"} ${data.length} ${data.length === 1 ? "ficha" : "fichas"}. Sus relaciones e historial se conservaron.`,
      });
      await refresh();
    },
  });
  const supplierDeletePreflight = useMutation({
    mutationFn: (supplierIds: readonly string[]) =>
      requestJson<BulkSupplierDeletePreflight>(
        "/api/v1/suppliers/bulk-delete/preflight",
        {
          method: "POST",
          headers: headers(session?.csrfToken ?? ""),
          body: JSON.stringify({ supplierIds }),
        },
      ),
  });
  const notifyBlockedSupplier = (
    result: BulkSupplierDeletePreflight["results"][number],
  ) => {
    const supplier = suppliersQuery.data?.data.find(
      (item) => item.id === result.supplierId,
    );
    const reason = deleteEligibilityReason(result.reason);
    notify({
      kind: "error",
      title: "No se eliminó ninguna ficha.",
      message: supplier
        ? `${supplier.name} · ${supplierContactReference(supplier)}. ${reason}`
        : reason,
      persistent: true,
    });
  };
  const supplierBulkDelete = useMutation({
    mutationFn: async (supplierIds: readonly string[]) => {
      const body = { supplierIds: [...supplierIds] };
      const key = newIdempotencyKey(supplierBulkDeleteKey, body);
      return requestJson<BulkSupplierDeleteResult>(
        "/api/v1/suppliers/bulk-delete",
        {
          method: "POST",
          headers: headers(session?.csrfToken ?? "", key),
          body: JSON.stringify(body),
        },
      );
    },
    onSuccess: async (result) => {
      supplierBulkDeleteKey.current = null;
      clearSupplierSelection();
      notify({
        kind: "success",
        title: "Eliminación definitiva confirmada",
        message: `Se eliminaron ${result.deletedCount} fichas aisladas. No se eliminaron prendas ni historiales comerciales.`,
      });
      await refresh();
    },
    onError: async (error, supplierIds) => {
      if (
        error instanceof ApiClientError &&
        (error.code === "SUPPLIER_BULK_DELETE_BLOCKED" ||
          error.code === "SUPPLIER_HAS_RELATIONS")
      ) {
        if (supplierIds.length > 1) {
          void supplierDeletePreflight
            .mutateAsync(supplierIds)
            .then(setDeleteEligibility)
            .catch(() => undefined);
          return;
        }
        notifiedErrors.current.add(error);
        const eligibility = await supplierDeletePreflight
          .mutateAsync(supplierIds)
          .catch(() => undefined);
        const blocked = eligibility?.results.find((result) => !result.eligible);
        if (blocked) notifyBlockedSupplier(blocked);
        else
          notify({
            kind: "error",
            title: "No se eliminó ninguna ficha.",
            message: error.message,
          });
      }
    },
  });
  const itemCreate = useMutation({
    mutationFn: async (input: {
      body: CreateInventoryItemRequest;
      photos: readonly File[];
    }) => {
      const key = newIdempotencyKey(inventoryKey, input.body);
      const item = await requestJson<InventoryItem>("/api/v1/inventory", {
        method: "POST",
        headers: headers(session?.csrfToken ?? "", key),
        body: JSON.stringify(input.body),
      });
      const photos = await attachReceiptPhotos(
        item.id,
        input.photos,
        session?.csrfToken ?? "",
      );
      return {
        item,
        photoFailures: photos.failedFiles,
        photoMessage: photos.message,
        photoFiles: input.photos,
        photoCount: input.photos.length,
      };
    },
    onSuccess: async ({
      item,
      photoFailures,
      photoMessage,
      photoFiles,
      photoCount,
    }) => {
      inventoryKey.current = null;
      if (intakeCart.length) clearIntakeDraftFields();
      else clearIntakeForm();
      if (photoFailures.length) {
        setPhotoRecovery({ item, files: photoFiles });
        notify({
          kind: "warning",
          title: "Prenda registrada; faltan fotos",
          message: `${itemLabel(item.code, item.productName)} quedó registrada, pero no pudimos confirmar ${photoFailures.length} fotografía(s). ${photoMessage ?? "Podés reintentarlo desde este aviso o cargarlas luego en Inventario."}`,
          persistent: true,
          dedupeKey: `receipt-photo-partial:${item.id}`,
        });
      } else {
        setPhotoRecovery(null);
        notify({
          kind: "success",
          title: "Prenda recibida",
          message: `${itemLabel(item.code, item.productName)} quedó registrada${photoCount ? " con sus fotografías" : ""}.`,
        });
      }
      await refresh();
    },
  });
  const intakeBatchCreate = useMutation({
    mutationFn: async (cart: readonly IntakeCartItem[]) => {
      const body = {
        supplierId,
        items: cart.map((entry) => entry.body),
      };
      const key = newIdempotencyKey(batchKey, body);
      const items = await requestJson<InventoryItem[]>(
        "/api/v1/inventory/batches",
        {
          method: "POST",
          headers: headers(session?.csrfToken ?? "", key),
          body: JSON.stringify(body),
        },
      );
      const photoFailures: {
        item: InventoryItem;
        files: readonly File[];
        message?: string;
      }[] = [];
      for (const [index, item] of items.entries()) {
        const entry = cart[index];
        if (!entry?.photos.length) continue;
        const outcome = await attachReceiptPhotos(
          item.id,
          entry.photos,
          session?.csrfToken ?? "",
        );
        if (outcome.failedFiles.length)
          photoFailures.push({
            item,
            files: outcome.failedFiles,
            ...(outcome.message ? { message: outcome.message } : {}),
          });
      }
      return { items, photoFailures };
    },
    onSuccess: async ({ items, photoFailures }) => {
      if (photoFailures.length) {
        setBatchOutcomeUncertain(false);
        setBatchCommittedWithPhotoFailures(true);
        notify({
          kind: "warning",
          title: "Prendas registradas; faltan fotos",
          message: `${items.length} prendas quedaron registradas en una sola transacción, pero hay fotografías sin confirmar. El carrito se conserva para reintentar. Las prendas ya aparecen en Inventario.`,
          persistent: true,
          dedupeKey: `receipt-batch-photo-partial:${items.map((item) => item.id).join(",")}`,
        });
      } else {
        setIntakeCart([]);
        clearIntakeForm();
        setBatchOutcomeUncertain(false);
        setBatchCommittedWithPhotoFailures(false);
        batchKey.current = null;
        notify({
          kind: "success",
          title: "Recepción por lote confirmada",
          message: `Se registraron ${items.length} prendas individuales.`,
        });
      }
      await refresh();
    },
    onError: (error) => {
      if (
        error instanceof ApiClientError &&
        (error.status === 0 || error.status >= 500)
      )
        setBatchOutcomeUncertain(true);
    },
  });
  function reportDuplicateClassification(
    error: Error,
    kind: keyof typeof classificationLabels,
  ) {
    if (
      !(error instanceof ApiClientError) ||
      error.code !== "RESOURCE_CONFLICT"
    )
      return;
    notifiedErrors.current.add(error);
    notify({
      kind: "warning",
      title: "Ese nombre ya existe",
      message: `Ya existe ${kind === "segment" ? "un" : "una"} ${classificationLabels[kind]} con ese nombre${kind === "subcategory" ? " en la categoría elegida" : ""}.`,
    });
  }

  const classificationCreate = useMutation({
    mutationFn: (input: {
      kind: "category" | "subcategory" | "segment";
      name: string;
      parentId?: string;
    }) =>
      requestJson<Classification>(`/api/v1/classifications/${input.kind}`, {
        method: "POST",
        headers: headers(session?.csrfToken ?? ""),
        body: JSON.stringify({
          name: input.name,
          ...(input.parentId ? { parentId: input.parentId } : {}),
        }),
      }),
    onError: (error, { kind }) => reportDuplicateClassification(error, kind),
    onSuccess: async (_, { kind }) => {
      if (kind === "category") setNewCategory("");
      if (kind === "subcategory") setNewSubcategory("");
      if (kind === "segment") setNewSegment("");
      notify({
        kind: "success",
        title: `${classificationTitle(kind)} agregad${kind === "segment" ? "o" : "a"}`,
        message: "Ya se puede usar para nuevas prendas.",
      });
      await refresh();
    },
  });
  const classificationUpdate = useMutation({
    mutationFn: (input: {
      kind: "category" | "subcategory" | "segment";
      id: string;
      name: string;
      expectedName: string;
    }) =>
      requestJson<Classification>(
        `/api/v1/classifications/${input.kind}/${input.id}`,
        {
          method: "PATCH",
          headers: headers(session?.csrfToken ?? ""),
          body: JSON.stringify({
            name: input.name,
            expectedName: input.expectedName,
          }),
        },
      ),
    onError: (error, { kind }) => reportDuplicateClassification(error, kind),
    onSuccess: async (_, { kind }) => {
      notify({
        kind: "success",
        title: `${classificationTitle(kind)} editad${kind === "segment" ? "o" : "a"}`,
        message: "Se conservó su identificador y las prendas vinculadas.",
      });
      await refresh();
    },
  });
  const classificationDelete = useMutation({
    mutationFn: (input: {
      kind: keyof typeof classificationLabels;
      ids: string[];
    }) =>
      requestJson<{ deletedCount: number }>(
        `/api/v1/classifications/${input.kind}`,
        {
          method: "DELETE",
          headers: headers(session?.csrfToken ?? ""),
          body: JSON.stringify({ ids: input.ids }),
        },
      ),
    onSuccess: async ({ deletedCount }) => {
      notify({
        kind: "success",
        title: "Clasificaciones actualizadas",
        message:
          deletedCount === 1
            ? "Clasificación eliminada"
            : `${deletedCount} clasificaciones eliminadas`,
      });
      await refresh();
    },
  });
  const itemUpdate = useMutation({
    mutationFn: (input: { id: string; body: Record<string, unknown> }) =>
      requestJson<InventoryItem>(`/api/v1/inventory/${input.id}`, {
        method: "PATCH",
        headers: headers(session?.csrfToken ?? ""),
        body: JSON.stringify(input.body),
      }),
    onSuccess: async () => {
      setInventoryEditOpen(false);
      notify({
        kind: "success",
        title: "Ficha actualizada",
        message: "Se conservaron la identidad y el historial de la prenda.",
      });
      await refresh();
    },
  });
  const priceExceptionAttempt = useMutation({
    mutationFn: async (input: {
      id: string;
      attemptedPriceCents: number;
      reason: string;
    }) => {
      const body = {
        attemptedPriceCents: input.attemptedPriceCents,
        reason: input.reason,
      };
      const key = newIdempotencyKey(priceExceptionKey, {
        id: input.id,
        ...body,
      });
      return requestJson<never>(
        `/api/v1/inventory/${input.id}/price-exception-attempts`,
        {
          method: "POST",
          headers: headers(session?.csrfToken ?? "", key),
          body: JSON.stringify(body),
        },
      );
    },
    onSettled: refresh,
  });
  const transition = useMutation({
    mutationFn: (input: {
      id: string;
      action: "return" | "donate";
      reason: string;
    }) => {
      const body = { reason: input.reason };
      const key = newIdempotencyKey(transitionKey, {
        id: input.id,
        action: input.action,
        ...body,
      });
      return requestJson<InventoryItem>(
        `/api/v1/inventory/${input.id}/${input.action}`,
        {
          method: "POST",
          headers: headers(session?.csrfToken ?? "", key),
          body: JSON.stringify(body),
        },
      );
    },
    onSuccess: async (item) => {
      transitionKey.current = null;
      setItemReason("");
      notify({
        kind: "success",
        title:
          item.status === "returned"
            ? "Devolución registrada"
            : "Donación registrada",
        message:
          item.status === "returned"
            ? "La prenda quedó devuelta a su proveedora; el historial se conserva."
            : "La prenda quedó donada con el consentimiento vigente; el historial se conserva.",
      });
      await refresh();
    },
  });
  const photoChanges = useMutation({
    mutationFn: async (input: {
      itemId: string;
      drafts: readonly PhotoDraft[];
      originalPhotoIds: readonly string[];
    }) => {
      const originalIds = new Set(input.originalPhotoIds);
      const initial = await requestJson<InventoryDetail>(
        `/api/v1/inventory/${input.itemId}`,
      );
      const currentIds = new Set(initial.photos.map((photo) => photo.id));
      const photoIds: string[] = [];
      for (const draft of input.drafts) {
        if (draft.markedForDeletion) continue;
        if (!draft.file) {
          if (originalIds.has(draft.id)) photoIds.push(draft.id);
          continue;
        }
        const before = new Set(currentIds);
        const detail = originalIds.has(draft.id)
          ? await uploadImage<InventoryDetail>(
              `/api/v1/inventory/${input.itemId}/photos/${draft.id}`,
              draft.file,
              session?.csrfToken ?? "",
              "PUT",
            )
          : await uploadImage<InventoryDetail>(
              `/api/v1/inventory/${input.itemId}/photos`,
              draft.file,
              session?.csrfToken ?? "",
            );
        for (const photo of detail.photos) currentIds.add(photo.id);
        const id = originalIds.has(draft.id)
          ? draft.id
          : detail.photos.find((photo) => !before.has(photo.id))?.id;
        if (!id)
          throw new Error("No se pudo identificar la foto recién guardada.");
        photoIds.push(id);
      }
      const deletePhotoIds = input.originalPhotoIds.filter(
        (id) => !photoIds.includes(id),
      );
      return requestJson<InventoryDetail>(
        `/api/v1/inventory/${input.itemId}/photos/changes`,
        {
          method: "PATCH",
          headers: headers(session?.csrfToken ?? ""),
          body: JSON.stringify({ photoIds, deletePhotoIds }),
        },
      );
    },
    onSuccess: async () => {
      notify({
        kind: "success",
        title: "Cambios de fotos guardados",
        message:
          "Se aplicaron el orden y las eliminaciones. Los archivos retirados quedaron programados para limpieza.",
      });
      await refresh();
      setPhotoEditRevision((value) => value + 1);
    },
    onError: async (error) => {
      notify({
        kind: "warning",
        title: "Revisá las fotos guardadas",
        message:
          `Una parte de la carga pudo haberse aplicado. Actualizamos la ficha para mostrar el estado real; revisá las fotos antes de volver a intentar. ${error instanceof Error ? error.message : ""}`.trim(),
        persistent: true,
      });
      await refresh();
      setPhotoEditRevision((value) => value + 1);
    },
  });
  const campaignCreate = useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      requestJson<Campaign>("/api/v1/pricing/campaigns", {
        method: "POST",
        headers: headers(session?.csrfToken ?? ""),
        body: JSON.stringify(input),
      }),
    onSuccess: async () => {
      setCampaignName("");
      setCampaignCategoryId("");
      setCampaignPercent("0");
      setCampaignStart("");
      setCampaignEnd("");
      notify({
        kind: "success",
        title: "Promoción guardada",
        message: "Solo aplica dentro de su vigencia configurada.",
      });
      await refresh();
    },
  });
  const campaignUpdate = useMutation({
    mutationFn: (input: {
      id: string;
      name: string;
      scope: Campaign["scope"];
      categoryId: string | null;
      segmentId: string | null;
      percentBasisPoints: number;
      startsOn: string;
      endsOn: string;
      isActive: boolean;
      expectedVersion: number;
    }) =>
      requestJson<Campaign>(`/api/v1/pricing/campaigns/${input.id}`, {
        method: "PATCH",
        headers: headers(session?.csrfToken ?? ""),
        body: JSON.stringify({
          name: input.name,
          scope: input.scope,
          categoryId: input.categoryId,
          segmentId: input.segmentId,
          percentBasisPoints: input.percentBasisPoints,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          isActive: input.isActive,
          expectedVersion: input.expectedVersion,
        }),
      }),
    onSuccess: async () => {
      setCampaignEditOpen(false);
      notify({
        kind: "success",
        title: "Promoción actualizada",
        message: "Se conservan las condiciones de las operaciones anteriores.",
      });
      await refresh();
    },
  });

  useEffect(() => {
    if (selectedArea !== "proveedoras") return;
    for (const [error, title] of [
      [suppliersQuery.error, "No se pudieron consultar las proveedoras"],
      [supplierDetailQuery.error, "No se pudo consultar la ficha"],
    ] as const) {
      if (!error || notifiedErrors.current.has(error)) continue;
      notifiedErrors.current.add(error);
      notify({ kind: "error", title, message: error.message });
    }
  }, [selectedArea, suppliersQuery.error, supplierDetailQuery.error, notify]);

  useEffect(() => {
    const mutationErrors = [
      supplierCreate.error,
      supplierUpdate.error,
      supplierBulkState.error,
      supplierBulkDelete.error,
      itemCreate.error,
      intakeBatchCreate.error,
      classificationCreate.error,
      classificationUpdate.error,
      classificationDelete.error,
      itemUpdate.error,
      priceExceptionAttempt.error,
      transition.error,
      campaignCreate.error,
      campaignUpdate.error,
    ];
    for (const error of mutationErrors) {
      if (!error) continue;
      if (notifiedErrors.current.has(error)) continue;
      notifiedErrors.current.add(error);
      const apiError = error instanceof ApiClientError ? error : null;
      const isBlockedPriceAttempt =
        apiError?.code === "INDIVIDUAL_PRICE_EXCEPTION_BLOCKED";
      const key = apiError
        ? `${apiError.status}:${apiError.code}:${apiError.message}`
        : `unexpected:${error.name}`;
      notify({
        kind:
          apiError?.status === 0 ||
          apiError?.status === 409 ||
          isBlockedPriceAttempt
            ? "warning"
            : "error",
        title: isBlockedPriceAttempt
          ? "Intento rechazado y registrado"
          : apiError?.status === 0
            ? "Resultado sin confirmar"
            : apiError?.status === 409
              ? "La operación no se aplicó"
              : "No se pudo completar la operación",
        message:
          apiError?.status === 0
            ? "No recibimos confirmación del servidor. Consultá el estado de la ficha antes de repetir la acción."
            : (apiError?.message ??
              "Revisá los datos o la conexión e intentá nuevamente."),
        persistent:
          !isBlockedPriceAttempt &&
          error !== classificationDelete.error &&
          (apiError?.status === 0 ||
            apiError?.status === 409 ||
            (apiError?.status ?? 0) >= 500),
        dedupeKey: key,
      });
    }
  }, [
    supplierCreate.error,
    supplierUpdate.error,
    supplierBulkState.error,
    supplierBulkDelete.error,
    itemCreate.error,
    intakeBatchCreate.error,
    classificationCreate.error,
    classificationUpdate.error,
    classificationDelete.error,
    itemUpdate.error,
    priceExceptionAttempt.error,
    transition.error,
    campaignCreate.error,
    campaignUpdate.error,
    notify,
  ]);

  const addIntakeDraftToCart = () => {
    if (batchOutcomeUncertain || batchCommittedWithPhotoFailures) return;
    if (!intakeSupplierIsAvailable || !intakeClassificationComplete || !intakeTariffValid || !intakeSizeValid) {
      notify({
        kind: "warning",
        title: "Completá los datos obligatorios",
        message:
          "Elegí una proveedora activa, completá la clasificación y seleccioná una tarifa. Si indicás el talle, verificá que sea compatible.",
      });
      return;
    }
    const photoProblem = photoFileError(intakePhotos);
    if (photoProblem) {
      setIntakePhotoError(photoProblem);
      return;
    }
    const entry: IntakeCartItem = {
      id: crypto.randomUUID(),
      body: intakeDraftBody,
      photos: [...intakePhotos],
    };
    setIntakeCart((current) => [...current, entry]);
    clearIntakeDraftFields();
    notify({
      kind: "info",
      title: "Prenda precargada",
      message: "Todavía no se asignó un código ni se guardó en Inventario.",
    });
  };

  const requestBatchIntake = () => {
    if (!intakeCart.length || !supplierId) return;
    if (
      !intakeSupplierIsAvailable &&
      !batchOutcomeUncertain &&
      !batchCommittedWithPhotoFailures
    ) {
      notify({
        kind: "warning",
        title: "Proveedora no disponible",
        message:
          "Elegí una proveedora activa antes de registrar el lote. El borrador se conserva.",
      });
      return;
    }
    const selectedSupplier = selectedIntakeSupplier;
    setConfirmation({
      title: "Confirmar recepción por lote",
      message: `Se registrarán ${intakeCart.length} ${intakeCart.length === 1 ? "prenda" : "prendas"} de ${selectedSupplier?.name ?? "la proveedora seleccionada"}. ${intakeCart.filter((entry) => entry.photos.length).length} unidad(es) incluyen fotografías opcionales. Si falla la validación de una prenda, no se registrará ninguna.`,
      confirmLabel: `Registrar ${intakeCart.length} ${intakeCart.length === 1 ? "prenda" : "prendas"}`,
      onConfirm: () => {
        cancelConfirmation();
        intakeBatchCreate.mutate(intakeCart);
      },
    });
  };

  if (!session)
    return (
      <section className="surface-card auth-card">
        <h1>Gestión F03</h1>
        <p>Iniciá sesión para continuar.</p>
      </section>
    );
  if (selectedArea === "precios")
    return <Navigate to="/gestion/tarifario" replace />;
  if (
    !selectedArea &&
    !canSuppliers &&
    !canInventory &&
    !canTariffs &&
    !canCampaigns
  ) {
    if (can(session, "sales.manage"))
      return <Navigate to="/gestion/ventas" replace />;
    if (canReadAccount) return <Navigate to="/gestion/saldos" replace />;
    if (can(session, "cash.read"))
      return <Navigate to="/gestion/caja" replace />;
  }
  if (!canSuppliers && !canInventory && !canTariffs && !canCampaigns)
    return (
      <section className="surface-card auth-card">
        <h1>Acceso restringido</h1>
        <p>Tu cuenta no tiene facultades habilitadas para esta etapa.</p>
      </section>
    );

  const areaTitles: Record<string, string> = {
    proveedoras: "Proveedoras",
    recepcion: "Recepción de prendas",
    inventario: "Inventario",
    tarifario: "Tarifario",
    promociones: "Promociones",
  };
  const areaAllowed =
    selectedArea === "proveedoras"
      ? canSuppliers
      : selectedArea === "recepcion"
        ? canSuppliers && canInventory
        : selectedArea === "inventario"
          ? canInventory
          : selectedArea === "tarifario"
            ? canTariffs
            : selectedArea === "promociones"
              ? canCampaigns
              : selectedArea === "";

  const renderSelectedItemDetails = (actionItem?: InventoryItem) => {
    const itemId = actionItem?.id ?? selectedItemId;
    if (!itemId) return null;
    return (
      <ItemDetailPanel
        key={
          actionItem
            ? `action:${itemId}`
            : `${itemId}:${itemDetailQuery.data ? "ready" : "loading"}:${photoEditRevision}`
        }
        id={`inventory-detail-${itemId}`}
        detail={actionItem ? undefined : itemDetailQuery.data}
        actionItem={actionItem}
        quote={quoteQuery.data}
        loading={!actionItem && itemDetailQuery.isPending}
        error={actionItem ? null : (itemDetailQuery.error?.message ?? null)}
        quoteError={quoteQuery.error?.message ?? null}
        canRequestPriceReview={canTariffs}
        reason={itemReason}
        onReason={setItemReason}
        actionDialog={inventoryActionDialog}
        onActionDialogChange={setInventoryActionDialog}
        categories={categoriesQuery.data ?? []}
        subcategories={subcategoriesQuery.data ?? []}
        segments={segmentsQuery.data ?? []}
        tariffs={tariffsQuery.data ?? []}
        tariffLoadFailed={tariffsQuery.isError}
        onReturn={() =>
          setConfirmation({
            title: "Confirmar devolución a proveedora",
            message: `La prenda dejará de estar disponible y conservará su historial. No se registra venta ni movimiento de dinero. Motivo: ${itemReason.trim()}`,
            confirmLabel: "Registrar devolución",
            actionsLayout: "columns",
            onConfirm: () => {
              cancelConfirmation();
              transition.mutate({
                id: itemId,
                action: "return",
                reason: itemReason,
              });
            },
          })
        }
        onDonate={() =>
          setConfirmation({
            title: "Confirmar donación",
            message: `¿Seguro que querés donar esta prenda? Dejará de estar disponible y conservará su historial. El servidor volverá a comprobar la antigüedad y el consentimiento vigente. Motivo: ${itemReason.trim()}`,
            confirmLabel: "Registrar donación",
            actionsLayout: "columns",
            onConfirm: () => {
              cancelConfirmation();
              transition.mutate({
                id: itemId,
                action: "donate",
                reason: itemReason,
              });
            },
          })
        }
        onEdit={(body) => itemUpdate.mutate({ id: itemId, body })}
        editDraft={inventoryEditDraft}
        onEditDraftChange={(change) =>
          setInventoryEditDraft((current) =>
            current ? { ...current, ...change } : current,
          )
        }
        onPriceException={(attemptedPriceCents, reason) =>
          priceExceptionAttempt.mutate({
            id: itemId,
            attemptedPriceCents,
            reason,
          })
        }
        onSavePhotos={(drafts) =>
          setConfirmation({
            title: "Guardar cambios de fotos",
            message:
              "Se cargarán las fotos nuevas o reemplazadas y se guardarán en conjunto el orden y las eliminaciones seleccionadas.",
            confirmLabel: "Guardar fotos",
            actionsLayout: "columns",
            onConfirm: () => {
              cancelConfirmation();
              photoChanges.mutate({
                itemId,
                drafts,
                originalPhotoIds:
                  itemDetailQuery.data?.photos.map((photo) => photo.id) ?? [],
              });
            },
          })
        }
        pending={
          transition.isPending ||
          itemUpdate.isPending ||
          priceExceptionAttempt.isPending ||
          photoChanges.isPending
        }
        editOpen={inventoryEditOpen}
        onRequestClose={() => setInventoryEditOpen(false)}
      />
    );
  };

  return (
    <section
      className={`f03-page${selectedArea === "proveedoras" ? " f03-page--suppliers" : selectedArea === "" ? " f03-page--home" : selectedArea === "recepcion" ? " f03-page--reception" : selectedArea === "inventario" ? " f03-page--inventory" : selectedArea === "tarifario" || selectedArea === "promociones" ? " f03-page--workspace" : " surface-card"}`}
      aria-label={selectedArea === "" ? "Inicio de Gestión" : undefined}
    >
      {selectedArea === "" ? (
        <h1 className="visually-hidden">Inicio de Gestión</h1>
      ) : null}
      {selectedArea &&
      selectedArea !== "proveedoras" &&
      selectedArea !== "inventario" &&
      !(selectedArea === "recepcion" && areaAllowed) &&
      !(
        (selectedArea === "tarifario" && canTariffs) ||
        (selectedArea === "promociones" && canCampaigns)
      ) ? (
        <header className="f03-page-header">
          <div>
            <p className="eyebrow">Administración · F03</p>
            <h1 id="f03-title">
              {areaTitles[selectedArea] ?? "Módulo de gestión"}
            </h1>
          </div>
        </header>
      ) : null}
      {selectedArea && !areaAllowed ? (
        <div className="notice-card" role="status">
          <h2>Módulo no disponible para esta cuenta</h2>
          <p>
            No tenés las facultades necesarias para consultar esta pantalla.
          </p>
        </div>
      ) : null}

      {canSuppliers && selectedArea === "proveedoras" ? (
        <section
          className="f03-supplier-section list-workspace"
          aria-labelledby="suppliers-title"
        >
          <h1 id="suppliers-title" className="visually-hidden">
            Proveedoras registradas
          </h1>
          <div className="f03-supplier-summary">
            <SupplierSummary />
          </div>
          <div className="list-workspace__grid">
            <div className="f03-supplier-actions list-workspace__toolbar">
              <SelectionActionBar
                selectedCount={selectedSupplierIds.length}
                noun="proveedora"
                pluralNoun="proveedoras"
                compactCount
                hideEmptyCount
                onClear={clearSupplierSelection}
                helper={
                  !canInventory
                    ? canManagePortal
                      ? "Tu perfil puede consultar las fichas y gestionar el acceso al portal."
                      : "Tu perfil puede consultar las fichas, pero no ejecutar acciones administrativas."
                    : selectedSupplierIds.length === 0
                      ? undefined
                      : !selectionIsCurrent
                        ? "La lista cambió. Limpiá la selección y elegí fichas de la página visible."
                        : !selectedSuppliersAreActive &&
                            !selectedSuppliersAreArchived
                          ? "Las acciones de estado requieren una selección de proveedoras todas activas o todas archivadas."
                          : deleteEligibility?.results.some(
                                (result) => !result.eligible,
                              )
                            ? "El borrado quedó bloqueado para una o más fichas; revisá los motivos que se muestran debajo."
                            : undefined
                }
                search={
                  <CatalogSearch
                    {...suppliersSearchField}
                    label="Buscar proveedoras"
                    placeholder="Nombre, correo o teléfono"
                    maxLength={160}
                  />
                }
                actions={[
                  <IconActionButton
                    key="edit"
                    icon="edit"
                    label="Editar proveedora"
                    hideTooltipAfterClick="until-next-hover"
                    disabled={
                      !canInventory ||
                      selectedSupplierIds.length !== 1 ||
                      !selectionIsCurrent ||
                      supplierEditOpen
                    }
                    disabledReason="Elegí exactamente una proveedora para editar su ficha."
                    onClick={() => {
                      setSelectedSupplierId(selectedSupplierIds[0] ?? null);
                      setSupplierEditOpen(true);
                    }}
                  />,
                  <IconActionButton
                    key="email"
                    icon="mail"
                    label="Redactar correo"
                    hideTooltipAfterClick="until-next-hover"
                    disabled={!canInventory || !canComposeSelectedSupplierEmail}
                    disabledReason="El correo se habilita para una sola proveedora con destinatario válido."
                    onClick={() => {
                      if (selectedSupplierForEmail?.email)
                        setMailRecipient(selectedSupplierForEmail.email);
                    }}
                  />,
                  <IconActionButton
                    key="archive"
                    icon={selectedSuppliersAreArchived ? "restore" : "archive"}
                    label={
                      selectedSuppliersAreArchived ? "Restaurar" : "Archivar"
                    }
                    hideTooltipAfterClick="until-next-hover"
                    disabled={
                      !canInventory ||
                      !selectionIsCurrent ||
                      (!selectedSuppliersAreActive &&
                        !selectedSuppliersAreArchived) ||
                      supplierBulkState.isPending
                    }
                    disabledReason="Seleccioná proveedoras visibles todas activas para archivar o todas archivadas para restaurar."
                    onClick={() => {
                      const restore = selectedSuppliersAreArchived;
                      const ids = [...selectedSupplierIds];
                      const count = ids.length;
                      setConfirmation({
                        title: restore
                          ? `Restaurar ${count} ${count === 1 ? "ficha" : "fichas"}`
                          : `Archivar ${count} ${count === 1 ? "ficha" : "fichas"}`,
                        message: restore
                          ? `Se restaurarán ${count} fichas seleccionadas y volverán a las búsquedas activas. Sus relaciones e historial se conservan.`
                          : `Se archivarán ${count} fichas seleccionadas. Sus relaciones e historial se conservan y ninguna se elimina.`,
                        confirmLabel: restore
                          ? "Restaurar fichas"
                          : "Archivar fichas",
                        onConfirm: () => {
                          cancelConfirmation();
                          supplierBulkState.mutate({
                            supplierIds: ids,
                            restore,
                          });
                        },
                      });
                    }}
                  />,
                  <IconActionButton
                    key="delete"
                    icon="delete"
                    label="Eliminar definitivamente"
                    danger
                    hideTooltipAfterClick="until-next-hover"
                    disabled={
                      !canInventory ||
                      !selectionIsCurrent ||
                      !selectedSuppliersAreActive ||
                      supplierDeletePreflight.isPending ||
                      supplierBulkDelete.isPending
                    }
                    disabledReason="Solo se revisan fichas activas; el servidor debe confirmar que todas son altas aisladas y elegibles."
                    onClick={async () => {
                      const ids = [...selectedSupplierIds];
                      try {
                        const eligibility =
                          await supplierDeletePreflight.mutateAsync(ids);
                        setDeleteEligibility(
                          ids.length > 1 ? eligibility : null,
                        );
                        const blocked = eligibility.results.filter(
                          (result) => !result.eligible,
                        );
                        if (ids.length === 1 && blocked[0]) {
                          notifyBlockedSupplier(blocked[0]);
                          return;
                        }
                        if (blocked.length) {
                          notify({
                            kind: "warning",
                            title: "La eliminación necesita revisión",
                            message: `No se eliminará ninguna ficha. ${blocked.length} de ${ids.length} requieren revisión según sus relaciones o historial.`,
                            persistent: true,
                          });
                          return;
                        }
                        setConfirmation({
                          title: `Eliminar definitivamente ${ids.length} ${ids.length === 1 ? "ficha" : "fichas"}`,
                          message: `La operación eliminará de forma definitiva ${ids.length} fichas aisladas creadas por error. No se eliminarán prendas ni historiales comerciales. El servidor volverá a comprobar todas las condiciones y rechazará el lote completo si alguna cambió.`,
                          confirmLabel: `Eliminar ${ids.length} definitivamente`,
                          risk: "destructive",
                          onConfirm: () => {
                            cancelConfirmation();
                            supplierBulkDelete.mutate(ids);
                          },
                        });
                      } catch (error) {
                        notify({
                          kind: "error",
                          title: "No se pudo revisar la elegibilidad",
                          message:
                            error instanceof Error
                              ? error.message
                              : "Actualizá la lista y volvé a intentarlo.",
                        });
                      }
                    }}
                  />,
                  ...(canInventory
                    ? [
                        <ListPanelButton
                          key="create"
                          id="suppliers-create"
                          open={supplierPanel === "create"}
                          onToggle={() =>
                            setSupplierPanel(
                              supplierPanel === "create" ? null : "create",
                            )
                          }
                          primary
                        >
                          Registrar proveedora
                        </ListPanelButton>,
                      ]
                    : []),
                  <ListPanelButton
                    key="filters"
                    id="suppliers-filters"
                    open={supplierPanel === "filters"}
                    onToggle={() =>
                      setSupplierPanel(
                        supplierPanel === "filters" ? null : "filters",
                      )
                    }
                  >
                    Filtros de proveedoras
                  </ListPanelButton>,
                ]}
              />
            </div>
            {canInventory && (
              <ListPanel
                id="suppliers-create"
                open={supplierPanel === "create"}
                onClose={() => setSupplierPanel(null)}
              >
                <form
                  className="f03-form-grid f03-form-grid--supplier"
                  noValidate
                  onSubmit={(event: FormEvent) => {
                    event.preventDefault();
                    setShowSupplierContactErrors(true);
                    if (
                      supplierContactErrors.email ||
                      supplierContactErrors.phone
                    ) {
                      notify({
                        kind: "error",
                        title: "Revisá los datos de la proveedora",
                        message: [
                          supplierContactErrors.email,
                          supplierContactErrors.phone,
                        ]
                          .filter(Boolean)
                          .join(" "),
                      });
                      document
                        .getElementById(
                          supplierContactErrors.email
                            ? "supplier-email"
                            : "supplier-phone",
                        )
                        ?.focus();
                      return;
                    }
                    setConfirmation({
                      title: "Registrar proveedora",
                      message: `Se creará una ficha para ${supplierName.trim()} con consentimiento de donación ${donationConsent === "yes" ? "sí" : donationConsent === "no" ? "no" : "desconocido"}. Podrás corregirla luego sin perder su identidad.`,
                      confirmLabel: "Registrar proveedora",
                      onConfirm: () => {
                        cancelConfirmation();
                        supplierCreate.mutate();
                      },
                    });
                  }}
                >
                  <FormField
                    id="supplier-name"
                    label="Nombre"
                    required
                    maxLength={160}
                    value={supplierName}
                    onClear={() => setSupplierName("")}
                    onChange={(event) =>
                      setSupplierName(event.currentTarget.value)
                    }
                  />
                  <FormField
                    id="supplier-email"
                    label="Correo (opcional)"
                    type="email"
                    maxLength={320}
                    pattern={SUPPLIER_EMAIL_PATTERN}
                    aria-invalid={Boolean(
                      showSupplierContactErrors && supplierContactErrors.email,
                    )}
                    value={supplierEmail}
                    onClear={() => setSupplierEmail("")}
                    onChange={(event) =>
                      setSupplierEmail(event.currentTarget.value)
                    }
                  />
                  <FormField
                    id="supplier-phone"
                    label="Teléfono (opcional)"
                    type="tel"
                    maxLength={40}
                    pattern={SUPPLIER_PHONE_PATTERN}
                    inputMode="numeric"
                    aria-invalid={Boolean(
                      showSupplierContactErrors && supplierContactErrors.phone,
                    )}
                    autoComplete="tel"
                    value={supplierPhone}
                    onClear={() => setSupplierPhone("")}
                    onChange={(event) =>
                      setSupplierPhone(
                        formatSupplierPhone(event.currentTarget.value),
                      )
                    }
                  />
                  <label className="form-field">
                    <span>Consentimiento de donación</span>
                    <FilterDropdown
                      value={donationConsent}
                      onChange={(event) =>
                        setDonationConsent(
                          event.currentTarget.value as typeof donationConsent,
                        )
                      }
                    >
                      <option value="unknown">Desconocido</option>
                      <option value="yes">Sí</option>
                      <option value="no">No</option>
                    </FilterDropdown>
                  </label>
                  <button
                    className="button"
                    disabled={supplierCreate.isPending || !supplierName.trim()}
                  >
                    {supplierCreate.isPending
                      ? "Guardando…"
                      : "Registrar proveedora"}
                  </button>
                </form>
              </ListPanel>
            )}
            <ListPanel
              id="suppliers-filters"
              open={supplierPanel === "filters"}
              onClose={() => setSupplierPanel(null)}
            >
              <div className="f03-supplier-filter-fields">
                <label className="form-field">
                  <span>Estado de las proveedoras</span>
                  <FilterDropdown
                    value={supplierStatus}
                    onChange={(event) => {
                      setSupplierStatus(
                        event.currentTarget.value as typeof supplierStatus,
                      );
                      setSupplierPage(1);
                      clearSupplierSelection();
                    }}
                  >
                    <option value="active">Activas</option>
                    <option value="archived">Archivadas</option>
                    <option value="all">Todas</option>
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Consentimiento de donación</span>
                  <FilterDropdown
                    value={supplierDonationFilter}
                    onChange={(event) => {
                      setSupplierDonationFilter(
                        event.currentTarget
                          .value as typeof supplierDonationFilter,
                      );
                      setSupplierPage(1);
                      clearSupplierSelection();
                    }}
                  >
                    <option value="">Todas</option>
                    <option value="yes">Dona</option>
                    <option value="no">No dona</option>
                    <option value="unknown">No se sabe</option>
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Prendas asociadas</span>
                  <FilterDropdown
                    value={supplierWithoutItems ? "without" : "all"}
                    onChange={(event) => {
                      setSupplierWithoutItems(
                        event.currentTarget.value === "without",
                      );
                      setSupplierPage(1);
                      clearSupplierSelection();
                    }}
                  >
                    <option value="all">Todas las proveedoras</option>
                    <option value="without">Solo sin prendas asociadas</option>
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Proveedoras por página</span>
                  <FilterDropdown
                    value={supplierPageSize}
                    onChange={(event) => {
                      setSupplierPageSize(Number(event.currentTarget.value));
                      setSupplierPage(1);
                      clearSupplierSelection();
                    }}
                  >
                    <option value="10">10</option>
                    <option value="25">25</option>
                    <option value="50">50</option>
                  </FilterDropdown>
                </label>
                <button
                  type="button"
                  className="button button--quiet list-filter-clear"
                  onClick={() => {
                    setSupplierStatus("active");
                    setSupplierDonationFilter("");
                    setSupplierWithoutItems(false);
                    setSupplierPage(1);
                    clearSupplierSelection();
                  }}
                >
                  Limpiar filtros
                </button>
              </div>
            </ListPanel>
            <div className="f03-supplier-results list-workspace__results">
              {deleteEligibility?.results.some((result) => !result.eligible) ? (
                <div className="message message--error" role="alert">
                  <strong>No se eliminó ninguna ficha.</strong>
                  <ul className="f03-blocked-suppliers">
                    {deleteEligibility.results
                      .filter((result) => !result.eligible)
                      .map((result) => {
                        const supplier = suppliersQuery.data?.data.find(
                          (item) => item.id === result.supplierId,
                        );
                        return (
                          <li key={result.supplierId}>
                            <strong>
                              {supplier?.name ?? "Ficha no disponible"}
                            </strong>
                            {supplier ? (
                              <span>{supplierContactReference(supplier)}</span>
                            ) : null}
                            <span>
                              {deleteEligibilityReason(result.reason)}
                            </span>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              ) : null}
              {suppliersQuery.data?.data.length ? (
                <div className="f03-supplier-columns" aria-hidden="true">
                  <span />
                  <span>Nombre</span>
                  <span>Correo</span>
                  <span>Teléfono</span>
                  <span>¿Dona?</span>
                  <span>Estado</span>
                </div>
              ) : null}
              <div className="f03-list" aria-live="polite">
                {suppliersQuery.isPending ? (
                  <p role="status">Cargando proveedoras…</p>
                ) : null}
                {suppliersQuery.isError ? (
                  <button
                    type="button"
                    className="button button--quiet"
                    onClick={() => void suppliersQuery.refetch()}
                  >
                    Reintentar consulta
                  </button>
                ) : null}
                {suppliersQuery.data?.data.map((supplier) => (
                  <div key={supplier.id} className="f03-supplier-entry">
                    <SupplierCard
                      supplier={supplier}
                      pending={
                        supplierBulkState.isPending ||
                        supplierBulkDelete.isPending
                      }
                      onToggleSelection={() =>
                        toggleSupplierSelection(supplier)
                      }
                      selected={selectedSupplierIds.includes(supplier.id)}
                      expanded={selectedSupplierId === supplier.id}
                      onToggleDetail={() =>
                        setSelectedSupplierId((current) =>
                          current === supplier.id ? null : supplier.id,
                        )
                      }
                    />
                    <ExpandablePanel
                      id={`supplier-detail-${supplier.id}`}
                      content={
                        selectedSupplierId === supplier.id ? (
                          supplierDetailQuery.isError ? (
                            <p role="alert">
                              No pudimos cargar la ficha.{" "}
                              <button
                                className="button button--quiet"
                                type="button"
                                onClick={() =>
                                  void supplierDetailQuery.refetch()
                                }
                              >
                                Reintentar
                              </button>
                            </p>
                          ) : (
                            <SupplierDetailPanel
                              detail={supplierDetailQuery.data}
                              loading={supplierDetailQuery.isPending}
                              onSave={(body) =>
                                supplierUpdate.mutate({ id: supplier.id, body })
                              }
                              pending={supplierUpdate.isPending}
                              canManage={canInventory}
                              canReadAccount={canReadAccount}
                              portalCsrf={
                                canManagePortal ? session?.csrfToken : undefined
                              }
                              editOpen={supplierEditOpen}
                              onRequestClose={() => setSupplierEditOpen(false)}
                              onComposeMail={setMailRecipient}
                            />
                          )
                        ) : null
                      }
                    />
                  </div>
                ))}
                {suppliersQuery.data?.total === 0 ? (
                  <p>No hay resultados para esa búsqueda.</p>
                ) : null}
              </div>
              {suppliersQuery.data ? (
                <div className="f03-pagination">
                  <span>
                    {suppliersQuery.data.total} proveedoras{" "}
                    {supplierStatus === "active"
                      ? "activas"
                      : supplierStatus === "archived"
                        ? "archivadas"
                        : "en total"}
                  </span>
                  <PageNavigation
                    label="Paginación de proveedoras"
                    page={suppliersQuery.data.page}
                    onPrevious={
                      supplierPage > 1
                        ? () => {
                            clearSupplierSelection();
                            setSupplierPage((value) => value - 1);
                          }
                        : undefined
                    }
                    onNext={
                      supplierPage * suppliersQuery.data.pageSize <
                      suppliersQuery.data.total
                        ? () => {
                            clearSupplierSelection();
                            setSupplierPage((value) => value + 1);
                          }
                        : undefined
                    }
                  />
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {canInventory && canSuppliers && selectedArea === "recepcion" ? (
        <section className="f03-section f03-reception" aria-label="Recepción">
          <h1 className="visually-hidden">Recepción de prendas</h1>
          <div
            className="f03-reception-tabs"
            role="group"
            aria-label="Vistas de recepción"
          >
            <button
              className="f03-reception-tabs__button"
              type="button"
              aria-pressed={receptionView === "register"}
              onClick={() => setReceptionView("register")}
            >
              Registrar prendas
            </button>
            <button
              id="recent-intake-tab"
              className="f03-reception-tabs__button"
              type="button"
              aria-controls="recent-intake-panel"
              aria-pressed={receptionView === "recent"}
              onClick={() => setReceptionView("recent")}
            >
              Últimos ingresos
            </button>
            <button
              className="f03-reception-tabs__button"
              type="button"
              aria-pressed={receptionView === "classifications"}
              onClick={() => setReceptionView("classifications")}
            >
              Clasificaciones
            </button>
          </div>
          <div
            className="f03-reception-classification-status"
            hidden={receptionView === "recent"}
          >
            {categoriesQuery.isPending ||
            subcategoriesQuery.isPending ||
            segmentsQuery.isPending ? (
              <p role="status">Cargando clasificaciones…</p>
            ) : null}
            {categoriesQuery.isError ||
            subcategoriesQuery.isError ||
            segmentsQuery.isError ? (
              <div className="message message--error" role="alert">
                <p>
                  No se pudieron cargar todas las clasificaciones. Reintentá
                  antes de guardar.
                </p>
                <button
                  className="button button--quiet button--small"
                  type="button"
                  onClick={() =>
                    void Promise.all([
                      categoriesQuery.refetch(),
                      subcategoriesQuery.refetch(),
                      segmentsQuery.refetch(),
                    ])
                  }
                >
                  Reintentar clasificaciones
                </button>
              </div>
            ) : null}
          </div>
          <div
            className="f03-reception-layout"
            hidden={receptionView !== "register"}
          >
            <article className="f03-reception-card f03-reception-card--form">
              <h2 id="intake-title" className="f03-reception-card__title">
                <AdministrativeIconView name="package-plus" />
                <span>Registrar prendas</span>
              </h2>
              <form
                className="f03-form-grid f03-reception-form"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  if (!intakeSizeValid || !intakeClassificationComplete || !intakeTariffValid) return;
                  if (intakeCart.length > 0) {
                    notify({
                      kind: "warning",
                      title: "Recepción por lote en preparación",
                      message:
                        "Confirmá o vaciá la precarga antes de registrar una prenda individual.",
                    });
                    return;
                  }
                  if (!intakeSupplierIsAvailable) {
                    notify({
                      kind: "warning",
                      title: "Elegí una proveedora activa",
                      message:
                        "La titular de la recepción no está verificada. Seleccioná una proveedora activa antes de continuar.",
                    });
                    return;
                  }
                  const photoProblem = photoFileError(intakePhotos);
                  if (photoProblem) {
                    setIntakePhotoError(photoProblem);
                    return;
                  }
                  setConfirmation({
                    title: "Registrar una prenda",
                    message: `Se registrará una unidad de ${selectedIntakeSupplier?.name ?? "la proveedora seleccionada"}, con tarifa ${tariffLabel}${intakePhotos.length ? ` y ${intakePhotos.length} fotografía(s) opcional(es)` : ""}. El código se asigna al confirmar.`,
                    confirmLabel: "Registrar prenda",
                    onConfirm: () => {
                      cancelConfirmation();
                      itemCreate.mutate({
                        body: intakeBody,
                        photos: [...intakePhotos],
                      });
                    },
                  });
                }}
              >
                <div
                  className="f03-reception-supplier-context"
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      event.target instanceof HTMLInputElement &&
                      event.target.id === "supplier-intake-search"
                    )
                      event.preventDefault();
                  }}
                >
                  <SupplierLookup
                    id="supplier-intake-search"
                    label="Proveedora de la recepción"
                    required
                    clearable
                    showSelectionSummary={false}
                    placeholder="Buscar proveedora activa"
                    query={intakeSupplierSearch}
                    selectedSupplier={selectedIntakeSupplier ?? null}
                    data={
                      supplierChoicesQuery.data
                        ? {
                            ...supplierChoicesQuery.data,
                            data: supplierChoicesQuery.data.data.filter(
                              (supplier) => !supplier.archivedAt,
                            ),
                          }
                        : undefined
                    }
                    isLoading={supplierChoicesQuery.isFetching}
                    isError={supplierChoicesQuery.isError}
                    errorMessage={supplierChoicesQuery.error?.message}
                    disabled={
                      intakeCart.length > 0 ||
                      intakeBatchCreate.isPending ||
                      batchOutcomeUncertain ||
                      batchCommittedWithPhotoFailures
                    }
                    getOptionLabel={(supplier) => supplier.name}
                    onQueryChange={(search) => {
                      setIntakeSupplierSearch(search);
                      setIntakeSupplierPage(1);
                      if (supplierId) {
                        setSupplierId("");
                      }
                    }}
                    onSelect={(supplier) => {
                      setSupplierId(supplier?.id ?? "");
                      setIntakeSupplierPage(1);
                    }}
                    onPageChange={setIntakeSupplierPage}
                    onRetry={() => void supplierChoicesQuery.refetch()}
                  />
                  {intakeSupplierUnavailable ? (
                    <p className="message message--warning" role="alert">
                      La proveedora seleccionada ya no está activa. Elegí otra
                      antes de registrar prendas.
                    </p>
                  ) : null}
                  {supplierId && intakeSupplierAvailabilityQuery.isFetching ? (
                    <p className="form-field__hint" role="status">
                      Verificando que la proveedora siga activa…
                    </p>
                  ) : null}
                  {supplierId && intakeSupplierAvailabilityQuery.isError ? (
                    <div className="message message--error" role="alert">
                      <p>
                        No pudimos verificar la proveedora. Reintentá antes de
                        registrar prendas.
                      </p>
                      <button
                        className="button button--quiet button--small"
                        type="button"
                        onClick={() =>
                          void intakeSupplierAvailabilityQuery.refetch()
                        }
                      >
                        Reintentar verificación
                      </button>
                    </div>
                  ) : null}
                </div>
                <fieldset
                  className="f03-intake-fieldset"
                  disabled={
                    batchOutcomeUncertain || batchCommittedWithPhotoFailures
                  }
                >
                  <legend className="f03-intake-fieldset__legend">
                    <AdministrativeIconView name="workflow" />
                    <span>Clasificación</span>
                  </legend>
                  <label className="form-field">
                    <span>Categoría *</span>
                    <FilterDropdown required
                      value={intakeCategoryId}
                      disabled={
                        categoriesQuery.isPending ||
                        !activeIntakeCategories?.length
                      }
                      onChange={(event) => {
                        setCategoryId(event.currentTarget.value);
                        setSubcategoryId(undefined);
                      }}
                    >
                      <option value="">
                        {categoriesQuery.isPending
                          ? "Cargando categorías…"
                          : activeIntakeCategories?.length
                            ? "Elegí una categoría"
                            : "No hay categorías activas"}
                      </option>
                      {categoriesQuery.data
                        ?.filter((item) => item.isActive)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                    </FilterDropdown>
                  </label>
                  <label className="form-field">
                    <span>Subcategoría *</span>
                    <FilterDropdown required
                      value={intakeSubcategoryId}
                      onChange={(event) =>
                        setSubcategoryId(event.currentTarget.value)
                      }
                      disabled={!intakeCategoryId}
                    >
                      <option value="">
                        {!intakeCategoryId
                          ? "Elegí una categoría"
                          : activeIntakeSubcategories?.length
                            ? "Elegí una subcategoría"
                            : "No hay subcategorías activas"}
                      </option>
                      {activeIntakeSubcategories?.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </FilterDropdown>
                  </label>
                  <label className="form-field">
                    <span>Segmento *</span>
                    <FilterDropdown required
                      value={intakeSegmentId}
                      onChange={(event) =>
                        setSegmentId(event.currentTarget.value)
                      }
                      disabled={
                        segmentsQuery.isPending || !activeIntakeSegments?.length
                      }
                    >
                      <option value="">
                        {activeIntakeSegments?.length
                          ? "Elegí un segmento"
                          : "No hay segmentos activos"}
                      </option>
                      {activeIntakeSegments?.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </FilterDropdown>
                  </label>
                  <h3 className="f03-intake-fieldset__group">
                    <AdministrativeIconView name="inventory" />
                    <span>Datos de la prenda</span>
                  </h3>
                  <FormField
                    id="item-product-name"
                    label="Nombre (opcional)"
                    maxLength={160}
                    value={productName}
                    onClear={() => setProductName("")}
                    onChange={(event) =>
                      setProductName(event.currentTarget.value)
                    }
                  />
                  <label className="form-field" htmlFor="item-tariff">
                    <span>Etiqueta tarifaria *</span>
                    <FilterDropdown
                      id="item-tariff"
                      required
                      value={tariffLabel}
                      disabled={
                        tariffsQuery.isPending || !tariffsQuery.data?.length
                      }
                      onChange={(event) =>
                        setTariffLabel(event.currentTarget.value)
                      }
                    >
                      <option value="">
                        {tariffsQuery.isPending
                          ? "Cargando tarifas…"
                          : "Elegir tarifa existente"}
                      </option>
                      {tariffsQuery.data?.map((tariff) => (
                        <option key={tariff.label} value={tariff.label}>
                          {tariff.label} · {money(tariff.priceCents)}
                        </option>
                      ))}
                    </FilterDropdown>
                    {tariffsQuery.isError ? (
                      <p className="form-field__error" role="alert">
                        {tariffsQuery.error.message}
                      </p>
                    ) : null}
                    {tariffsQuery.data?.length === 0 ? (
                      <p className="form-field__hint">
                        No hay tarifas. Una persona con permiso de lista de
                        precios debe crear una antes de recibir.
                      </p>
                    ) : null}
                  </label>
                  <FormField
                    id="item-received"
                    label="Fecha de ingreso (opcional)"
                    type="date"
                    value={
                      receivedOn ?? businessDateQuery.data?.businessDate ?? ""
                    }
                    onChange={(event) =>
                      setReceivedOn(event.currentTarget.value)
                    }
                    {...(businessDateQuery.isError
                      ? {
                          hint: "No se pudo consultar la fecha predeterminada. El servidor la determinará al guardar.",
                        }
                      : {})}
                  />
                  <InventoryAttributes
                    id="item"
                    useFilterDropdown
                    color={color}
                    size={size}
                    classification={intakeClassification}
                    onColor={setColor}
                    onSize={setSize}
                  />
                  <FormField
                    id="item-brand"
                    label="Marca (opcional)"
                    maxLength={120}
                    value={brand}
                    onClear={() => setBrand("")}
                    onChange={(event) => setBrand(event.currentTarget.value)}
                  />
                  <IntakePhotoPicker
                    files={intakePhotos}
                    error={intakePhotoError}
                    disabled={
                      itemCreate.isPending ||
                      intakeBatchCreate.isPending ||
                      batchOutcomeUncertain ||
                      batchCommittedWithPhotoFailures
                    }
                    onAdd={(files) => {
                      const next = [...intakePhotos, ...files];
                      const problem = photoFileError(next);
                      setIntakePhotoError(problem);
                      if (!problem) setIntakePhotos(next);
                    }}
                    onRemove={(index) => {
                      setIntakePhotos((files) =>
                        files.filter((_, i) => i !== index),
                      );
                      setIntakePhotoError(null);
                    }}
                  />
                  {intakeCart.length > 0 ? (
                    <p
                      className="message f03-intake-block-message"
                      role="status"
                    >
                      Confirmá la precarga o vaciala antes de registrar prendas
                      individuales.
                    </p>
                  ) : null}
                  <div className="f03-actions f03-intake-actions">
                    <button
                      className="button"
                      type="submit"
                      disabled={
                        itemCreate.isPending ||
                        intakeCart.length > 0 ||
                        !intakeSupplierIsAvailable ||
                        !intakeClassificationComplete ||
                        !intakeTariffValid ||
                        !intakeSizeValid ||
                        supplierChoicesQuery.isError ||
                        intakeSupplierAvailabilityQuery.isError ||
                        tariffsQuery.isError
                      }
                    >
                      {itemCreate.isPending
                        ? "Registrando…"
                        : "Registrar prenda"}
                    </button>
                    <button
                      className="button button--quiet"
                      type="button"
                      disabled={
                        intakeBatchCreate.isPending ||
                        !intakeSupplierIsAvailable ||
                        !intakeClassificationComplete ||
                        !intakeTariffValid ||
                        !intakeSizeValid
                      }
                      onClick={addIntakeDraftToCart}
                    >
                      Agregar a precarga
                    </button>
                  </div>
                </fieldset>
              </form>
              {photoRecovery ? (
                <div className="message message--warning" role="status">
                  <p>
                    {itemLabel(
                      photoRecovery.item.code,
                      photoRecovery.item.productName,
                    )}{" "}
                    ya está registrada. Podés reintentar o consultar sus{" "}
                    {photoRecovery.files.length} foto(s).
                  </p>
                  <button
                    className="button button--quiet button--small"
                    type="button"
                    disabled={retryingReceiptPhotos}
                    onClick={async () => {
                      setRetryingReceiptPhotos(true);
                      try {
                        const outcome = await attachReceiptPhotos(
                          photoRecovery.item.id,
                          photoRecovery.files,
                          session.csrfToken,
                        );
                        if (outcome.failedFiles.length) {
                          notify({
                            kind: "warning",
                            title: "Todavía faltan fotos",
                            message:
                              outcome.message ??
                              "Reintentá más tarde o cargalas desde Inventario.",
                            persistent: true,
                            dedupeKey: `receipt-photo-retry:${photoRecovery.item.id}`,
                          });
                        } else {
                          setPhotoRecovery(null);
                          notify({
                            kind: "success",
                            title: "Fotos almacenadas",
                            message: `Las fotografías de ${itemLabel(photoRecovery.item.code, photoRecovery.item.productName)} quedaron asociadas.`,
                          });
                        }
                        await refresh();
                      } catch (error) {
                        notify({
                          kind: "error",
                          title: "No se pudo consultar la prenda",
                          message:
                            error instanceof Error
                              ? error.message
                              : "Revisá la conexión e intentá nuevamente.",
                          persistent: true,
                        });
                      } finally {
                        setRetryingReceiptPhotos(false);
                      }
                    }}
                  >
                    Reintentar fotos
                  </button>
                </div>
              ) : null}
            </article>
            <article className="f03-reception-card f03-reception-card--staging">
              <section
                className="f03-reception-staging"
                aria-labelledby="intake-cart-title"
              >
                <div className="f03-detail__heading">
                  <div>
                    <h3
                      id="intake-cart-title"
                      className="f03-reception-staging__title"
                    >
                      <AdministrativeIconView name="clock" />
                      <span>Prendas precargadas</span>
                    </h3>
                  </div>
                </div>
                {intakeCart.length ? (
                  <div className="f03-batch-supplier" role="status">
                    <div className="f03-batch-supplier__identity">
                      <span>Proveedora de la recepción</span>
                      <strong>
                        {selectedIntakeSupplier?.name ??
                          "Proveedora seleccionada"}
                      </strong>
                    </div>
                    <strong className="f03-batch-supplier__count">
                      {intakeCart.length}{" "}
                      {intakeCart.length === 1
                        ? "prenda preparada"
                        : "prendas preparadas"}
                    </strong>
                  </div>
                ) : null}
                {intakeCart.length ? (
                  <div className="f03-list">
                    {intakeCart.map((entry, index) => (
                      <article
                        className="f03-card f03-intake-cart-item"
                        key={entry.id}
                      >
                        <div className="f03-intake-cart-item__summary">
                          <strong>
                            {index + 1}. Prenda pendiente
                            {entry.body.productName
                              ? ` — ${entry.body.productName}`
                              : ""}
                            {entry.body.categoryId
                              ? ` · ${categoriesQuery.data?.find((item) => item.id === entry.body.categoryId)?.name ?? "Categoría"}`
                              : " · Sin categoría"}
                          </strong>
                          <span>
                            Tarifa {entry.body.tariffLabel} ·{" "}
                            {entry.photos.length} foto(s)
                            {entry.body.color ? ` · ${entry.body.color}` : ""}
                            {entry.body.size
                              ? ` · talle ${entry.body.size}`
                              : ""}
                            {entry.body.brand ? ` · ${entry.body.brand}` : ""}
                          </span>
                        </div>
                        <IconActionButton
                          icon="close"
                          danger
                          label={`Quitar prenda precargada ${index + 1}`}
                          hideTooltipAfterClick="until-next-hover"
                          disabled={
                            batchOutcomeUncertain ||
                            batchCommittedWithPhotoFailures ||
                            intakeBatchCreate.isPending
                          }
                          onClick={() =>
                            setIntakeCart((current) =>
                              current.filter((item) => item.id !== entry.id),
                            )
                          }
                        />
                      </article>
                    ))}
                  </div>
                ) : (
                  <p>Todavía no hay prendas en la precarga.</p>
                )}
                {batchOutcomeUncertain ? (
                  <p className="message message--warning" role="alert">
                    La respuesta del servidor quedó sin confirmar. Conservamos
                    el lote y su clave para consultar o reintentar la misma
                    operación sin duplicar prendas.
                  </p>
                ) : null}
                {batchCommittedWithPhotoFailures ? (
                  <p className="message message--warning" role="alert">
                    El lote ya se guardó. Conservamos las fotos para reintentar
                    su asociación; no edites ni quites unidades hasta terminar
                    ese reintento.
                  </p>
                ) : null}
                {intakeCart.length ? (
                  <button
                    className="button"
                    type="button"
                    disabled={
                      intakeBatchCreate.isPending ||
                      (!intakeSupplierIsAvailable &&
                        !batchOutcomeUncertain &&
                        !batchCommittedWithPhotoFailures)
                    }
                    onClick={requestBatchIntake}
                  >
                    {batchCommittedWithPhotoFailures
                      ? "Reintentar fotos del lote"
                      : batchOutcomeUncertain
                        ? "Reintentar el mismo registro"
                        : `Registrar recepción (${intakeCart.length})`}
                  </button>
                ) : null}
              </section>
            </article>
          </div>
          <section
            id="recent-intake-panel"
            className="f03-section f03-reception-recent"
            aria-labelledby="recent-intake-tab"
            hidden={receptionView !== "recent"}
          >
            {recentItemsQuery.isPending ? (
              <p role="status">Consultando altas recientes…</p>
            ) : null}
            {recentItemsQuery.isError ? (
              <div className="message message--error" role="alert">
                <p>{recentItemsQuery.error.message}</p>
                <button
                  className="button button--quiet button--small"
                  type="button"
                  onClick={() => void recentItemsQuery.refetch()}
                >
                  Reintentar
                </button>
              </div>
            ) : null}
            {recentItemsQuery.data?.length ? (
              <table
                className="f03-intake-recent-table"
                aria-label="Últimos ingresos"
              >
                <thead>
                  <tr>
                    <th scope="col">Prenda</th>
                    <th scope="col">Proveedora</th>
                    <th scope="col">Categoría</th>
                    <th scope="col">Subcategoría</th>
                    <th scope="col">Segmento</th>
                    <th scope="col">Tarifa</th>
                    <th scope="col">Precio</th>
                    <th scope="col">Fecha de ingreso</th>
                    <th scope="col">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {recentItemsQuery.data.map((item) => {
                    const tariff = tariffsQuery.data?.find(
                      (candidate) => candidate.label === item.tariffLabel,
                    );
                    return (
                      <tr key={item.id}>
                        <td data-label="Prenda">
                          <span className="f03-intake-recent__item">
                            <RecentIntakeThumbnail url={item.thumbnailUrl} />
                            <strong>
                              {itemLabel(item.code, item.productName)}
                            </strong>
                          </span>
                        </td>
                        <td data-label="Proveedora">{item.supplierName}</td>
                        <td data-label="Categoría">
                          {item.categoryName ?? "Sin categoría"}
                        </td>
                        <td data-label="Subcategoría">
                          {item.subcategoryName ?? "—"}
                        </td>
                        <td data-label="Segmento">{item.segmentName ?? "—"}</td>
                        <td data-label="Tarifa">{item.tariffLabel}</td>
                        <td data-label="Precio">
                          {tariff ? money(tariff.priceCents) : "—"}
                        </td>
                        <td data-label="Fecha de ingreso">
                          {item.receivedOn ?? "Desconocida"}
                        </td>
                        <td data-label="Acción">
                          <Link
                            className="button button--quiet button--small"
                            to={`/gestion/inventario?prenda=${item.id}`}
                          >
                            Abrir en inventario
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : recentItemsQuery.data ? (
              <p>Aún no se registraron prendas.</p>
            ) : null}
          </section>
          <div
            className="f03-reception-classifications"
            hidden={receptionView !== "classifications"}
          >
            <ClassificationEditor
              categories={categoriesQuery.data ?? []}
              subcategories={subcategoriesQuery.data ?? []}
              segments={segmentsQuery.data ?? []}
              categoryName={newCategory}
              segmentName={newSegment}
              subcategoryName={newSubcategory}
              createPending={classificationCreate.isPending}
              updatePending={
                classificationUpdate.isPending || classificationDelete.isPending
              }
              onDelete={(kind, ids) =>
                setConfirmation({
                  title:
                    ids.length === 1
                      ? "Eliminar clasificación"
                      : "Eliminar clasificaciones",
                  message: `Se eliminarán las clasificaciones seleccionadas (${ids.length}) si la selección completa está libre de vínculos.`,
                  confirmLabel: "Eliminar",
                  risk: "destructive",
                  actionsLayout: "columns-mobile",
                  onConfirm: () => {
                    cancelConfirmation();
                    classificationDelete.mutate({ kind, ids });
                  },
                })
              }
              onCategoryName={setNewCategory}
              onSegmentName={setNewSegment}
              onSubcategoryName={setNewSubcategory}
              onCreateCategory={() =>
                setConfirmation({
                  title: "Crear categoría",
                  message: `Se agregará la categoría ${newCategory.trim()} para futuras prendas.`,
                  confirmLabel: "Crear categoría",
                  onConfirm: () => {
                    cancelConfirmation();
                    classificationCreate.mutate({
                      kind: "category",
                      name: newCategory.trim(),
                    });
                  },
                })
              }
              onCreateSegment={() =>
                setConfirmation({
                  title: "Crear segmento",
                  message: `Se agregará el segmento ${newSegment.trim()} para futuras prendas.`,
                  confirmLabel: "Crear segmento",
                  onConfirm: () => {
                    cancelConfirmation();
                    classificationCreate.mutate({
                      kind: "segment",
                      name: newSegment.trim(),
                    });
                  },
                })
              }
              onCreateSubcategory={(parentId) =>
                setConfirmation({
                  title: "Crear subcategoría",
                  message: `Se agregará la subcategoría ${newSubcategory.trim()} bajo la categoría seleccionada.`,
                  confirmLabel: "Crear subcategoría",
                  onConfirm: () => {
                    cancelConfirmation();
                    classificationCreate.mutate({
                      kind: "subcategory",
                      name: newSubcategory.trim(),
                      parentId,
                    });
                  },
                })
              }
              onRename={async (kind, id, name, expectedName) => {
                await classificationUpdate.mutateAsync({
                  kind,
                  id,
                  name,
                  expectedName,
                });
                return true;
              }}
            />
          </div>
        </section>
      ) : null}

      {canInventory && selectedArea === "inventario" ? (
        <section
          className="f03-section list-workspace"
          aria-labelledby="inventory-title"
        >
          <h1 id="inventory-title" className="visually-hidden">
            Inventario
          </h1>
          <InventorySummary />
          <div className="list-workspace__grid">
            <div className="list-workspace__toolbar f03-inventory-actions">
              <SelectionActionBar
                selectedCount={checkedInventory.length}
                noun="prenda"
                pluralNoun="prendas"
                compactCount
                hideEmptyCount
                onClear={() => {
                  setCheckedInventoryIds([]);
                }}
                search={
                  <CatalogSearch
                    {...inventorySearchField}
                    label="Buscar por código o atributos"
                    placeholder="Código, nombre o atributos"
                    maxLength={160}
                  />
                }
                actions={[
                  <IconActionButton
                    key="edit"
                    tone="edit"
                    icon="edit"
                    label="Editar prenda"
                    hideTooltipAfterClick="until-next-hover"
                    disabled={
                      checkedItem?.status !== "available" || inventoryEditOpen
                    }
                    disabledReason="Seleccioná una prenda disponible."
                    onClick={openSelectedInventoryEdit}
                  />,
                  <IconActionButton
                    key="donate"
                    tone="donate"
                    icon="archive"
                    label="Donar"
                    hideTooltipAfterClick="until-next-hover"
                    disabled={
                      checkedItem?.status !== "available" ||
                      checkedItem?.donationConsent !== "yes"
                    }
                    disabledReason="La prenda debe estar disponible y contar con consentimiento vigente «sí»."
                    onClick={() => openInventoryAction("donate")}
                  />,
                  <IconActionButton
                    key="return"
                    tone="return"
                    icon="restore"
                    label="Devolver a proveedora"
                    hideTooltipAfterClick="until-next-hover"
                    disabled={checkedItem?.status !== "available"}
                    disabledReason="Elegí una prenda disponible."
                    onClick={() => openInventoryAction("return")}
                  />,
                  ...(canPreloadSale
                    ? [
                        <IconActionButton
                          key="sale"
                          tone="sale"
                          icon="cart"
                          label="Añadir a una venta"
                          hideTooltipAfterClick="until-next-hover"
                          disabled={
                            !checkedInventory.length ||
                            checkedInventory.some(
                              ({ status }) => status !== "available",
                            )
                          }
                          disabledReason="Seleccioná una o más prendas disponibles."
                          onClick={addInventoryToSale}
                        />,
                      ]
                    : []),
                  <ListPanelButton
                    key="panel-filters"
                    id="inventory-filters"
                    open={inventoryPanel === "filters"}
                    onToggle={() =>
                      setInventoryPanel(
                        inventoryPanel === "filters" ? null : "filters",
                      )
                    }
                  >
                    Filtro de detalle
                  </ListPanelButton>,
                ]}
              />
            </div>
            <ListPanel
              id="inventory-filters"
              open={inventoryPanel === "filters"}
              onClose={() => setInventoryPanel(null)}
            >
              <div className="f03-inventory-filter-panel__content">
                {" "}
                <label className="f03-donation-toggle">
                  <span>Aptas para donación</span>
                  <input
                    type="checkbox"
                    checked={showDonationEligible}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setInventoryAvailabilityFilters(checked, showWithoutTariff);
                      if (checked) setItemStatus("available");
                      resetInventoryList();
                    }}
                  />
                </label>
                <label className="f03-donation-toggle">
                  <span>Sin tarifa</span>
                  <input
                    type="checkbox"
                    checked={showWithoutTariff}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setInventoryAvailabilityFilters(showDonationEligible, checked);
                      if (checked) setItemStatus("available");
                      resetInventoryList();
                    }}
                  />
                </label>
                {canSuppliers ? (
                  <SupplierLookup
                    id="inventory-supplier-search"
                    label="Proveedora"
                    placeholder="Buscá una proveedora"
                    query={inventorySupplierSearch}
                    selectedSupplier={inventorySupplierChoice}
                    data={supplierChoicesQuery.data}
                    isLoading={supplierChoicesQuery.isFetching}
                    isError={supplierChoicesQuery.isError}
                    errorMessage={supplierChoicesQuery.error?.message}
                    allowAll
                    clearable
                    showSelectionSummary={false}
                    getOptionLabel={(supplier) => supplier.name}
                    onQueryChange={(search) => {
                      setInventorySupplierSearch(search);
                      setInventorySupplierPage(1);
                      setInventorySupplierId("");
                      setInventorySupplierChoice(null);
                      resetInventoryList();
                    }}
                    onSelect={(supplier) => {
                      setInventorySupplierId(supplier?.id ?? "");
                      setInventorySupplierChoice(supplier);
                      setInventorySupplierPage(1);
                      resetInventoryList();
                    }}
                    onPageChange={setInventorySupplierPage}
                    onRetry={() => void supplierChoicesQuery.refetch()}
                  />
                ) : null}
                <label className="form-field">
                  <span>Estado</span>
                  <FilterDropdown
                    value={effectiveItemStatus}
                    onChange={(event) => {
                      setItemStatus(event.currentTarget.value);
                      if (event.currentTarget.value !== "available")
                        setInventoryAvailabilityFilters(false, false);
                      resetInventoryList();
                    }}
                  >
                    <option value="available">Disponible</option>
                    <option value="returned">Devuelta</option>
                    <option value="donated">Donada</option>
                    <option value="sold">Vendida</option>
                    <option value="all">Todos</option>
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Categoría</span>
                  <FilterDropdown
                    value={inventoryCategoryId}
                    onChange={(event) => {
                      setInventoryCategoryId(event.currentTarget.value);
                      setInventorySubcategoryId("");
                      resetInventoryList();
                    }}
                  >
                    <option value="">Todas</option>
                    {categoriesQuery.data
                      ?.filter((item) => item.isActive)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Subcategoría</span>
                  <FilterDropdown
                    value={inventorySubcategoryId}
                    disabled={!inventoryCategoryId}
                    onChange={(event) => {
                      setInventorySubcategoryId(event.currentTarget.value);
                      resetInventoryList();
                    }}
                  >
                    <option value="">Todas</option>
                    {subcategoriesQuery.data
                      ?.filter(
                        (item) =>
                          item.isActive &&
                          item.parentId === inventoryCategoryId,
                      )
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Segmento</span>
                  <FilterDropdown
                    value={inventorySegmentId}
                    onChange={(event) => {
                      setInventorySegmentId(event.currentTarget.value);
                      resetInventoryList();
                    }}
                  >
                    <option value="">Todos</option>
                    {segmentsQuery.data
                      ?.filter((item) => item.isActive)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Publicación en la tienda</span>
                  <FilterDropdown
                    value={inventoryPublication}
                    onChange={(event) => {
                      setInventoryPublication(event.currentTarget.value);
                      resetInventoryList();
                    }}
                  >
                    <option value="">Todas</option>
                    <option value="published">Publicadas</option>
                    <option value="unpublished">Sin publicar</option>
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Fotografías de inventario</span>
                  <FilterDropdown
                    value={inventoryPhotos}
                    onChange={(event) => {
                      setInventoryPhotos(event.currentTarget.value);
                      resetInventoryList();
                    }}
                  >
                    <option value="">Todas</option>
                    <option value="with">Con fotografías</option>
                    <option value="without">Sin fotografías</option>
                  </FilterDropdown>
                </label>
                <button
                  type="button"
                  className="button button--quiet list-filter-clear"
                  onClick={() => {
                    setInventoryAvailabilityFilters(false, false);
                    setItemStatus("available");
                    setInventorySupplierId("");
                    setInventorySupplierChoice(null);
                    setInventorySupplierSearch("");
                    setInventorySupplierPage(1);
                    setInventoryCategoryId("");
                    setInventorySubcategoryId("");
                    setInventorySegmentId("");
                    setInventoryPublication("");
                    setInventoryPhotos("");
                    resetInventoryList();
                  }}
                >
                  Limpiar filtros
                </button>
              </div>
            </ListPanel>
            <div className="f03-inventory-results list-workspace__results">
              {inventoryQuery.isPending ? (
                <p role="status">Cargando prendas…</p>
              ) : null}
              {inventoryQuery.isError ? (
                <p className="message message--error" role="alert">
                  {inventoryQuery.error.message}
                </p>
              ) : null}
              {linkedInventoryItem && !linkedItem
                ? renderSelectedItemDetails()
                : null}
              <div className="f03-list f03-inventory-list">
                {visibleInventoryItems.map((item) => {
                  const expanded = selectedItemId === item.id;
                  const checked = checkedInventoryIds.includes(item.id);
                  const selectedPhoto =
                    expanded && itemDetailQuery.data?.item.id === item.id
                      ? itemDetailQuery.data.photos[0]
                      : undefined;
                  return (
                    <div className="f03-inventory-item" key={item.id}>
                      <article
                        className={`f03-item-card${checked || expanded ? " f03-item-card--selected" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Seleccionar ${itemLabel(item.code, item.productName)}`}
                          onChange={() => toggleInventoryCheck(item.id)}
                        />
                        <button
                          className={`f03-item-card__summary${expanded ? " f03-item-card__summary--expanded" : ""}`}
                          type="button"
                          aria-expanded={expanded}
                          aria-controls={
                            expanded ? `inventory-detail-${item.id}` : undefined
                          }
                          onClick={() => {
                            setSelectedItemId(expanded ? null : item.id);
                          }}
                        >
                          {expanded ? (
                            <span className="f03-item-card__thumbnail">
                              {selectedPhoto ? (
                                <img
                                  src={selectedPhoto.url}
                                  alt=""
                                  aria-hidden="true"
                                />
                              ) : (
                                <AdministrativeIconView name="inventory" />
                              )}
                            </span>
                          ) : null}
                          <span className="f03-item-card__main">
                            <strong>
                              {itemLabel(item.code, item.productName)}
                            </strong>
                            {expanded ? (
                              <span className="f03-item-card__context">
                                <span className="f03-item-card__context-row">
                                  <span>
                                    <span className="f03-item-card__field-label">Proveedora:</span>{" "}
                                    {item.supplierName}
                                  </span>
                                  <span>
                                    <span className="f03-item-card__field-label">Ingreso:</span>{" "}
                                    {item.receivedOn ?? "desconocido"}
                                  </span>
                                </span>
                                <span className="f03-item-card__context-row">
                                  <span>
                                    <span className="f03-item-card__field-label">Tarifa:</span>{" "}
                                    {item.tariffLabel}
                                  </span>
                                  <span>
                                    <span className="f03-item-card__field-label">Donación:</span>{" "}
                                    {item.donationConsent === "yes"
                                      ? "Sí"
                                      : item.donationConsent === "no"
                                        ? "No"
                                        : "Desconocido"}
                                  </span>
                                </span>
                              </span>
                            ) : (
                              <span>
                                {item.categoryName ?? "Sin categoría"} ·{" "}
                                {item.color ?? "Color desconocido"} · talle{" "}
                                {item.size ?? "desconocido"}
                              </span>
                            )}
                          </span>
                          <span className="status-label">
                            {item.status === "available"
                              ? "Disponible"
                              : item.status === "returned"
                                ? "Devuelta"
                                : item.status === "donated"
                                  ? "Donada"
                                  : "Vendida"}
                          </span>
                          <span className="f03-item-card__chevron">
                            <AdministrativeIconView name="chevron-right" />
                          </span>
                        </button>
                      </article>
                      <InventoryDisclosure
                        content={expanded ? renderSelectedItemDetails() : null}
                      />
                    </div>
                  );
                })}
                {inventoryQuery.data?.total === 0 && !linkedInventoryItem ? (
                  <p className="notice-card" role="status">
                    No hay prendas que coincidan con estos filtros.
                  </p>
                ) : null}
              </div>
              {inventoryQuery.data && inventoryQuery.data.total > 0 ? (
                <div className="f03-inventory-list-footer">
                  <label className="form-field f03-inventory-page-size">
                    <span>Resultados por página</span>
                    <FilterDropdown
                      value={pageSize}
                      onChange={(event) => {
                        setPageSize(Number(event.currentTarget.value));
                        resetInventoryList();
                      }}
                    >
                      <option value={10}>10 por página</option>
                      <option value={25}>25 por página</option>
                      <option value={50}>50 por página</option>
                    </FilterDropdown>
                  </label>
                  <div className="f03-inventory-paging">
                    <span>
                      {inventoryQuery.data?.total ?? 0}{" "}
                      {(inventoryQuery.data?.total ?? 0) === 1
                        ? "prenda"
                        : "prendas"}
                    </span>
                    <PageNavigation
                      label="Paginación del inventario"
                      page={inventoryQuery.data.page}
                      onPrevious={
                        page > 1
                          ? () => resetInventoryList(page - 1)
                          : undefined
                      }
                      onNext={
                        page * inventoryQuery.data.pageSize <
                        inventoryQuery.data.total
                          ? () => resetInventoryList(page + 1)
                          : undefined
                      }
                    />
                  </div>
                </div>
              ) : null}
              {inventoryActionItem
                ? renderSelectedItemDetails(inventoryActionItem)
                : null}
            </div>
          </div>
        </section>
      ) : null}

      {session && canTariffs && selectedArea === "tarifario" ? (
        <TariffWorkspace
          csrfToken={session.csrfToken}
          isSocia={session.actor.role === "socia"}
        />
      ) : null}

      {canCampaigns && selectedArea === "promociones" ? (
        <section
          className="f03-module-section f03-promotions list-workspace"
          aria-labelledby="campaigns-title"
        >
          <h1 id="campaigns-title" className="f03-promotions__title">
            Promociones
          </h1>

          <CampaignSummary />
          <div className="list-workspace__grid">
            <div className="list-workspace__toolbar f03-campaign-actions">
              <SelectionActionBar
                selectedCount={selectedCampaign ? 1 : 0}
                noun="promoción"
                pluralNoun="promociones"
                compactCount
                hideEmptyCount
                onClear={() => setSelectedCampaignId(null)}
                search={
                  <CatalogSearch
                    text={campaignSearch}
                    label="Buscar por nombre de campaña"
                    placeholder="Buscar por nombre de campaña"
                    onChange={(value) => {
                      setCampaignSearch(value);
                      setSelectedCampaignId(null);
                    }}
                    onClear={() => {
                      setCampaignSearch("");
                      setSelectedCampaignId(null);
                    }}
                  />
                }
                actions={[
                  <CampaignStatusFilter
                    key="status-filter"
                    selected={campaignStatus}
                    calendarAvailable={Boolean(today)}
                    onSelect={(status) => {
                      if (status === campaignStatus) return;
                      setCampaignStatus(status);
                      setSelectedCampaignId(null);
                    }}
                  />,
                  <IconActionButton
                    key="edit"
                    icon="edit"
                    label="Editar promoción"
                    hideTooltipAfterClick="until-next-hover"
                    disabled={!selectedCampaign || campaignUpdate.isPending}
                    disabledReason="Seleccioná una promoción para editarla."
                    onClick={() => setCampaignEditOpen(true)}
                  />,
                  <IconActionButton
                    key="state"
                    icon={selectedCampaign?.isActive ? "close" : "check"}
                    hideTooltipAfterClick="until-next-hover"
                    label={
                      selectedCampaign?.isActive
                        ? "Desactivar promoción"
                        : "Activar promoción"
                    }
                    disabled={!selectedCampaign || campaignUpdate.isPending}
                    disabledReason="Seleccioná una promoción para cambiar su estado."
                    onClick={() => {
                      if (!selectedCampaign) return;
                      const campaign = selectedCampaign;
                      const isActive = !campaign.isActive;
                      setConfirmation({
                        title: isActive
                          ? "Activar promoción"
                          : "Desactivar promoción",
                        message: `${isActive ? "La promoción volverá a aplicarse dentro de su vigencia" : "La promoción dejará de aplicarse a nuevas cotizaciones"}. Las operaciones anteriores conservan sus condiciones registradas.`,
                        confirmLabel: isActive ? "Activar" : "Desactivar",
                        onConfirm: () => {
                          cancelConfirmation();
                          campaignUpdate.mutate({
                            id: campaign.id,
                            name: campaign.name,
                            scope: campaign.scope,
                            categoryId: campaign.categoryId,
                            segmentId: campaign.segmentId,
                            percentBasisPoints: campaign.percentBasisPoints,
                            startsOn: campaign.startsOn,
                            endsOn: campaign.endsOn,
                            isActive,
                            expectedVersion: campaign.version,
                          });
                        },
                      });
                    }}
                  />,
                  <ListPanelButton
                    key="panel-create"
                    id="campaign-create"
                    open={campaignPanel === "create"}
                    onToggle={() =>
                      setCampaignPanel(
                        campaignPanel === "create" ? null : "create",
                      )
                    }
                    primary
                  >
                    Nueva campaña
                  </ListPanelButton>,
                ]}
              />
            </div>
            <ListPanel
              id="campaign-create"
              open={campaignPanel === "create"}
              onClose={() => setCampaignPanel(null)}
            >
              <form
                className="f03-form-grid f03-campaign-form"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  if (
                    !campaignName.trim() ||
                    !campaignTargetValid ||
                    !campaignBps ||
                    !campaignStart ||
                    campaignEnd <= campaignStart
                  )
                    return;
                  const input = {
                    name: campaignName.trim(),
                    scope: campaignScope,
                    categoryId:
                      campaignScope === "category" ? campaignCategoryId : null,
                    segmentId:
                      campaignScope === "segment" ? campaignSegmentId : null,
                    percentBasisPoints: campaignBps,
                    startsOn: campaignStart,
                    endsOn: campaignEnd,
                    isActive: true,
                  };
                  setConfirmation({
                    title: "Crear promoción",
                    message: `Se guardará ${input.name} con un descuento del ${campaignBps / 100}%. Desde ${campaignStart}. Hasta ${campaignEnd}.`,
                    confirmLabel: "Crear promoción",
                    onConfirm: () => {
                      cancelConfirmation();
                      campaignCreate.mutate(input);
                    },
                  });
                }}
              >
                <FormField
                  id="campaign-name"
                  label="Nombre de campaña"
                  required
                  maxLength={120}
                  value={campaignName}
                  onClear={() => setCampaignName("")}
                  onChange={(event) =>
                    setCampaignName(event.currentTarget.value)
                  }
                />
                <label className="form-field">
                  <span>Alcance</span>
                  <FilterDropdown
                    value={campaignScope}
                    onChange={(event) =>
                      setCampaignScope(
                        event.currentTarget.value as typeof campaignScope,
                      )
                    }
                  >
                    <option value="all">Todas las prendas</option>
                    <option value="category">Categoría</option>
                    <option value="segment">Segmento</option>
                  </FilterDropdown>
                </label>
                {campaignScope === "category" ? (
                  <label className="form-field">
                    <span>Categoría</span>
                    <FilterDropdown
                      required
                      value={campaignCategoryId}
                      onChange={(event) =>
                        setCampaignCategoryId(event.currentTarget.value)
                      }
                    >
                      <option value="">Elegir categoría</option>
                      {categoriesQuery.data
                        ?.filter((item) => item.isActive)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                    </FilterDropdown>
                  </label>
                ) : null}
                {campaignScope === "segment" ? (
                  <label className="form-field">
                    <span>Segmento</span>
                    <FilterDropdown
                      required
                      value={campaignSegmentId}
                      onChange={(event) =>
                        setCampaignSegmentId(event.currentTarget.value)
                      }
                    >
                      <option value="">Elegir segmento</option>
                      {segmentsQuery.data
                        ?.filter((item) => item.isActive)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                    </FilterDropdown>
                  </label>
                ) : null}
                <FormField
                  id="campaign-percent"
                  label="Descuento %"
                  inputMode="decimal"
                  required
                  value={campaignPercent}
                  onClear={() => setCampaignPercent("")}
                  hint={
                    campaignBps === 0
                      ? "Para guardar, ingresá al menos 0,01 %."
                      : ""
                  }
                  onChange={(event) =>
                    setCampaignPercent(
                      discountDraft(event.currentTarget.value, campaignPercent),
                    )
                  }
                />
                <CampaignDates
                  id="campaign"
                  startsOn={campaignStart}
                  endsOn={campaignEnd}
                  onStart={setCampaignStart}
                  onEnd={setCampaignEnd}
                />
                <button
                  className="button"
                  disabled={
                    campaignCreate.isPending ||
                    !campaignName.trim() ||
                    !campaignTargetValid ||
                    !campaignBps ||
                    !campaignStart ||
                    campaignEnd <= campaignStart
                  }
                >
                  {campaignCreate.isPending ? "Creando…" : "Crear campaña"}
                </button>
              </form>
            </ListPanel>
            <div className="f03-module-results list-workspace__results">
              {businessDateQuery.isError && !today && (
                <div className="message message--warning" role="status">
                  No se pudo consultar la fecha para filtrar por vigencia.{" "}
                  <button
                    type="button"
                    className="button button--quiet button--small"
                    onClick={() => void businessDateQuery.refetch()}
                  >
                    Reintentar
                  </button>
                </div>
              )}
              {campaignsQuery.isPending ? (
                <p className="state-pill" role="status" aria-busy="true">
                  Cargando promociones…
                </p>
              ) : null}
              {campaignsQuery.isError ? (
                <div
                  className="message message--error f03-query-message"
                  role="alert"
                >
                  <p>{campaignsQuery.error.message}</p>
                  <button
                    className="button button--quiet button--small"
                    type="button"
                    disabled={campaignsQuery.isFetching}
                    onClick={() => void campaignsQuery.refetch()}
                  >
                    {campaignsQuery.isFetching ? "Consultando…" : "Reintentar"}
                  </button>
                </div>
              ) : null}
              {campaignsQuery.isSuccess && visibleCampaigns.length === 0 ? (
                <p className="notice-card" role="status">
                  {campaignStatus === "all" && !campaignTerm
                    ? "Aún no hay promociones."
                    : "No hay promociones para este filtro."}
                </p>
              ) : null}
              {visibleCampaigns.length ? (
                <div
                  className="f03-module-columns f03-module-columns--campaign"
                  aria-hidden="true"
                >
                  <span />
                  <span>Campaña</span>
                  <span>Detalle</span>
                  <span>Estado</span>
                </div>
              ) : null}
              <div className="f03-list">
                {visibleCampaigns.map((campaign) => (
                  <CampaignSelectionCard
                    key={campaign.id}
                    campaign={campaign}
                    today={today}
                    categoryName={
                      categoriesQuery.data?.find(
                        (item) => item.id === campaign.categoryId,
                      )?.name
                    }
                    segmentName={
                      segmentsQuery.data?.find(
                        (item) => item.id === campaign.segmentId,
                      )?.name
                    }
                    selected={selectedCampaignId === campaign.id}
                    onToggle={() =>
                      setSelectedCampaignId((current) =>
                        current === campaign.id ? null : campaign.id,
                      )
                    }
                  />
                ))}
              </div>
              {selectedCampaign ? (
                <CampaignEditDialog
                  key={selectedCampaign.id}
                  campaign={selectedCampaign}
                  open={campaignEditOpen}
                  categories={categoriesQuery.data ?? []}
                  segments={segmentsQuery.data ?? []}
                  pending={campaignUpdate.isPending}
                  onRequestClose={() => setCampaignEditOpen(false)}
                  onSave={(input) => campaignUpdate.mutateAsync(input)}
                />
              ) : null}
            </div>
          </div>
        </section>
      ) : null}
      <ConfirmDialog request={confirmation} onCancel={cancelConfirmation} />
      <EditDialog
        open={Boolean(mailRecipient)}
        centered
        title="Redactar correo"
        onRequestClose={() => setMailRecipient(undefined)}
      >
        {mailRecipient ? (
          <div className="f03-actions f03-compose-mail">
            <a
              className="button button--quiet"
              target="_blank"
              rel="noopener noreferrer"
              href={`https://mail.google.com/mail/?${new URLSearchParams({ view: "cm", fs: "1", to: mailRecipient })}`}
            >
              Abrir Gmail
            </a>
            <a
              className="button button--quiet"
              href={`mailto:${encodeURIComponent(mailRecipient).replace("%40", "@")}`}
            >
              Usar mi aplicación de correo
            </a>
          </div>
        ) : null}
      </EditDialog>
    </section>
  );
}

function RecentIntakeThumbnail({ url }: { readonly url: string | undefined }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  return (
    <span className="f03-intake-recent__thumbnail" aria-hidden="true">
      {url && url !== failedUrl ? (
        <img
          src={url}
          alt=""
          width="48"
          height="48"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <AdministrativeIconView name="inventory" />
      )}
    </span>
  );
}

function SupplierCard({
  supplier,
  pending,
  onToggleSelection,
  selected,
  expanded,
  onToggleDetail,
}: {
  supplier: Supplier;
  pending: boolean;
  onToggleSelection: () => void;
  selected: boolean;
  expanded: boolean;
  onToggleDetail: () => void;
}) {
  return (
    <article
      className={`f03-supplier-card${selected ? " f03-supplier-card--selected" : ""}`}
    >
      <label className="f03-select-row">
        <input
          type="checkbox"
          checked={selected}
          disabled={pending}
          onChange={onToggleSelection}
          aria-label={`Seleccionar ${supplier.name} · ${supplier.email ?? supplier.phone ?? "Sin contacto registrado"}${supplier.email && supplier.phone ? ` · ${supplier.phone}` : ""}`}
        />
        <span className="visually-hidden">Seleccionar ficha</span>
      </label>
      <button
        type="button"
        className="f03-supplier-card__details f03-supplier-card__toggle"
        aria-expanded={expanded}
        aria-controls={expanded ? `supplier-detail-${supplier.id}` : undefined}
        onClick={onToggleDetail}
      >
        <strong>{supplier.name}</strong>
        <span>{supplier.email ?? "Correo no informado"}</span>
      </button>
      <span className="f03-supplier-card__phone">
        {supplier.phone ?? "Sin teléfono"}
      </span>
      <div className="f03-supplier-card__consent">
        <span className="f03-supplier-card__consent-label visually-hidden">
          ¿Dona?:
        </span>
        <span className="f03-supplier-card__consent-value">
          {supplier.donationConsent === "yes"
            ? "Sí"
            : supplier.donationConsent === "no"
              ? "No"
              : "Desconocido"}
        </span>
      </div>
      <span
        className={`status-label${supplier.archivedAt ? " status-label--disabled" : " status-label--active"}`}
      >
        {supplier.archivedAt ? "Archivada" : "Activa"}
      </span>
    </article>
  );
}

const campaignStatuses = {
  all: "Todas",
  active: "Activas",
  inactive: "Inactivas",
  past: "Pasadas",
  future: "Futuras",
} as const;

type CampaignStatus = keyof typeof campaignStatuses;

function CampaignStatusFilter({
  selected,
  calendarAvailable,
  onSelect,
}: {
  readonly selected: CampaignStatus;
  readonly calendarAvailable: boolean;
  readonly onSelect: (status: CampaignStatus) => void;
}) {
  const summary = useRef<HTMLElement>(null);
  return (
    <details
      className="f03-promotion-filter"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.currentTarget.open = false;
        summary.current?.focus();
      }}
    >
      <summary
        ref={summary}
        aria-label={`Mostrar promociones: ${campaignStatuses[selected]}`}
      >
        {campaignStatuses[selected]}
        <AdministrativeIconView name="chevron-right" />
      </summary>
      <div
        className="f03-supplier-lookup__popup"
        role="group"
        aria-label="Estado de las promociones"
      >
        {Object.entries(campaignStatuses).map(([key, label]) => {
          const status = key as CampaignStatus;
          return (
            <button
              key={status}
              type="button"
              className="f03-supplier-lookup__option"
              aria-pressed={status === selected}
              disabled={
                !calendarAvailable && status !== "all" && status !== "inactive"
              }
              onClick={() => {
                const trigger = summary.current;
                if (trigger?.parentElement instanceof HTMLDetailsElement) {
                  trigger.parentElement.open = false;
                  trigger.focus();
                }
                onSelect(status);
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
    </details>
  );
}

function CampaignSelectionCard({
  campaign,
  today,
  categoryName,
  segmentName,
  selected,
  onToggle,
}: {
  readonly campaign: Campaign;
  readonly today: string | undefined;
  readonly categoryName?: string | undefined;
  readonly segmentName?: string | undefined;
  readonly selected: boolean;
  readonly onToggle: () => void;
}) {
  const status = !campaign.isActive
    ? "Inactiva"
    : today && campaign.endsOn <= today
      ? "Pasada"
      : today && campaign.startsOn > today
        ? "Futura"
        : "Activa";
  return (
    <article
      className={`f03-card f03-campaign-card${selected ? " f03-card--selected" : ""}`}
    >
      <label className="f03-select-row">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          aria-label={`Seleccionar promoción ${campaign.name}`}
        />
        <span className="visually-hidden">Seleccionar promoción</span>
      </label>
      <div className="f03-campaign-card__name">
        <span className="f03-campaign-card__cell-label">Campaña</span>
        <strong>{campaign.name}</strong>
      </div>
      <div className="f03-campaign-card__details">
        <span className="f03-campaign-card__cell-label">Detalle</span>
        <p className="f03-campaign-card__discount">
          <AdministrativeIconView name="tag" />
          <strong>
            {(campaign.percentBasisPoints / 100).toLocaleString("es-AR")} % de
            descuento
          </strong>
        </p>
        <p>
          <span className="f03-campaign-card__detail-label">
            Prendas abarcadas
          </span>
          {campaign.scope === "all"
            ? "Todas las prendas"
            : campaign.scope === "category"
              ? `Categoría: ${categoryName ?? "No disponible"}`
              : `Segmento: ${segmentName ?? "No disponible"}`}
        </p>
        <p>
          <span className="f03-campaign-card__detail-label">Fechas</span>
          {campaign.startsOn} a {campaign.endsOn}
        </p>
      </div>
      <div className="f03-campaign-card__status">
        <span className="f03-campaign-card__cell-label">Estado</span>
        <span
          className={`status-label${status === "Activa" ? "" : " status-label--disabled"}`}
        >
          {status}
        </span>
      </div>
    </article>
  );
}

function CampaignDates({
  id,
  startsOn,
  endsOn,
  onStart,
  onEnd,
  disabled = false,
}: {
  readonly id: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly onStart: (value: string) => void;
  readonly onEnd: (value: string) => void;
  readonly disabled?: boolean;
}) {
  const invalid = Boolean(startsOn && endsOn && endsOn <= startsOn);
  return (
    <div className="f03-campaign-dates">
      <FormField
        id={`${id}-start`}
        label="Desde"
        type="date"
        required
        disabled={disabled}
        value={startsOn}
        onChange={(event) => onStart(event.currentTarget.value)}
      />
      <FormField
        id={`${id}-end`}
        label="Hasta"
        type="date"
        required
        disabled={disabled}
        value={endsOn}
        onChange={(event) => onEnd(event.currentTarget.value)}
        {...(invalid ? { errorMessage: "Debe ser posterior a Desde." } : {})}
      />
    </div>
  );
}

function CampaignEditDialog({
  campaign,
  open,
  categories,
  segments,
  pending,
  onRequestClose,
  onSave,
}: {
  readonly campaign: Campaign;
  readonly open: boolean;
  readonly categories: readonly Classification[];
  readonly segments: readonly Classification[];
  readonly pending: boolean;
  readonly onRequestClose: () => void;
  readonly onSave: (input: {
    id: string;
    name: string;
    scope: Campaign["scope"];
    categoryId: string | null;
    segmentId: string | null;
    percentBasisPoints: number;
    startsOn: string;
    endsOn: string;
    isActive: boolean;
    expectedVersion: number;
  }) => Promise<unknown>;
}) {
  const [name, setName] = useState(campaign.name);
  const [scope, setScope] = useState<Campaign["scope"]>(campaign.scope);
  const [categoryId, setCategoryId] = useState(campaign.categoryId ?? "");
  const [segmentId, setSegmentId] = useState(campaign.segmentId ?? "");
  const [percent, setPercent] = useState(
    String(campaign.percentBasisPoints / 100).replace(".", ","),
  );
  const [startsOn, setStartsOn] = useState(campaign.startsOn);
  const [endsOn, setEndsOn] = useState(campaign.endsOn);
  const openVersion = open ? campaign.version : null;
  const [draftVersion, setDraftVersion] = useState(openVersion);
  if (openVersion !== draftVersion) {
    setDraftVersion(openVersion);
    if (openVersion !== null) {
      setName(campaign.name);
      setScope(campaign.scope);
      setCategoryId(campaign.categoryId ?? "");
      setSegmentId(campaign.segmentId ?? "");
      setPercent(String(campaign.percentBasisPoints / 100).replace(".", ","));
      setStartsOn(campaign.startsOn);
      setEndsOn(campaign.endsOn);
    }
  }
  const percentBasisPoints = centsFromInput(percent.replace(/[.,]$/, "")) ?? 0;
  const dirty = Boolean(
    name.trim() !== campaign.name ||
    scope !== campaign.scope ||
    (scope === "category" ? categoryId || null : null) !==
      campaign.categoryId ||
    (scope === "segment" ? segmentId || null : null) !== campaign.segmentId ||
    percentBasisPoints !== campaign.percentBasisPoints ||
    startsOn !== campaign.startsOn ||
    endsOn !== campaign.endsOn,
  );
  const datesValid = Boolean(startsOn && endsOn && endsOn > startsOn);
  const percentValid = percentBasisPoints > 0;
  return (
    <EditDialog
      open={open}
      title="Editar promoción"
      description="Las ventas anteriores conservan las condiciones registradas."
      centered
      suspended={pending}
      dirty={dirty}
      onRequestClose={onRequestClose}
    >
      {(requestClose) => (
        <form
          className="f03-form-grid f03-campaign-form f03-dialog-form f03-dialog-form--paired-actions"
          onSubmit={async (event: FormEvent) => {
            event.preventDefault();
            if (!name.trim() || !datesValid || !percentValid) return;
            try {
              await onSave({
                id: campaign.id,
                name: name.trim(),
                scope,
                categoryId: scope === "category" ? categoryId || null : null,
                segmentId: scope === "segment" ? segmentId || null : null,
                percentBasisPoints,
                startsOn,
                endsOn,
                isActive: campaign.isActive,
                expectedVersion: campaign.version,
              });
            } catch {
              /* La mutación informa el error y conserva el borrador. */
            }
          }}
        >
          <FormField
            id={`campaign-edit-name-${campaign.id}`}
            label="Nombre de campaña"
            required
            data-dialog-initial-focus=""
            maxLength={120}
            disabled={pending}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          >
            {name && !pending && (
              <ClearFieldButton
                controlId={`campaign-edit-name-${campaign.id}`}
                label="Limpiar nombre de campaña"
                onClear={() => setName("")}
              />
            )}
          </FormField>
          <label className="form-field">
            <span>Alcance</span>
            <FilterDropdown
              value={scope}
              disabled={pending}
              onChange={(event) =>
                setScope(event.currentTarget.value as Campaign["scope"])
              }
            >
              <option value="all">Todas las prendas</option>
              <option value="category">Categoría</option>
              <option value="segment">Segmento</option>
            </FilterDropdown>
          </label>
          {scope === "category" ? (
            <label className="form-field">
              <span>Categoría</span>
              <FilterDropdown
                required
                value={categoryId}
                disabled={pending}
                onChange={(event) => setCategoryId(event.currentTarget.value)}
              >
                <option value="">Elegir categoría</option>
                {categories
                  .filter((item) => item.isActive)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </FilterDropdown>
            </label>
          ) : null}
          {scope === "segment" ? (
            <label className="form-field">
              <span>Segmento</span>
              <FilterDropdown
                required
                value={segmentId}
                disabled={pending}
                onChange={(event) => setSegmentId(event.currentTarget.value)}
              >
                <option value="">Elegir segmento</option>
                {segments
                  .filter((item) => item.isActive)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </FilterDropdown>
            </label>
          ) : null}
          <FormField
            id={`campaign-edit-percent-${campaign.id}`}
            label="Descuento %"
            inputMode="decimal"
            required
            disabled={pending}
            value={percent}
            onChange={(event) =>
              setPercent(discountDraft(event.currentTarget.value, percent))
            }
            hint={!percentValid ? "Para guardar, ingresá al menos 0,01 %." : ""}
          >
            {percent && !pending && (
              <ClearFieldButton
                controlId={`campaign-edit-percent-${campaign.id}`}
                label="Limpiar descuento"
                onClear={() => setPercent("")}
              />
            )}
          </FormField>
          <CampaignDates
            id={`campaign-edit-${campaign.id}`}
            startsOn={startsOn}
            endsOn={endsOn}
            onStart={setStartsOn}
            onEnd={setEndsOn}
            disabled={pending}
          />
          <div className="f03-actions">
            <button
              className="button button--cancel"
              type="button"
              disabled={pending}
              onClick={requestClose}
            >
              Cancelar
            </button>
            <button
              className="button"
              disabled={
                pending ||
                !dirty ||
                !name.trim() ||
                !datesValid ||
                !percentValid ||
                (scope === "category" && !categoryId) ||
                (scope === "segment" && !segmentId)
              }
            >
              {pending ? "Guardando…" : "Guardar cambios"}
            </button>
          </div>
        </form>
      )}
    </EditDialog>
  );
}

function SupplierDetailPanel({
  detail,
  loading,
  onSave,
  pending,
  canManage,
  canReadAccount,
  portalCsrf,
  editOpen,
  onRequestClose,
  onComposeMail,
}: {
  readonly detail: SupplierDetail | undefined;
  readonly loading: boolean;
  readonly onSave: (body: Record<string, unknown>) => void;
  readonly pending: boolean;
  readonly canManage: boolean;
  readonly canReadAccount: boolean;
  readonly portalCsrf?: string | undefined;
  readonly editOpen: boolean;
  readonly onRequestClose: () => void;
  readonly onComposeMail: (email: string) => void;
}) {
  const { notify } = useFeedback();
  const queryClient = useQueryClient();
  const [name, setName] = useState(detail?.supplier.name ?? "");
  const [email, setEmail] = useState(detail?.supplier.email ?? "");
  const [phone, setPhone] = useState(detail?.supplier.phone ?? "");
  const [consent, setConsent] = useState<"yes" | "no" | "unknown">(
    detail?.supplier.donationConsent ?? "unknown",
  );
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const openVersion = editOpen ? (detail?.supplier.version ?? null) : null;
  const [draftVersion, setDraftVersion] = useState(openVersion);
  if (openVersion !== draftVersion) {
    setDraftVersion(openVersion);
    if (openVersion !== null && detail) {
      const { supplier } = detail;
      setName(supplier.name);
      setEmail(supplier.email ?? "");
      setPhone(supplier.phone ?? "");
      setConsent(supplier.donationConsent);
      setShowValidationErrors(false);
    }
  }

  if (loading)
    return (
      <p className="state-pill" role="status">
        Cargando ficha de proveedora…
      </p>
    );
  if (!detail) return null;
  const supplier = detail.supplier;
  const contactErrors = validateSupplierContacts(email, phone);
  const dirty = Boolean(
    detail &&
    (name !== detail.supplier.name ||
      email !== (detail.supplier.email ?? "") ||
      phone !== (detail.supplier.phone ?? "") ||
      consent !== detail.supplier.donationConsent),
  );
  const nameError = !name.trim()
    ? "Ingresá el nombre de la proveedora."
    : undefined;
  return (
    <article
      className="f03-detail f03-supplier-detail"
      aria-labelledby="supplier-detail-title"
    >
      <header className="f03-supplier-detail__header">
        <h3 id="supplier-detail-title">{supplier.name}</h3>
        <span
          className={`status-label${supplier.archivedAt ? " status-label--disabled" : " status-label--active"}`}
        >
          {supplier.archivedAt ? "Archivada" : "Activa"}
        </span>
        {canReadAccount && (
          <Link to={`/gestion/saldos?cuenta=${supplier.id}`}>
            Ver cuenta de la proveedora
          </Link>
        )}
      </header>
      {canManage ? (
        <EditDialog
          open={editOpen}
          title="Editar proveedora"
          description="Se actualizan los datos de esta ficha. Sus relaciones e historial se conservan."
          dirty={dirty}
          onRequestClose={onRequestClose}
        >
          {(requestClose) => (
            <form
              className="f03-form-grid f03-supplier-edit"
              noValidate
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                setShowValidationErrors(true);
                if (
                  !name.trim() ||
                  contactErrors.email ||
                  contactErrors.phone
                ) {
                  notify({
                    kind: "error",
                    title: "Revisá los datos de la proveedora",
                    message: [
                      nameError,
                      contactErrors.email,
                      contactErrors.phone,
                    ]
                      .filter(Boolean)
                      .join(" "),
                  });
                  document
                    .getElementById(
                      !name.trim()
                        ? "supplier-edit-name"
                        : contactErrors.email
                          ? "supplier-edit-email"
                          : "supplier-edit-phone",
                    )
                    ?.focus();
                  return;
                }
                onSave({
                  name: name.trim(),
                  email: email.trim() || null,
                  phone: phone.trim() || null,
                  donationConsent: consent,
                  expectedVersion: supplier.version,
                });
              }}
            >
              <FormField
                id="supplier-edit-name"
                name="supplier-edit-name"
                label="Nombre"
                required
                data-dialog-initial-focus=""
                maxLength={160}
                aria-invalid={Boolean(showValidationErrors && nameError)}
                value={name}
                onClear={() => setName("")}
                onChange={(event) => setName(event.currentTarget.value)}
              />
              <FormField
                id="supplier-edit-email"
                name="supplier-edit-email"
                label="Correo"
                type="email"
                maxLength={320}
                pattern={SUPPLIER_EMAIL_PATTERN}
                aria-invalid={Boolean(
                  showValidationErrors && contactErrors.email,
                )}
                value={email}
                onClear={() => setEmail("")}
                onChange={(event) => setEmail(event.currentTarget.value)}
              />
              <FormField
                id="supplier-edit-phone"
                name="supplier-edit-phone"
                label="Teléfono (opcional)"
                type="tel"
                maxLength={40}
                pattern={SUPPLIER_PHONE_PATTERN}
                inputMode="numeric"
                autoComplete="tel"
                aria-invalid={Boolean(
                  showValidationErrors && contactErrors.phone,
                )}
                value={formatSupplierPhone(phone)}
                onClear={() => setPhone("")}
                onChange={(event) =>
                  setPhone(formatSupplierPhone(event.currentTarget.value))
                }
              />
              <label className="form-field">
                <span>Consentimiento de donación vigente</span>
                <FilterDropdown
                  name="supplier-edit-consent"
                  value={consent}
                  onChange={(event) =>
                    setConsent(event.currentTarget.value as typeof consent)
                  }
                >
                  <option value="unknown">Desconocido</option>
                  <option value="yes">Sí</option>
                  <option value="no">No</option>
                </FilterDropdown>
              </label>
              <div className="f03-actions">
                <button className="button" disabled={pending}>
                  Guardar cambios
                </button>
                <button
                  className="button button--cancel"
                  type="button"
                  disabled={pending}
                  onClick={requestClose}
                >
                  Cancelar edición
                </button>
              </div>
            </form>
          )}
        </EditDialog>
      ) : null}
      <dl className="f03-definition-list f03-supplier-detail__contacts">
        <div>
          <dt>Correo</dt>
          <dd>{supplier.email ?? "No informado"}</dd>
        </div>
        <div>
          <dt>Teléfono</dt>
          <dd>{supplier.phone ?? "No informado"}</dd>
        </div>
        <div>
          <dt>Consentimiento de donación</dt>
          <dd>
            {supplier.donationConsent === "yes"
              ? "Sí"
              : supplier.donationConsent === "no"
                ? "No"
                : "Desconocido"}
          </dd>
        </div>
      </dl>
      {portalCsrf || supplier.email || supplier.phone ? (
        <div className="f03-actions f03-supplier-detail__actions">
          {portalCsrf ? (
            <PortalStaffAccess
              supplier={supplier}
              csrf={portalCsrf}
              onContactChanged={() => {
                void queryClient.invalidateQueries({
                  queryKey: ["f03", "supplier", supplier.id],
                });
                void queryClient.invalidateQueries({
                  queryKey: ["f03", "suppliers"],
                });
              }}
            />
          ) : null}
          {supplier.email && supplierEmailPattern.test(supplier.email) ? (
            <button
              className="button button--quiet"
              type="button"
              aria-haspopup="dialog"
              onClick={() => onComposeMail(supplier.email!)}
            >
              <AdministrativeIconView name="mail" />
              Redactar correo
            </button>
          ) : null}
          {supplier.phone ? (
            <a
              className="button button--quiet"
              href={`https://wa.me/${supplier.phone.replace(/\D/g, "")}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Abrir WhatsApp
            </a>
          ) : null}
        </div>
      ) : null}
      <details className="f03-history disclosure-motion">
        <summary>Historial de la proveedora ({detail.history.length})</summary>
        <ol>
          {detail.history.map((event) => (
            <li key={event.id}>
              <strong>{supplierHistoryLabel(event.action)}</strong>
              {supplierHistoryDetails(event).length ? (
                <ul className="f03-history__details">
                  {supplierHistoryDetails(event).map((detailLine) => (
                    <li key={detailLine}>{detailLine}</li>
                  ))}
                </ul>
              ) : null}
              <time dateTime={event.createdAt}>
                {new Date(event.createdAt).toLocaleString("es-AR")}
              </time>
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}

const classificationLabels = {
  category: "categoría",
  subcategory: "subcategoría",
  segment: "segmento",
} as const;

function classificationTitle(kind: keyof typeof classificationLabels) {
  const label = classificationLabels[kind];
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function ClassificationEditor({
  categories,
  subcategories,
  segments,
  categoryName,
  segmentName,
  subcategoryName,
  createPending,
  updatePending,
  onCategoryName,
  onSegmentName,
  onSubcategoryName,
  onCreateCategory,
  onCreateSegment,
  onCreateSubcategory,
  onRename,
  onDelete,
}: {
  readonly categories: readonly Classification[];
  readonly subcategories: readonly Classification[];
  readonly segments: readonly Classification[];
  readonly categoryName: string;
  readonly segmentName: string;
  readonly subcategoryName: string;
  readonly createPending: boolean;
  readonly updatePending: boolean;
  readonly onCategoryName: (value: string) => void;
  readonly onSegmentName: (value: string) => void;
  readonly onSubcategoryName: (value: string) => void;
  readonly onCreateCategory: () => void;
  readonly onCreateSegment: () => void;
  readonly onCreateSubcategory: (parentId: string) => void;
  readonly onDelete: (
    kind: keyof typeof classificationLabels,
    ids: string[],
  ) => void;
  readonly onRename: (
    kind: "category" | "subcategory" | "segment",
    id: string,
    name: string,
    expectedName: string,
  ) => Promise<unknown>;
}) {
  const [subcategoryParentId, setSubcategoryParentId] = useState("");
  const [selectedIds, setSelectedIds] = useState<
    Record<"category" | "subcategory" | "segment", string[]>
  >({ category: [], subcategory: [], segment: [] });
  const [editTarget, setEditTarget] = useState<{
    kind: "category" | "subcategory" | "segment";
    id: string;
    name: string;
  } | null>(null);
  const [draftName, setDraftName] = useState("");
  const availableCategories = categories.filter((item) => item.isActive);
  const activeCategoryKey = availableCategories
    .map((item) => item.id)
    .join("|");
  const onlyActiveCategoryId =
    availableCategories.length === 1 ? availableCategories[0]!.id : "";
  const activeCategoryIds = activeCategoryKey
    ? activeCategoryKey.split("|")
    : [];
  const selectedSubcategoryParentId = activeCategoryIds.includes(
    subcategoryParentId,
  )
    ? subcategoryParentId
    : onlyActiveCategoryId;
  const visibleSubcategories = subcategories.filter(
    (item) => item.parentId === selectedSubcategoryParentId,
  );
  const selectionBar = (
    kind: "category" | "subcategory" | "segment",
    rows: readonly Classification[],
  ) => {
    const selectableIds = new Set(rows.map((row) => row.id));
    const activeIds = selectedIds[kind].filter((id) => selectableIds.has(id));
    const selectedRow = rows.find((row) => row.id === activeIds[0]);
    return (
      <div
        className="selection-action-bar f03-classification-actions"
        role="group"
        aria-label={`Acciones de ${classificationLabels[kind]}`}
      >
        <strong aria-live="polite">
          {activeIds.length} seleccionad{kind === "segment" ? "o" : "a"}
          {activeIds.length === 1 ? "" : "s"}
        </strong>
        <div className="selection-action-bar__actions">
          <IconActionButton
            icon="edit"
            label={`Editar ${classificationLabels[kind]}`}
            hideTooltipAfterClick="until-next-hover"
            disabled={activeIds.length !== 1 || updatePending}
            disabledReason="Seleccioná una sola clasificación para editarla."
            onClick={() => {
              if (!selectedRow) return;
              setEditTarget({
                kind,
                id: selectedRow.id,
                name: selectedRow.name,
              });
              setDraftName(selectedRow.name);
            }}
          />
          <IconActionButton
            icon="delete"
            label={`Eliminar selección de ${classificationLabels[kind]}`}
            hideTooltipAfterClick="until-next-hover"
            disabled={!activeIds.length || updatePending || createPending}
            onClick={() => onDelete(kind, activeIds)}
          />
        </div>
      </div>
    );
  };
  const toggleSelection = (
    kind: "category" | "subcategory" | "segment",
    id: string,
  ) => {
    setSelectedIds((current) => ({
      ...current,
      [kind]: current[kind].includes(id)
        ? current[kind].filter((selectedId) => selectedId !== id)
        : [...current[kind], id],
    }));
  };
  const editingDirty = Boolean(
    editTarget && draftName.trim() !== editTarget.name,
  );
  return (
    <section
      className="f03-classification"
      aria-labelledby="classification-title"
    >
      <div>
        <h3 id="classification-title" className="f03-classification__title">
          <AdministrativeIconView name="workflow" />
          <span>Administrar clasificaciones</span>
        </h3>
      </div>
      <div className="f03-classification-grid">
        <article className="f03-classification-block">
          <h4>
            <AdministrativeIconView name="folder" />
            <span>Categorías</span>
          </h4>
          <div className="f03-form-grid">
            <FormField
              id="new-category"
              label="Nueva categoría"
              value={categoryName}
              onClear={() => onCategoryName("")}
              disabled={createPending || updatePending}
              onChange={(event) => onCategoryName(event.currentTarget.value)}
            />
            <button
              className="button button--quiet"
              type="button"
              disabled={createPending || updatePending || !categoryName.trim()}
              onClick={onCreateCategory}
            >
              Agregar categoría
            </button>
          </div>
          {selectionBar("category", categories)}
          <div className="f03-classification-list">
            {categories.map((item) => (
              <ClassificationSelectionRow
                key={`${item.id}:${item.name}`}
                item={item}
                kind="category"
                selected={selectedIds.category.includes(item.id)}
                onToggle={() => toggleSelection("category", item.id)}
              />
            ))}
            {categories.length === 0 ? <p>Aún no hay categorías.</p> : null}
          </div>
        </article>
        <article className="f03-classification-block">
          <h4>
            <AdministrativeIconView name="folder-tree" />
            <span>Subcategorías</span>
          </h4>
          <label className="form-field">
            <span>Categoría de la subcategoría</span>
            <FilterDropdown
              value={selectedSubcategoryParentId}
              onChange={(event) => {
                setSubcategoryParentId(event.currentTarget.value);
                setSelectedIds((current) => ({
                  ...current,
                  subcategory: [],
                }));
              }}
            >
              <option value="">Elegir categoría</option>
              {availableCategories.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </FilterDropdown>
          </label>
          <div className="f03-form-grid">
            <FormField
              id="new-subcategory"
              label="Nueva subcategoría"
              value={subcategoryName}
              onClear={() => onSubcategoryName("")}
              disabled={
                !selectedSubcategoryParentId || createPending || updatePending
              }
              onChange={(event) => onSubcategoryName(event.currentTarget.value)}
            />
            <button
              className="button button--quiet"
              type="button"
              disabled={
                !selectedSubcategoryParentId ||
                createPending ||
                updatePending ||
                !subcategoryName.trim()
              }
              onClick={() => onCreateSubcategory(selectedSubcategoryParentId)}
            >
              Agregar subcategoría
            </button>
          </div>
          {selectionBar("subcategory", visibleSubcategories)}
          <div className="f03-classification-list">
            {visibleSubcategories.map((item) => (
              <ClassificationSelectionRow
                key={`${item.id}:${item.name}`}
                item={item}
                kind="subcategory"
                parentLabel={
                  categories.find((category) => category.id === item.parentId)
                    ?.name ?? "Categoría no disponible"
                }
                selected={selectedIds.subcategory.includes(item.id)}
                onToggle={() => toggleSelection("subcategory", item.id)}
              />
            ))}
            {visibleSubcategories.length === 0 ? (
              <p>
                {selectedSubcategoryParentId
                  ? "Aún no hay subcategorías en esta categoría."
                  : "Elegí una categoría para consultar sus subcategorías."}
              </p>
            ) : null}
          </div>
        </article>
        <article className="f03-classification-block">
          <h4>
            <AdministrativeIconView name="pie-chart" />
            <span>Segmentos</span>
          </h4>
          <div className="f03-form-grid">
            <FormField
              id="new-segment"
              label="Nuevo segmento"
              value={segmentName}
              onClear={() => onSegmentName("")}
              disabled={createPending || updatePending}
              onChange={(event) => onSegmentName(event.currentTarget.value)}
            />
            <button
              className="button button--quiet"
              type="button"
              disabled={createPending || updatePending || !segmentName.trim()}
              onClick={onCreateSegment}
            >
              Agregar segmento
            </button>
          </div>
          {selectionBar("segment", segments)}
          <div className="f03-classification-list">
            {segments.map((item) => (
              <ClassificationSelectionRow
                key={`${item.id}:${item.name}`}
                item={item}
                kind="segment"
                selected={selectedIds.segment.includes(item.id)}
                onToggle={() => toggleSelection("segment", item.id)}
              />
            ))}
            {segments.length === 0 ? <p>Aún no hay segmentos.</p> : null}
          </div>
        </article>
      </div>
      <EditDialog
        open={Boolean(editTarget)}
        title={`Editar ${editTarget ? classificationLabels[editTarget.kind] : "clasificación"}`}
        description="El nombre se actualizará conservando el identificador y las prendas vinculadas."
        dirty={editingDirty}
        centered
        discardActionsLayout="columns-mobile"
        onRequestClose={() => setEditTarget(null)}
      >
        {(requestClose) => (
          <form
            className="f03-form-grid f03-dialog-form f03-classification-edit"
            onSubmit={async (event: FormEvent) => {
              event.preventDefault();
              const cleanName = draftName.trim();
              if (!editTarget || !cleanName || cleanName === editTarget.name)
                return;
              try {
                await onRename(
                  editTarget.kind,
                  editTarget.id,
                  cleanName,
                  editTarget.name,
                );
              } catch {
                return;
              }
              setSelectedIds((current) => ({
                ...current,
                [editTarget.kind]: [],
              }));
              setEditTarget(null);
            }}
          >
            <FormField
              id="classification-edit-name"
              label="Nombre"
              required
              data-dialog-initial-focus=""
              maxLength={120}
              disabled={updatePending}
              value={draftName}
              onClear={() => setDraftName("")}
              onChange={(event) => setDraftName(event.currentTarget.value)}
            />
            <div className="f03-actions">
              <button
                className="button button--cancel"
                type="button"
                disabled={updatePending}
                onClick={requestClose}
              >
                Cancelar
              </button>
              <button
                className="button"
                disabled={
                  updatePending ||
                  !draftName.trim() ||
                  draftName.trim() === editTarget?.name
                }
              >
                {updatePending ? "Guardando…" : "Guardar cambios"}
              </button>
            </div>
          </form>
        )}
      </EditDialog>
    </section>
  );
}

function ClassificationSelectionRow({
  item,
  kind,
  parentLabel,
  selected,
  onToggle,
}: {
  readonly item: Classification;
  readonly kind: "category" | "subcategory" | "segment";
  readonly parentLabel?: string;
  readonly selected: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <label
      className={`f03-classification-row f03-select-row${selected ? " f03-card--selected" : ""}`}
    >
      <input
        type="checkbox"
        checked={selected}
        onChange={onToggle}
        aria-label={`Seleccionar ${classificationLabels[kind]} ${item.name}`}
      />
      <span>
        {kind === "subcategory" ? `${parentLabel}: ` : ""}
        {item.name}
      </span>
    </label>
  );
}

function InventoryDisclosure({
  content,
}: {
  readonly content: ReactNode | null;
}) {
  const { rendered, phase, closing } = useDialogPresence(content);
  if (!rendered) return null;
  return (
    <div
      className="f03-inventory-disclosure"
      data-dialog-phase={phase}
      inert={closing}
    >
      <div>{rendered}</div>
    </div>
  );
}

function ItemDetailPanel({
  id,
  detail,
  actionItem,
  quote,
  loading,
  error,
  quoteError,
  canRequestPriceReview,
  reason,
  onReason,
  actionDialog,
  onActionDialogChange,
  onReturn,
  onDonate,
  onEdit,
  onPriceException,
  onSavePhotos,
  pending,
  categories,
  subcategories,
  segments,
  tariffs,
  tariffLoadFailed,
  editOpen,
  editDraft,
  onEditDraftChange,
  onRequestClose,
}: {
  readonly id: string;
  readonly detail: InventoryDetail | undefined;
  readonly actionItem: InventoryItem | undefined;
  readonly quote: PriceQuote | undefined;
  readonly loading: boolean;
  readonly error: string | null;
  readonly quoteError: string | null;
  readonly canRequestPriceReview: boolean;
  readonly reason: string;
  readonly onReason: (value: string) => void;
  readonly actionDialog: "return" | "donate" | "price" | null;
  readonly onActionDialogChange: (
    action: "return" | "donate" | "price" | null,
  ) => void;
  readonly onReturn: () => void;
  readonly onDonate: () => void;
  readonly onEdit: (body: Record<string, unknown>) => void;
  readonly onPriceException: (
    attemptedPriceCents: number,
    reason: string,
  ) => void;
  readonly onSavePhotos: (drafts: readonly PhotoDraft[]) => void;
  readonly pending: boolean;
  readonly categories: readonly Classification[];
  readonly subcategories: readonly Classification[];
  readonly segments: readonly Classification[];
  readonly tariffs: readonly Tariff[];
  readonly tariffLoadFailed: boolean;
  readonly editOpen: boolean;
  readonly editDraft: ItemEditDraft | null;
  readonly onEditDraftChange: (change: Partial<ItemEditDraft>) => void;
  readonly onRequestClose: () => void;
}) {
  const { session } = useSession();
  const canReadSales = can(session, "sales.manage");
  const item = actionItem ?? detail?.item;
  const [attemptedPriceInput, setAttemptedPriceInput] = useState("");
  const [priceExceptionReason, setPriceExceptionReason] = useState("");
  const [priceExceptionFormError, setPriceExceptionFormError] = useState<
    string | null
  >(null);
  const [editingPhotos, setEditingPhotos] = useState(false);
  const [photoDrafts, setPhotoDrafts] = useState<PhotoDraft[]>(
    detail?.photos.map((photo) => ({
      id: photo.id,
      url: photo.url,
      markedForDeletion: false,
    })) ?? [],
  );
  const [photoDraftError, setPhotoDraftError] = useState<string | null>(null);
  const [checkedPhotoIds, setCheckedPhotoIds] = useState<string[]>([]);
  const [photoPreview, setPhotoPreview] = useState<{
    readonly photos: readonly ShopGalleryPhoto[];
    readonly index: number;
  } | null>(null);
  const draftPreviews = useRef(new WeakMap<File, string>());
  const rememberDraftPreview = useCallback((file: File, url: string) => {
    draftPreviews.current.set(file, url);
  }, []);
  const closeActionDialog = () => {
    onActionDialogChange(null);
    onReason("");
  };
  if (loading)
    return (
      <p className="state-pill" role="status">
        Cargando ficha…
      </p>
    );
  if (error)
    return (
      <p className="message message--error" role="alert">
        {error}
      </p>
    );
  if (!item) return null;
  const currentEditDraft = editDraft ?? {
    categoryId: item.categoryId ?? "",
    subcategoryId: item.subcategoryId ?? "",
    segmentId: item.segmentId ?? "",
    productName: item.productName ?? "",
    tariffLabel: item.tariffLabel,
    color: item.color ?? "",
    size: item.size ?? "",
    brand: item.brand ?? "",
  };
  const editClassification = [
    categories.find(({ id }) => id === currentEditDraft.categoryId)?.name,
    subcategories.find(({ id }) => id === currentEditDraft.subcategoryId)?.name,
    segments.find(({ id }) => id === currentEditDraft.segmentId)?.name,
  ];
  const editSizeValid =
    currentEditDraft.size === (item.size ?? "") ||
    availableInventorySize(currentEditDraft.size, editClassification);
  const editClassificationValid =
    categories.some(({ id, isActive }) => isActive && id === currentEditDraft.categoryId) &&
    subcategories.some(({ id, parentId, isActive }) =>
      isActive && id === currentEditDraft.subcategoryId && parentId === currentEditDraft.categoryId,
    ) &&
    segments.some(({ id, isActive }) => isActive && id === currentEditDraft.segmentId);
  const editValid = editSizeValid && editClassificationValid &&
    tariffs.some(({ label }) => label === currentEditDraft.tariffLabel);
  const editDraftDirty = Boolean(
    currentEditDraft.categoryId !== (item.categoryId ?? "") ||
    currentEditDraft.subcategoryId !== (item.subcategoryId ?? "") ||
    currentEditDraft.segmentId !== (item.segmentId ?? "") ||
    currentEditDraft.productName !== (item.productName ?? "") ||
    currentEditDraft.tariffLabel !== item.tariffLabel ||
    currentEditDraft.color !== (item.color ?? "") ||
    currentEditDraft.size !== (item.size ?? "") ||
    currentEditDraft.brand !== (item.brand ?? ""),
  );
  if (actionItem) {
    return (
      <>
        {item.status === "available" ? (
          <EditDialog
            centered
            open={editOpen}
            title={`Editar ${itemLabel(item.code, item.productName)}`}
            description="Los cambios de ficha conservan el código y el historial de la prenda."
            dirty={editDraftDirty}
            discardActionsLayout="columns"
            onRequestClose={onRequestClose}
          >
            {(requestClose) => (
              <form
                className="f03-form-grid f03-inventory-edit-form"
                onSubmit={(event: FormEvent<HTMLFormElement>) => {
                  event.preventDefault();
                  if (!editValid) return;
                  onEdit({
                    categoryId: currentEditDraft.categoryId,
                    subcategoryId: currentEditDraft.subcategoryId,
                    segmentId: currentEditDraft.segmentId,
                    productName: currentEditDraft.productName.trim() || null,
                    tariffLabel: currentEditDraft.tariffLabel.trim(),
                    ...(currentEditDraft.color !== (item.color ?? "") && {
                      color: currentEditDraft.color || null,
                    }),
                    ...(currentEditDraft.size !== (item.size ?? "") && {
                      size: currentEditDraft.size || null,
                    }),
                    brand: currentEditDraft.brand
                      ? normalizeInventoryAttribute(currentEditDraft.brand) ||
                        null
                      : null,
                    expectedVersion: item.version,
                  });
                }}
              >
                <label className="form-field">
                  <span>Categoría *</span>
                  <FilterDropdown
                    name="edit-category"
                    required
                    data-dialog-initial-focus=""
                    value={currentEditDraft.categoryId}
                    disabled={pending}
                    onChange={(event) => {
                      onEditDraftChange({
                        categoryId: event.currentTarget.value,
                        subcategoryId: "",
                      });
                    }}
                  >
                    <option value="">Elegí una categoría</option>
                    {categories
                      .filter((item) => item.isActive)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Subcategoría *</span>
                  <FilterDropdown
                    name="edit-subcategory"
                    required
                    value={currentEditDraft.subcategoryId}
                    disabled={!currentEditDraft.categoryId || pending}
                    onChange={(event) =>
                      onEditDraftChange({
                        subcategoryId: event.currentTarget.value,
                      })
                    }
                  >
                    <option value="">Elegí una subcategoría</option>
                    {subcategories
                      .filter(
                        (item) =>
                          item.isActive &&
                          item.parentId === currentEditDraft.categoryId,
                      )
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Segmento *</span>
                  <FilterDropdown
                    name="edit-segment"
                    required
                    value={currentEditDraft.segmentId}
                    disabled={pending}
                    onChange={(event) =>
                      onEditDraftChange({
                        segmentId: event.currentTarget.value,
                      })
                    }
                  >
                    <option value="">Elegí un segmento</option>
                    {segments
                      .filter((item) => item.isActive)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </FilterDropdown>
                </label>
                <label className="form-field">
                  <span>Etiqueta tarifaria *</span>
                  <FilterDropdown
                    name="edit-tariff"
                    value={tariffs.some(({ label }) => label === currentEditDraft.tariffLabel) ? currentEditDraft.tariffLabel : ""}
                    disabled={pending || !tariffs.length}
                    onChange={(event) =>
                      onEditDraftChange({
                        tariffLabel: event.currentTarget.value,
                      })
                    }
                    required
                  >
                    <option value="">Elegí una tarifa existente</option>
                    {tariffs.map(({ label, priceCents }) => (
                      <option key={label} value={label}>
                        {label} · {money(priceCents)}
                      </option>
                    ))}
                  </FilterDropdown>
                  {tariffLoadFailed ? (
                    <span className="form-field__error">
                      No se pudieron cargar las tarifas guardadas.
                    </span>
                  ) : null}
                </label>
                <FormField
                  id="edit-product-name"
                  name="edit-product-name"
                  label="Nombre de la prenda (opcional)"
                  value={currentEditDraft.productName}
                  onClear={() => onEditDraftChange({ productName: "" })}
                  disabled={pending}
                  onChange={(event) =>
                    onEditDraftChange({
                      productName: event.currentTarget.value,
                    })
                  }
                  maxLength={160}
                />
                <InventoryAttributes
                  id="edit"
                  useFilterDropdown
                  color={currentEditDraft.color}
                  size={currentEditDraft.size}
                  classification={editClassification}
                  historicalColor={item.color}
                  historicalSize={item.size}
                  disabled={pending}
                  onColor={(color) => onEditDraftChange({ color })}
                  onSize={(size) => onEditDraftChange({ size })}
                />
                <FormField
                  id="edit-brand"
                  name="edit-brand"
                  label="Marca (opcional)"
                  value={currentEditDraft.brand}
                  onClear={() => onEditDraftChange({ brand: "" })}
                  disabled={pending}
                  onChange={(event) =>
                    onEditDraftChange({ brand: event.currentTarget.value })
                  }
                  maxLength={120}
                />
                <div className="f03-edit-actions">
                  <button
                    className="button button--cancel"
                    type="button"
                    disabled={pending}
                    onClick={requestClose}
                  >
                    Cancelar edición
                  </button>
                  <button className="button" disabled={pending || !editValid}>
                    Revisar cambios
                  </button>
                </div>
              </form>
            )}
          </EditDialog>
        ) : null}
        {item.status === "available" ? (
          <>
            <EditDialog
              centered
              open={actionDialog === "return" || actionDialog === "donate"}
              title="Motivo de salida"
              description={`${actionDialog === "donate" ? "Donar" : "Devolver a proveedora"} · ${itemLabel(item.code, item.productName)}`}
              onRequestClose={closeActionDialog}
            >
              {(requestClose) => (
                <form
                  className="f03-form-grid f03-inventory-action-form"
                  onSubmit={(event: FormEvent<HTMLFormElement>) => {
                    event.preventDefault();
                    if (!reason.trim()) return;
                    requestClose();
                    if (actionDialog === "donate") onDonate();
                    else onReturn();
                  }}
                >
                  <FormField
                    id="item-outbound-reason"
                    label="Motivo"
                    required
                    data-dialog-initial-focus=""
                    value={reason}
                    onClear={() => onReason("")}
                    onChange={(event) => onReason(event.currentTarget.value)}
                    hint="La devolución y la donación no modifican dinero ni saldos."
                  />
                  <div className="f03-actions">
                    <button
                      className="button button--cancel"
                      type="button"
                      disabled={pending}
                      onClick={requestClose}
                    >
                      Cancelar
                    </button>
                    <button
                      className="button"
                      type="submit"
                      disabled={pending || !reason.trim()}
                    >
                      {actionDialog === "donate"
                        ? "Continuar con la donación"
                        : "Continuar con la devolución"}
                    </button>
                  </div>
                </form>
              )}
            </EditDialog>
            {canRequestPriceReview ? (
              <EditDialog
                centered
                open={actionDialog === "price"}
                title="Registrar intento de precio bloqueado"
                description={itemLabel(item.code, item.productName)}
                onRequestClose={() => onActionDialogChange(null)}
              >
                {(requestClose) => (
                  <form
                    className="f03-form-grid f03-inventory-action-form"
                    onSubmit={(event: FormEvent<HTMLFormElement>) => {
                      event.preventDefault();
                      const attemptedPriceCents =
                        centsFromInput(attemptedPriceInput);
                      if (attemptedPriceCents === null) {
                        setPriceExceptionFormError(
                          "Ingresá un importe válido con hasta dos decimales.",
                        );
                        return;
                      }
                      if (!priceExceptionReason.trim()) {
                        setPriceExceptionFormError(
                          "Indicá el motivo del intento.",
                        );
                        return;
                      }
                      setPriceExceptionFormError(null);
                      onPriceException(
                        attemptedPriceCents,
                        priceExceptionReason.trim(),
                      );
                      requestClose();
                    }}
                  >
                    <p className="f03-inventory-price-notice">
                      F03 no aplica precios individuales. El intento se registra
                      para revisión y no modifica la tarifa ni la cotización.
                    </p>
                    <label className="form-field">
                      <span>Importe solicitado</span>
                      <input
                        inputMode="decimal"
                        pattern="[0-9]+([.,][0-9]{1,3})?"
                        value={attemptedPriceInput}
                        onChange={(event) =>
                          setAttemptedPriceInput(event.currentTarget.value)
                        }
                        required
                      />
                    </label>
                    <label className="form-field">
                      <span>Motivo</span>
                      <textarea
                        value={priceExceptionReason}
                        onChange={(event) =>
                          setPriceExceptionReason(event.currentTarget.value)
                        }
                        maxLength={500}
                        required
                      />
                    </label>
                    {priceExceptionFormError ? (
                      <p className="message message--error" role="alert">
                        {priceExceptionFormError}
                      </p>
                    ) : null}
                    <div className="f03-actions">
                      <button
                        className="button button--cancel"
                        type="button"
                        disabled={pending}
                        onClick={requestClose}
                      >
                        Cancelar
                      </button>
                      <button
                        className="button"
                        type="submit"
                        disabled={pending || item.status !== "available"}
                      >
                        {pending
                          ? "Registrando…"
                          : "Registrar intento bloqueado"}
                      </button>
                    </div>
                  </form>
                )}
              </EditDialog>
            ) : null}
          </>
        ) : null}
      </>
    );
  }
  if (!detail) return null;
  const itemName = itemLabel(item.code, item.productName);
  const checkedPhoto = (draft: PhotoDraft) =>
    checkedPhotoIds.includes(draft.id);
  const checkedActive = (draft: PhotoDraft) =>
    checkedPhoto(draft) && !draft.markedForDeletion;
  const activeSelection = photoDrafts.filter(checkedActive);
  const openPhotoPreview = (photoId: string) => {
    const ready = photoDrafts.flatMap((draft) => {
      const url = (draft.file && draftPreviews.current.get(draft.file)) || draft.url;
      return url ? [{ id: draft.id, url, thumbnail: url }] : [];
    });
    const index = ready.findIndex(({ id }) => id === photoId);
    if (index >= 0) setPhotoPreview({ photos: ready, index });
  };
  const movePhotos = (direction: -1 | 1) => {
    const next = [...photoDrafts];
    const indexes = direction === -1 ? next.keys() : [...next.keys()].reverse();
    for (const index of indexes) {
      const neighbor = next[index + direction];
      const draft = next[index];
      if (
        draft &&
        checkedActive(draft) &&
        neighbor &&
        !checkedActive(neighbor)
      ) {
        next[index + direction] = draft;
        next[index] = neighbor;
      }
    }
    setPhotoDrafts(next);
  };
  const canMovePhotos = (direction: -1 | 1) =>
    photoDrafts.some((draft, index) => {
      const neighbor = photoDrafts[index + direction];
      return (
        checkedActive(draft) && Boolean(neighbor && !checkedActive(neighbor))
      );
    });
  const addPhotos = (files: readonly File[]) => {
    const activeCount = photoDrafts.filter(
      ({ markedForDeletion }) => !markedForDeletion,
    ).length;
    const issue =
      photoFileError(files) ??
      (activeCount + files.length > 100
        ? "La ficha admite hasta 100 fotos."
        : null);
    setPhotoDraftError(issue);
    if (issue || !files.length) return;
    setPhotoDrafts([
      ...photoDrafts,
      ...files.map((file) => ({
        id: `draft-${crypto.randomUUID()}`,
        url: "",
        file,
        markedForDeletion: false,
      })),
    ]);
    setEditingPhotos(true);
  };
  const replacePhotos = (files: readonly File[]) => {
    if (files.length === 0) return;
    const issue =
      photoFileError(files) ??
      (files.length !== activeSelection.length
        ? `Elegí ${activeSelection.length} archivo(s), uno por cada foto seleccionada.`
        : null);
    setPhotoDraftError(issue);
    if (issue) return;
    const replacements = new Map(
      activeSelection.map(({ id }, index) => [id, files[index]!]),
    );
    setPhotoDrafts(
      photoDrafts.map((draft) => {
        const file = replacements.get(draft.id);
        return file ? { ...draft, file } : draft;
      }),
    );
  };
  return (
    <article id={id} className="f03-detail" aria-labelledby="item-detail-title">
      <h3 id="item-detail-title" className="visually-hidden">
        Ficha de {itemLabel(item.code, item.productName)}
      </h3>
      <div className="f03-detail__body">
        {quote || quoteError ? (
          <div className="f03-detail__price">
            {quote ? (
              <div
                className={`f03-quote${quote.discountBasisPoints > 0 ? " f03-quote--discounted" : " f03-quote--standard"}`}
                aria-live="polite"
              >
                {quote.discountBasisPoints > 0 ? (
                  <>
                    <p>
                      Precio original: <s>{money(quote.basePriceCents)}</s>
                    </p>
                    <p>
                      Precio vigente:{" "}
                      <strong>{money(quote.finalPriceCents)}</strong>
                    </p>
                    <p>Descuento: {quote.discountBasisPoints / 100} %</p>
                    {quote.appliedCampaignName ? (
                      <p>Promoción: {quote.appliedCampaignName}</p>
                    ) : null}
                  </>
                ) : (
                  <p>
                    Precio vigente:{" "}
                    <strong>{money(quote.finalPriceCents)}</strong>
                  </p>
                )}
              </div>
            ) : null}
            {quoteError ? (
              <p className="form-field__hint" role="status">
                {quoteError}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="f03-detail__cover">
          {detail.photos[0] ? (
            <button
              className="f03-detail__cover-button"
              type="button"
              aria-label={`Ampliar foto principal de ${itemLabel(item.code, item.productName)}`}
              aria-haspopup="dialog"
              onClick={() => {
                const cover =
                  photoDrafts.find(({ id }) => id === detail.photos[0]?.id) ??
                  photoDrafts[0];
                if (cover) openPhotoPreview(cover.id);
              }}
            >
              <img
                src={detail.photos[0].url}
                alt={`Foto principal de ${itemLabel(item.code, item.productName)}`}
              />
            </button>
          ) : (
            <div
              className="f03-detail__cover-empty"
              role="img"
              aria-label="Prenda sin foto registrada"
            >
              <AdministrativeIconView name="inventory" />
            </div>
          )}
        </div>
        <div className="f03-detail__main">
          <dl className="f03-definition-list f03-definition-list--inventory">
            <div className="f03-definition-list__name">
              <dt>Nombre de la prenda</dt>
              <dd>{item.productName ?? "Sin nombre"}</dd>
            </div>
            <div>
              <dt>Categoría</dt>
              <dd>{item.categoryName ?? "Sin categoría"}</dd>
            </div>
            <div>
              <dt>Subcategoría</dt>
              <dd>{item.subcategoryName ?? "Sin subcategoría"}</dd>
            </div>
            <div>
              <dt>Segmento</dt>
              <dd>{item.segmentName ?? "Sin segmento"}</dd>
            </div>
            <div>
              <dt>Color físico</dt>
              <dd>
                {item.color
                  ? normalizeInventoryAttribute(item.color)
                  : "Sin informar"}
              </dd>
            </div>
            <div>
              <dt>Talle</dt>
              <dd>
                {item.size
                  ? normalizeInventoryAttribute(item.size)
                  : "Sin informar"}
              </dd>
            </div>
            <div>
              <dt>Marca</dt>
              <dd>
                {item.brand
                  ? normalizeInventoryAttribute(item.brand)
                  : "Sin informar"}
              </dd>
            </div>
          </dl>
        </div>
      </div>
      <div className="f03-photos">
        <h4>Fotos privadas</h4>
        {item.status === "available" ? (
          <>
            <InventoryPhotoUpload
              disabled={pending}
              mobileLayout="stack"
              onAdd={addPhotos}
              uploadLabel={"Subir fotos para " + itemName}
            />
            {!editingPhotos && photoDrafts.length > 0 ? (
              <button
                className="button button--quiet button--small f03-select-photos"
                type="button"
                disabled={pending}
                onClick={() => setEditingPhotos(true)}
              >
                Seleccionar fotos
              </button>
            ) : null}
          </>
        ) : null}
        {editingPhotos && photoDrafts.length > 0 ? (
          <div
            className="f03-photo-selection"
            role="group"
            aria-label="Acciones sobre fotos seleccionadas"
          >
            <span aria-live="polite">
              {checkedPhotoIds.length}{" "}
              {checkedPhotoIds.length === 1 ? "seleccionada" : "seleccionadas"}
            </span>
            <label className="button button--quiet button--small f03-file-button">
              Reemplazar
              <input
                type="file"
                aria-label="Reemplazar fotos seleccionadas"
                accept="image/jpeg,image/png,image/webp"
                multiple={activeSelection.length > 1}
                disabled={pending || !activeSelection.length}
                onChange={(event) => {
                  replacePhotos(Array.from(event.currentTarget.files ?? []));
                  event.currentTarget.value = "";
                }}
              />
            </label>
            <div className="f03-photo-selection__order">
              <IconActionButton
                icon="arrow-up"
                label="Mover fotos arriba"
                disabled={pending || !canMovePhotos(-1)}
                onClick={() => movePhotos(-1)}
              />
              <IconActionButton
                icon="arrow-down"
                label="Mover fotos abajo"
                disabled={pending || !canMovePhotos(1)}
                onClick={() => movePhotos(1)}
              />
              <IconActionButton
                icon="delete"
                label="Quitar fotos seleccionadas"
                disabled={pending || !activeSelection.length}
                onClick={() => {
                  setPhotoDrafts(
                    photoDrafts.flatMap((draft) => {
                      if (!checkedActive(draft)) return [draft];
                      return draft.id.startsWith("draft-")
                        ? []
                        : [{ ...draft, markedForDeletion: true }];
                    }),
                  );
                  setCheckedPhotoIds([]);
                  setPhotoDraftError(null);
                }}
              />
            </div>
            {photoDrafts.some(
              (draft) => checkedPhoto(draft) && draft.markedForDeletion,
            ) ? (
              <button
                type="button"
                className="button button--quiet button--small"
                disabled={pending}
                onClick={() => {
                  setPhotoDrafts(
                    photoDrafts.map((draft) =>
                      checkedPhoto(draft)
                        ? { ...draft, markedForDeletion: false }
                        : draft,
                    ),
                  );
                }}
              >
                Conservar seleccionadas
              </button>
            ) : null}
          </div>
        ) : null}
        {photoDraftError ? (
          <p className="form-field__error" role="alert">
            {photoDraftError}
          </p>
        ) : null}
        {photoDrafts.length > 0 && (
          <div className="f03-photos__gallery">
            {photoDrafts.map((draft, index) => {
              const name = draft.file?.name ?? "Foto " + (index + 1);
              return (
                <figure
                  className={
                    "f03-photo" +
                    (draft.markedForDeletion ? " f03-photo--removed" : "") +
                    (checkedPhoto(draft) ? " f03-photo--selected" : "")
                  }
                  key={draft.id}
                >
                  <DraftPhotoPreview
                    {...(draft.file ? { file: draft.file } : {})}
                    src={draft.url}
                    alt={"Foto " + (index + 1) + " de " + itemName}
                    onExpand={() => openPhotoPreview(draft.id)}
                    onPreviewReady={rememberDraftPreview}
                  />
                  <figcaption>
                    {editingPhotos ? (
                      <label>
                        <input
                          type="checkbox"
                          checked={checkedPhoto(draft)}
                          disabled={pending}
                          aria-label={
                            "Seleccionar foto " +
                            (index + 1) +
                            " de " +
                            itemName
                          }
                          onChange={(event) =>
                            setCheckedPhotoIds(
                              event.currentTarget.checked
                                ? [...checkedPhotoIds, draft.id]
                                : checkedPhotoIds.filter(
                                    (id) => id !== draft.id,
                                  ),
                            )
                          }
                        />
                        <span>{name}</span>
                      </label>
                    ) : (
                      name
                    )}
                    {draft.markedForDeletion ? (
                      <small>Se quitará al guardar</small>
                    ) : null}
                  </figcaption>
                </figure>
              );
            })}
          </div>
        )}
        {editingPhotos ? (
          <div className="f03-edit-actions f03-photo-edit-footer">
            <button
              className="button button--cancel button--small"
              aria-label="Cancelar cambios de fotos"
              type="button"
              disabled={pending}
              onClick={() => {
                setPhotoDrafts(
                  detail.photos.map(({ id, url }) => ({
                    id,
                    url,
                    markedForDeletion: false,
                  })),
                );
                setCheckedPhotoIds([]);
                setPhotoDraftError(null);
                setEditingPhotos(false);
              }}
            >
              Cancelar cambios
            </button>
            <button
              className="button button--small"
              aria-label="Revisar y guardar fotos"
              type="button"
              disabled={pending || Boolean(photoDraftError)}
              onClick={() => onSavePhotos(photoDrafts)}
            >
              Revisar y guardar
            </button>
          </div>
        ) : null}
      </div>
      {can(session, "catalog.manage") && (
        <p>
          <Link to={`/gestion/catalogo?prenda=${item.id}`}>
            Gestionar publicación en la tienda
          </Link>
        </p>
      )}
      <details className="f03-history">
        <summary>Historial de la prenda ({detail.history.length})</summary>
        <ol>
          {detail.history.map((event) => (
            <li key={event.id}>
              <time dateTime={event.createdAt}>
                {new Date(event.createdAt).toLocaleString("es-AR")}
              </time>
              <div className="f03-history__event">
                <strong>{inventoryHistoryLabel(event.action)}</strong>
                {event.action === "sold" &&
                  canReadSales &&
                  typeof event.afterState.saleId === "string" && (
                    <Link
                      to={`/gestion/ventas?venta=${event.afterState.saleId}`}
                    >
                      Ver venta
                    </Link>
                  )}
                {event.reason ? (
                  <p className="f03-history__reason">{event.reason}</p>
                ) : null}
                {event.action === "price_override_blocked" &&
                typeof event.afterState.reviewReferenceId === "string" ? (
                  <p className="f03-history__reason">
                    Referencia {event.afterState.reviewReferenceId}
                  </p>
                ) : null}
                {inventoryHistoryDetails(event).length ? (
                  <ul className="f03-history__details">
                    {inventoryHistoryDetails(event).map((detailLine) => (
                      <li key={detailLine}>{detailLine}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      </details>
      {photoPreview && (
        <ShopGallery
          name={item.productName ?? itemName}
          photos={photoPreview.photos}
          initialViewerPhoto={photoPreview.index}
          onViewerExit={() => setPhotoPreview(null)}
        />
      )}
    </article>
  );
}

function InventoryPhotoUpload({
  disabled,
  onAdd,
  mobileLayout,
  uploadLabel,
}: {
  readonly disabled: boolean;
  readonly onAdd: (files: File[]) => void;
  readonly mobileLayout: "columns" | "stack";
  readonly uploadLabel: string;
}) {
  function add(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (chosen.length) onAdd(chosen);
  }
  return (
    <PhotoUploadPanel
      mobileLayout={mobileLayout}
      hint="Seleccioná o arrastrá fotos JPEG, PNG o WebP de hasta 10 MiB cada una."
      onDropFiles={(files) => {
        if (!disabled) onAdd([...files]);
      }}
    >
        <label className="button button--quiet f03-file-button photo-upload-panel__action">
          <AdministrativeIconView name="arrow-up" />
          Subir fotos
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            aria-label={uploadLabel}
            disabled={disabled}
            onChange={add}
          />
        </label>
        <label className="button button--quiet f03-file-button photo-upload-panel__action photo-upload-panel__action--camera">
          <AdministrativeIconView name="camera" />
          Tomar una foto
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            aria-label="Tomar una foto de la prenda"
            disabled={disabled}
            onChange={add}
          />
        </label>
    </PhotoUploadPanel>
  );
}

function IntakePhotoPicker({
  files,
  error,
  disabled,
  onAdd,
  onRemove,
}: {
  readonly files: readonly File[];
  readonly error: string | null;
  readonly disabled: boolean;
  readonly onAdd: (files: File[]) => void;
  readonly onRemove: (index: number) => void;
}) {
  return (
    <div className="form-field f03-photo-picker">
      <div className="f03-photo-picker__label">Fotografías (opcional)</div>
      <InventoryPhotoUpload
        disabled={disabled}
        mobileLayout="columns"
        onAdd={onAdd}
        uploadLabel="Subir fotos de la prenda"
      />
      {error && (
        <p className="form-field__error" role="alert">
          {error}
        </p>
      )}
      {files.length > 0 && (
        <ul className="f03-file-list" aria-label="Fotografías seleccionadas">
          {files.map((file, index) => (
            <li key={`${file.name}:${file.size}:${file.lastModified}:${index}`}>
              <DraftPhotoPreview
                file={file}
                src=""
                alt={`Vista previa de ${file.name}`}
              />
              <div className="f03-file-list__caption">
                <span>{file.name}</span>
                <IconActionButton
                  icon="delete"
                  label={`Quitar ${file.name}`}
                  disabled={disabled}
                  onClick={() => onRemove(index)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DraftPhotoPreview({
  file,
  src,
  alt,
  onExpand,
  onPreviewReady,
}: {
  readonly file?: File;
  readonly src: string;
  readonly alt: string;
  readonly onExpand?: (src: string, alt: string) => void;
  readonly onPreviewReady?: (file: File, src: string) => void;
}) {
  const [loadedPreview, setLoadedPreview] = useState<{
    readonly file: File;
    readonly url: string;
  } | null>(null);
  useEffect(() => {
    if (!file) return;
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        onPreviewReady?.(file, reader.result);
        setLoadedPreview({ file, url: reader.result });
      }
    });
    reader.readAsDataURL(file);
    return () => reader.abort();
  }, [file, onPreviewReady]);
  const preview = file
    ? loadedPreview?.file === file
      ? loadedPreview.url
      : ""
    : src;
  return preview ? (
    onExpand ? (
      <button
        className="f03-photo-preview-trigger"
        type="button"
        aria-label={`Ampliar ${alt}`}
        aria-haspopup="dialog"
        onClick={() => onExpand(preview, alt)}
      >
        <img
          className="f03-photo-draft__preview"
          src={preview}
          alt={alt}
          loading="lazy"
        />
      </button>
    ) : (
      <img
        className="f03-photo-draft__preview"
        src={preview}
        alt={alt}
        loading="lazy"
      />
    )
  ) : (
    <div className="f03-photo-draft__preview" role="img" aria-label={alt}>
      Vista previa pendiente
    </div>
  );
}
