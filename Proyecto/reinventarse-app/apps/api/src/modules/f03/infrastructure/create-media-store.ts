import type { AppConfig } from "../../../config.js";
import { DevelopmentMemoryMediaStore } from "./development-memory-media-store.js";
import { GoogleCloudMediaStore } from "./media-store.js";
import type { PrivateMediaStore } from "./media-store.js";
import { SupabasePrivateMediaStore } from "./supabase-private-media-store.js";

export function createF03MediaStore(
  config: AppConfig,
): PrivateMediaStore | null {
  switch (config.f03MediaStorageMode) {
    case "disabled":
      return null;
    case "development-memory":
      return new DevelopmentMemoryMediaStore();
    case "gcs":
      return new GoogleCloudMediaStore(config.mediaBucket);
    case "supabase":
      return new SupabasePrivateMediaStore({
        projectUrl: config.supabaseUrl,
        secretKey: config.supabaseStorageSecretKey,
        bucket: config.supabaseStorageBucket,
      });
  }
}
