import sharp from "sharp";
import { HttpError } from "../../../http/errors.js";

const MAX_PHOTO_BYTES = 10 * 1_024 * 1_024;
const MAX_PHOTO_PIXELS = 24_000_000;

export async function sanitizeInventoryPhoto(
  inputBytes: Buffer,
  declaredContentType: string,
) {
  if (!Buffer.isBuffer(inputBytes)) {
    throw new HttpError(
      415,
      "PHOTO_TYPE_UNSUPPORTED",
      "Subí una imagen JPEG, PNG o WebP.",
    );
  }
  if (inputBytes.byteLength === 0) {
    throw new HttpError(
      400,
      "PHOTO_INVALID",
      "El archivo de imagen está vacío.",
    );
  }
  if (inputBytes.byteLength > MAX_PHOTO_BYTES) {
    throw new HttpError(
      413,
      "PHOTO_SIZE_INVALID",
      "La foto debe ocupar hasta 10 MiB.",
    );
  }
  const declaredType = declaredContentType.split(";")[0]?.trim().toLowerCase();
  if (
    !new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "application/octet-stream",
    ]).has(declaredType ?? "")
  ) {
    throw new HttpError(
      415,
      "PHOTO_TYPE_UNSUPPORTED",
      "Subí una imagen JPEG, PNG o WebP.",
    );
  }
  try {
    const pipeline = sharp(inputBytes, {
      limitInputPixels: MAX_PHOTO_PIXELS,
      failOn: "error",
      animated: false,
    });
    const metadata = await pipeline.metadata();
    if (
      !metadata.width ||
      !metadata.height ||
      !metadata.format ||
      !["jpeg", "png", "webp"].includes(metadata.format) ||
      metadata.width * metadata.height > MAX_PHOTO_PIXELS
    ) {
      throw new Error("unsupported_image");
    }
    const { data, info } = await sharp(inputBytes, {
      limitInputPixels: MAX_PHOTO_PIXELS,
      failOn: "error",
      animated: false,
    })
      .rotate()
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    if (data.byteLength === 0 || data.byteLength > MAX_PHOTO_BYTES)
      throw new Error("encoded_image_too_large");
    return { bytes: data, width: info.width, height: info.height };
  } catch {
    throw new HttpError(
      400,
      "PHOTO_INVALID",
      "El archivo no es una imagen válida o supera el límite de 24 megapíxeles.",
    );
  }
}
