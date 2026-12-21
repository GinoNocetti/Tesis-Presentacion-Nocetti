import type { PrivateMediaStore, StoredObject } from "./media-store.js";

const MAX_LOCAL_MEDIA_BYTES = 128 * 1_024 * 1_024;

/** Local UAT only. Objects and previews disappear when the API process stops. */
export class DevelopmentMemoryMediaStore implements PrivateMediaStore {
  readonly #objects = new Map<string, Buffer>();
  #storedBytes = 0;
  #generation = 0;

  async upload(objectKey: string, bytes: Buffer): Promise<StoredObject> {
    if (this.#objects.has(objectKey)) {
      throw new Error("local_media_object_already_exists");
    }
    if (this.#storedBytes + bytes.length > MAX_LOCAL_MEDIA_BYTES) {
      throw new Error("local_uat_media_capacity_reached");
    }
    const copy = Buffer.from(bytes);
    this.#objects.set(objectKey, copy);
    this.#storedBytes += copy.length;
    this.#generation += 1;
    return { generation: `local-${this.#generation}` };
  }

  async delete(objectKey: string): Promise<void> {
    const bytes = this.#objects.get(objectKey);
    if (!bytes) return;
    this.#storedBytes -= bytes.length;
    bytes.fill(0);
    this.#objects.delete(objectKey);
  }

  async createReadUrl(objectKey: string, expiresAt: Date): Promise<string> {
    const bytes = this.#objects.get(objectKey);
    if (!bytes) throw new Error("local_media_object_not_found");
    if (expiresAt.getTime() <= Date.now()) {
      throw new Error("local_media_preview_expired");
    }
    return `data:image/jpeg;base64,${bytes.toString("base64")}`;
  }
}
