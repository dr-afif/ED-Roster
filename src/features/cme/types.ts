export type CmeSessionStatus = 'scheduled' | 'completed' | 'postponed' | 'cancelled';
export type CmeSlideSource = 'upload' | 'link';

export interface CmeSessionRecord {
  id: number;
  scheduleYear: number;
  presentationDate: string | null;
  proposedMonth: number | null;
  realDate: string | null;
  staffId: number | null;
  presenterName: string;
  cmeTitle: string;
  notes: string;
  status: CmeSessionStatus;
  slideSource: CmeSlideSource | null;
  slideFileName: string | null;
  slideMimeType: string | null;
  slideSizeBytes: number | null;
  slideDriveFileId: string | null;
  slideDriveParentId: string | null;
  slideUrl: string | null;
  slideSha256: string | null;
  slideUploadedAt: string | null;
  sourceSystem: 'app' | 'google_sheet';
  updatedAt: string;
}

export interface DriveSlideFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  webViewLink?: string;
  modifiedTime?: string;
}

export interface CmeStaffOption {
  id: number;
  name: string;
  rosterName: string;
  staffCode: string | null;
}

export interface CmeSyncResult {
  imported: number;
  updated: number;
  skipped: number;
  totalParsed: number;
}
