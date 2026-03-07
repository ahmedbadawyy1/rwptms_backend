export type UploadMetadataPayload = {
  userId: string;
  orgId: string;
  workSessionId?: string | null;
  storagePath: string;
  thumbnailPath: string;
  fileSize: number;
  checksum: string;
  capturedAt: string;
  retentionDays?: number;
};
