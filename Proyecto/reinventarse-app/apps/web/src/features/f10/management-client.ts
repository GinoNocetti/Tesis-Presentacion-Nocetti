export const managementApi = "/api/v1/catalog-management";

export interface PublicationEntry {
  id: string;
  code: string;
  name: string;
  status: "available" | "returned" | "donated" | "sold";
  version: number;
  published: boolean;
  photoCount: number;
  hasPrice: boolean;
  photoId: string | null;
  category: string | null;
  subcategory: string | null;
  segment: string | null;
}

export interface PublicationDetailData extends PublicationEntry {
  size: string | null;
  color: string | null;
  brand: string | null;
  tariffLabel: string;
  galleryRevision: string;
  quote: {
    basePriceCents: number;
    finalPriceCents: number;
    discountBasisPoints: number;
    appliedCampaignName: string | null;
  } | null;
  photos: { id: string; url: string | null }[];
}

export const statuses = {
  returned: "Devuelta",
  donated: "Donada",
  sold: "Vendida",
};

export function publicationStatus(entry: PublicationEntry) {
  if (entry.status !== "available") return statuses[entry.status];
  return entry.published ? "Publicada" : "Sin publicar";
}

export function publicationRestriction(entry: PublicationEntry) {
  if (entry.status !== "available")
    return "Solo se pueden publicar prendas disponibles.";
  if (!entry.photoCount) return "Agregá al menos una foto antes de publicar.";
  if (!entry.hasPrice)
    return "La prenda necesita un precio vigente para publicarse.";
  return "";
}
