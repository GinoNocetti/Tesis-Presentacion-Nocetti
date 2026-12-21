import { describe, expect, it } from "vitest";
import { DevelopmentMemoryMediaStore } from "./development-memory-media-store.js";

describe("DevelopmentMemoryMediaStore", () => {
  it("serves only locally held UAT image bytes and deletes them idempotently", async () => {
    const store = new DevelopmentMemoryMediaStore();
    const image = Buffer.from("synthetic-jpeg-bytes");
    await store.upload("uat/item/photo.jpg", image);

    const url = await store.createReadUrl(
      "uat/item/photo.jpg",
      new Date(Date.now() + 60_000),
    );
    expect(url).toBe(`data:image/jpeg;base64,${image.toString("base64")}`);

    await store.delete("uat/item/photo.jpg");
    await store.delete("uat/item/photo.jpg");
    await expect(
      store.createReadUrl("uat/item/photo.jpg", new Date(Date.now() + 60_000)),
    ).rejects.toThrow("local_media_object_not_found");
  });

  it("refuses object-key collisions and expired previews", async () => {
    const store = new DevelopmentMemoryMediaStore();
    await store.upload("uat/item/photo.jpg", Buffer.from("first"));
    await expect(
      store.upload("uat/item/photo.jpg", Buffer.from("second")),
    ).rejects.toThrow("local_media_object_already_exists");
    await expect(
      store.createReadUrl("uat/item/photo.jpg", new Date(Date.now() - 1)),
    ).rejects.toThrow("local_media_preview_expired");
  });
});
