import { Storage } from "@google-cloud/storage";

export interface StoredObject {
  readonly generation: string | null;
}

export interface PrivateMediaStore {
  upload(objectKey: string, bytes: Buffer): Promise<StoredObject>;
  delete(objectKey: string): Promise<void>;
  createReadUrl(objectKey: string, expiresAt: Date): Promise<string>;
}

export class GoogleCloudMediaStore implements PrivateMediaStore {
  private readonly storage: Storage;

  constructor(private readonly bucketName: string) {
    this.storage = new Storage({
      retryOptions: { autoRetry: true, maxRetries: 3 },
    });
  }

  async upload(objectKey: string, bytes: Buffer): Promise<StoredObject> {
    const file = this.storage.bucket(this.bucketName).file(objectKey);
    await file.save(bytes, {
      resumable: false,
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: {
        contentType: "image/jpeg",
        cacheControl: "private, no-store, max-age=0",
      },
    });
    const [metadata] = await file.getMetadata();
    return {
      generation:
        metadata.generation == null ? null : String(metadata.generation),
    };
  }

  async delete(objectKey: string): Promise<void> {
    await this.storage
      .bucket(this.bucketName)
      .file(objectKey)
      .delete({ ignoreNotFound: true });
  }

  async createReadUrl(objectKey: string, expiresAt: Date): Promise<string> {
    const [url] = await this.storage
      .bucket(this.bucketName)
      .file(objectKey)
      .getSignedUrl({ version: "v4", action: "read", expires: expiresAt });
    return url;
  }
}
