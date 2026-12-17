import {
  CalendarCheck,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Link2,
  Loader2,
  Presentation,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { APP_TIMEZONE } from '@/shared/dates';
import { Modal, useToast } from '@/shared/ui';
import {
  CME_DRIVE_SLIDES_FOLDER_URL,
  extractDriveFileId,
  formatMonthLong,
  formatSessionDateSummary,
  isPdfOrImageMime,
} from './cmeEngine';
import type {
  CmeSessionRecord,
  CmeSessionStatus,
  CmeStaffOption,
  DriveSlideFileItem,
} from './types';
import { fetchCmeSlidePreviewBlob, fetchDriveSlideFiles } from './useCmeSessions';

function formatDriveFileBadge(mimeType: string | undefined, fileName: string): string {
  const mime = (mimeType ?? '').toLowerCase();
  const lower = fileName.toLowerCase();
  if (mime === 'application/pdf' || lower.endsWith('.pdf')) return 'PDF';
  if (mime.includes('presentation') || lower.endsWith('.pptx') || lower.endsWith('.ppt')) {
    return 'PPT';
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp)$/.test(lower)) return 'IMG';
  return 'FILE';
}

function formatShortDriveDate(iso: string | undefined): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function getTodayMalaysiaIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: APP_TIMEZONE });
}
function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface CmeSlideManagerModalProps {
  session: CmeSessionRecord | null;
  canEdit: boolean;
  isUploading: boolean;
  isLinking: boolean;
  isRemoving: boolean;
  onClose: () => void;
  onUpload: (params: { sessionId: number; file: File }) => Promise<unknown>;
  onLink: (params: {
    sessionId: number;
    url: string;
    fileName?: string;
    driveFileId?: string | null;
    mimeType?: string | null;
    sizeBytes?: number | null;
  }) => Promise<unknown>;
  onRemove: (sessionId: number) => Promise<unknown>;
  onPreview: (session: CmeSessionRecord) => void;
}

export function CmeSlideManagerModal({
  session,
  canEdit,
  isUploading,
  isLinking,
  isRemoving,
  onClose,
  onUpload,
  onLink,
  onRemove,
  onPreview,
}: CmeSlideManagerModalProps) {
  const showToast = useToast();
  const [mode, setMode] = useState<'upload' | 'pick' | 'link'>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveSlideFileItem[]>([]);
  const [isLoadingDrive, setIsLoadingDrive] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveSearch, setDriveSearch] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  if (!session) return null;

  const detectedDriveId = linkUrl.trim() ? extractDriveFileId(linkUrl) : null;

  const loadDriveFiles = async () => {
    setIsLoadingDrive(true);
    setDriveError(null);
    try {
      const files = await fetchDriveSlideFiles();
      setDriveFiles(files);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Failed to load Drive folder');
    } finally {
      setIsLoadingDrive(false);
    }
  };

  const handleSwitchMode = (nextMode: 'upload' | 'pick' | 'link') => {
    setMode(nextMode);
    if (nextMode === 'pick' && driveFiles.length === 0 && !isLoadingDrive) {
      void loadDriveFiles();
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    try {
      await onUpload({ sessionId: session.id, file: selectedFile });
      setSelectedFile(null);
      showToast('Slides uploaded to PRESENTATION SLIDES ✓');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Slide upload failed');
    }
  };

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim()) return;
    try {
      await onLink({
        sessionId: session.id,
        url: linkUrl.trim(),
        fileName: linkLabel.trim() || undefined,
      });
      showToast('Slide link saved ✓');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save slide link');
    }
  };

  const handlePickDriveFile = async (file: DriveSlideFileItem) => {
    try {
      await onLink({
        sessionId: session.id,
        url: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
        fileName: file.name,
        driveFileId: file.id,
        mimeType: file.mimeType,
        sizeBytes: file.size ? Number(file.size) : null,
      });
      showToast(`Linked "${file.name}" ✓`);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to link Drive file');
    }
  };

  const handleRemoveClick = async () => {
    try {
      await onRemove(session.id);
      showToast('Slide removed ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove slide');
    }
  };

  const filteredDriveFiles = driveSearch.trim()
    ? driveFiles.filter((f) => f.name.toLowerCase().includes(driveSearch.trim().toLowerCase()))
    : driveFiles;

  return (
    <Modal
      isOpen={Boolean(session)}
      onClose={onClose}
      title="CME Presentation Slides"
      description={`${formatSessionDateSummary(session)} · ${session.presenterName}${session.cmeTitle ? ` · ${session.cmeTitle}` : ''}`}
      maxWidth="md"
      footer={
        <div className="flex items-center justify-between gap-2">
          <a
            href={CME_DRIVE_SLIDES_FOLDER_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0F766E] hover:underline"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Open PRESENTATION SLIDES</span>
          </a>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#18181B] px-4 py-1.5 text-xs font-extrabold text-white hover:bg-stone-800 cursor-pointer"
          >
            Done
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Current Slide Card */}
        {session.slideUrl ? (
          <div className="rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3 flex items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5">
                <Presentation className="h-4 w-4 shrink-0 text-[#0F766E]" />
                <span className="truncate text-xs font-extrabold text-[#18181B]">
                  {session.slideFileName || 'Presentation Slides'}
                </span>
              </div>
              <div className="text-[10px] font-semibold text-[#065F46]">
                {session.slideSource === 'upload' ? 'Uploaded to Drive' : 'Linked Slide'}
                {session.slideSizeBytes ? ` · ${formatBytes(session.slideSizeBytes)}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onPreview(session)}
                className="inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-2.5 py-1 text-[10.5px] font-extrabold text-white hover:bg-[#115E59] cursor-pointer"
              >
                <Eye className="h-3 w-3" />
                <span>Preview</span>
              </button>
              <a
                href={session.slideUrl}
                target="_blank"
                rel="noreferrer"
                title="Open in Drive"
                className="rounded-full border border-[#E7E5E4] bg-white p-1.5 text-[#57534E] hover:text-[#18181B]"
              >
                <ExternalLink className="h-3 w-3" />
              </a>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => void handleRemoveClick()}
                  disabled={isRemoving}
                  title="Remove slide"
                  aria-label="Remove slide"
                  className="rounded-full border border-[#E7E5E4] bg-white p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                >
                  {isRemoving ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" />
                  )}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-[#D6D3D1] bg-[#FAF8F5] p-4 text-center text-xs font-medium text-[#78716C]">
            No presentation slides attached yet.
          </div>
        )}

        {/* Upload / Pick / Link Controls */}
        {canEdit && (
          <div className="rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5] p-3.5 space-y-3">
            <div className="grid grid-cols-3 rounded-full bg-[#EAE4DA] p-0.5 text-[11px] font-extrabold">
              <button
                type="button"
                onClick={() => handleSwitchMode('upload')}
                className={`inline-flex items-center justify-center gap-1 rounded-full py-1.5 transition cursor-pointer ${
                  mode === 'upload'
                    ? 'bg-[#18181B] text-white shadow-2xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                <Upload className="h-3 w-3" />
                <span>Upload</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode('pick')}
                className={`inline-flex items-center justify-center gap-1 rounded-full py-1.5 transition cursor-pointer ${
                  mode === 'pick'
                    ? 'bg-[#18181B] text-white shadow-2xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                <FolderOpen className="h-3 w-3" />
                <span>Drive Folder</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode('link')}
                className={`inline-flex items-center justify-center gap-1 rounded-full py-1.5 transition cursor-pointer ${
                  mode === 'link'
                    ? 'bg-[#18181B] text-white shadow-2xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                <Link2 className="h-3 w-3" />
                <span>Paste Link</span>
              </button>
            </div>

            {mode === 'upload' && (
              <form onSubmit={(e) => void handleUploadSubmit(e)} className="space-y-3">
                <div className="rounded-xl border border-[#E7E5E4] bg-white px-3 py-2 text-[10.5px] font-semibold text-[#57534E]">
                  Target folder:{' '}
                  <span className="font-extrabold text-[#18181B]">
                    ED TRAINING / CME / 2026 / MO / PRESENTATION SLIDES
                  </span>
                </div>

                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    const dropped = e.dataTransfer.files?.[0] ?? null;
                    if (dropped) setSelectedFile(dropped);
                  }}
                  className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed px-4 py-5 text-center transition cursor-pointer ${
                    isDragging
                      ? 'border-[#0F766E] bg-[#F0FDFA]'
                      : 'border-[#D6D3D1] bg-white hover:border-[#0F766E]/60 hover:bg-[#FAF8F5]'
                  }`}
                >
                  <input
                    type="file"
                    accept=".pdf,.pptx,.ppt,.jpg,.jpeg,.png,.webp,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint,image/jpeg,image/png,image/webp"
                    aria-label="Choose CME slide file"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                    className="sr-only"
                  />
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F0FDFA] text-[#0F766E]">
                    <Upload className="h-4 w-4" />
                  </div>
                  <div className="text-xs font-extrabold text-[#18181B]">
                    {selectedFile
                      ? 'Tap or drop to replace file'
                      : 'Drop slides here or tap to browse'}
                  </div>
                  <div className="text-[10.5px] font-medium text-[#78716C]">
                    PDF, PPTX, PPT, JPG, PNG, WebP · up to 15 MB
                  </div>
                </label>

                {selectedFile && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-extrabold text-[#18181B]">
                        {selectedFile.name}
                      </div>
                      <div className="text-[10px] font-semibold text-[#0F766E]">
                        {formatBytes(selectedFile.size)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      aria-label="Clear selected file"
                      className="rounded-full p-1 text-[#57534E] hover:bg-white hover:text-[#18181B] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!selectedFile || isUploading}
                  className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#115E59] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isUploading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  <span>{isUploading ? 'Uploading Slides...' : 'Upload & Attach Slides'}</span>
                </button>
              </form>
            )}

            {mode === 'pick' && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <input
                    type="search"
                    value={driveSearch}
                    onChange={(e) => setDriveSearch(e.target.value)}
                    placeholder="Filter files in PRESENTATION SLIDES..."
                    className="flex-1 rounded-full border border-[#E7E5E4] bg-white px-3 py-1.5 text-xs font-semibold text-[#18181B] outline-none focus:border-[#0F766E]"
                  />
                  <button
                    type="button"
                    onClick={() => void loadDriveFiles()}
                    disabled={isLoadingDrive}
                    title="Refresh Drive folder"
                    className="rounded-full border border-[#E7E5E4] bg-white p-1.5 text-[#57534E] hover:text-[#18181B] cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isLoadingDrive ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                {isLoadingDrive ? (
                  <div className="flex items-center justify-center py-6 text-xs font-bold text-[#78716C] gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-[#0F766E]" />
                    <span>Loading PRESENTATION SLIDES folder...</span>
                  </div>
                ) : driveError ? (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                    {driveError}
                  </div>
                ) : filteredDriveFiles.length === 0 ? (
                  <div className="rounded-xl border border-[#E7E5E4] bg-white p-4 text-center text-xs font-medium text-[#78716C]">
                    No matching files found in PRESENTATION SLIDES.
                  </div>
                ) : (
                  <div className="max-h-60 overflow-y-auto divide-y divide-[#EFECE6] rounded-xl border border-[#E7E5E4] bg-white">
                    {filteredDriveFiles.map((file) => {
                      const typeLabel = formatDriveFileBadge(file.mimeType, file.name);
                      const modDate = formatShortDriveDate(file.modifiedTime);
                      return (
                        <div
                          key={file.id}
                          className="flex items-center justify-between gap-2.5 px-3 py-2.5 hover:bg-[#FAF8F5]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="shrink-0 rounded-md border border-[#E7E5E4] bg-[#FAF8F5] px-1.5 py-0.5 text-[9px] font-extrabold text-[#57534E]">
                                {typeLabel}
                              </span>
                              <span className="truncate text-xs font-extrabold text-[#18181B]">
                                {file.name}
                              </span>
                            </div>
                            {(file.size || modDate) && (
                              <div className="mt-0.5 text-[10px] font-semibold text-[#78716C]">
                                {[file.size ? formatBytes(Number(file.size)) : '', modDate]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={isLinking}
                            onClick={() => void handlePickDriveFile(file)}
                            className="shrink-0 min-h-[36px] rounded-full bg-[#0F766E] px-3 py-1.5 text-[10.5px] font-extrabold text-white hover:bg-[#115E59] cursor-pointer disabled:opacity-50"
                          >
                            Select
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {mode === 'link' && (
              <form onSubmit={(e) => void handleLinkSubmit(e)} className="space-y-2.5">
                <div>
                  <input
                    type="url"
                    required
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                    placeholder="Paste Google Drive / Google Slides link (https://...)"
                    className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2 text-xs font-semibold text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:border-[#0F766E]"
                  />
                  {detectedDriveId && (
                    <p className="mt-1 text-[10px] font-extrabold text-[#0F766E]">
                      ✓ Google Drive / Slides link detected (in-app preview supported)
                    </p>
                  )}
                </div>

                <input
                  type="text"
                  maxLength={255}
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  placeholder="Optional label (e.g. Sepsis Update Slides.pptx)"
                  className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2 text-xs font-semibold text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:border-[#0F766E]"
                />

                <button
                  type="submit"
                  disabled={!linkUrl.trim() || isLinking}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#115E59] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isLinking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  <span>{isLinking ? 'Saving Link...' : 'Attach Slide Link'}</span>
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export interface CmeSlidePreviewModalProps {
  session: CmeSessionRecord | null;
  onClose: () => void;
}

export function CmeSlidePreviewModal({ session, onClose }: CmeSlidePreviewModalProps) {
  const showToast = useToast();
  const canStreamDirectly = Boolean(
    session?.slideDriveFileId && isPdfOrImageMime(session.slideMimeType, session.slideFileName),
  );

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [blobMime, setBlobMime] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(() => canStreamDirectly);
  const [isDownloading, setIsDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!session || !session.slideDriveFileId || !canStreamDirectly) {
      return;
    }

    fetchCmeSlidePreviewBlob(session.id)
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
        setBlobMime(blob.type || session.slideMimeType || 'application/pdf');
      })
      .catch(() => {
        // Gracefully fall back to Google Drive /preview embed
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [session, canStreamDirectly]);

  if (!session || !session.slideUrl) return null;

  const effectiveMime = (blobMime || session.slideMimeType || '').toLowerCase();
  const isImage = effectiveMime.startsWith('image/');
  const driveEmbedUrl = session.slideDriveFileId
    ? `https://drive.google.com/file/d/${session.slideDriveFileId}/preview`
    : null;

  const handleDownload = async () => {
    if (blobUrl) {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = session.slideFileName || 'cme-slides';
      a.click();
      return;
    }
    if (!session.slideDriveFileId) return;
    setIsDownloading(true);
    try {
      const blob = await fetchCmeSlidePreviewBlob(session.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = session.slideFileName || 'cme-slides';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(session)}
      onClose={onClose}
      title={session.slideFileName || 'CME Presentation Slides'}
      description={`${formatSessionDateSummary(session)} · ${session.presenterName}${session.cmeTitle ? ` · ${session.cmeTitle}` : ''}`}
      maxWidth="xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {session.slideDriveFileId && (
              <button
                type="button"
                onClick={() => void handleDownload()}
                disabled={isDownloading}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3.5 py-2 text-xs font-extrabold text-[#18181B] hover:bg-[#FAF8F5] cursor-pointer disabled:opacity-50"
              >
                {isDownloading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F766E]" />
                ) : (
                  <Download className="h-3.5 w-3.5 text-[#0F766E]" />
                )}
                <span>Download</span>
              </button>
            )}
            <a
              href={session.slideUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3.5 py-2 text-xs font-extrabold text-[#18181B] hover:bg-[#FAF8F5]"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[#0F766E]" />
              <span>Open in Drive</span>
            </a>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#18181B] px-4 py-2 text-xs font-extrabold text-white hover:bg-stone-800 cursor-pointer"
          >
            Close
          </button>
        </div>
      }
    >
      {isLoading ? (
        <div className="flex h-[55dvh] flex-col items-center justify-center gap-2 text-[#57534E]">
          <Loader2 className="h-6 w-6 animate-spin text-[#0F766E]" />
          <span className="text-xs font-bold">Loading slide preview from Google Drive...</span>
        </div>
      ) : blobUrl ? (
        isImage ? (
          <div className="flex max-h-[70dvh] items-center justify-center overflow-auto rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5] p-2">
            <img
              src={blobUrl}
              alt={session.slideFileName || 'CME Slides'}
              className="max-h-[67dvh] w-auto rounded-xl object-contain"
            />
          </div>
        ) : (
          <iframe
            title={session.slideFileName || 'CME Slides'}
            src={blobUrl}
            className="h-[70dvh] sm:h-[68vh] w-full rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5]"
          />
        )
      ) : driveEmbedUrl ? (
        <iframe
          title={session.slideFileName || 'CME Slides'}
          src={driveEmbedUrl}
          className="h-[70dvh] sm:h-[68vh] w-full rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5]"
        />
      ) : (
        <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5] p-6 text-center">
          <FileText className="h-8 w-8 text-[#0F766E] opacity-75" />
          <p className="text-xs font-bold text-[#57534E]">
            Open this presentation link in a new tab:
          </p>
          <a
            href={session.slideUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white hover:bg-[#115E59]"
          >
            <span>Open Slides</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      )}
    </Modal>
  );
}

export interface CmeSessionFormModalProps {
  isOpen: boolean;
  defaultYear: number;
  editingSession: CmeSessionRecord | null;
  initialRealDate?: string | null;
  staffOptions: CmeStaffOption[];
  isSaving: boolean;
  isDeleting: boolean;
  onClose: () => void;
  onSave: (data: {
    id?: number;
    scheduleYear: number;
    presentationDate: string | null;
    proposedMonth: number | null;
    realDate: string | null;
    staffId: number | null;
    presenterName: string;
    cmeTitle: string;
    notes: string;
    status: CmeSessionStatus;
  }) => Promise<unknown>;
  onDelete: (id: number) => Promise<unknown>;
}

export function CmeSessionFormModal({
  isOpen,
  defaultYear,
  editingSession,
  initialRealDate = null,
  staffOptions,
  isSaving,
  isDeleting,
  onClose,
  onSave,
  onDelete,
}: CmeSessionFormModalProps) {
  const showToast = useToast();
  const [scheduleYear, setScheduleYear] = useState<number>(
    () => editingSession?.scheduleYear ?? defaultYear,
  );
  const [presentationDate, setPresentationDate] = useState(
    () => editingSession?.presentationDate || '',
  );
  const [proposedMonth, setProposedMonth] = useState<string>(() =>
    editingSession?.proposedMonth != null ? String(editingSession.proposedMonth) : '',
  );
  const [realDate, setRealDate] = useState(() => editingSession?.realDate || initialRealDate || '');
  const [selectedStaffId, setSelectedStaffId] = useState<string>(() =>
    editingSession?.staffId != null ? String(editingSession.staffId) : 'custom',
  );
  const [presenterName, setPresenterName] = useState(() => editingSession?.presenterName || '');
  const [cmeTitle, setCmeTitle] = useState(() => editingSession?.cmeTitle || '');
  const [status, setStatus] = useState<CmeSessionStatus>(() => {
    if (initialRealDate && !editingSession?.realDate) return 'completed';
    return editingSession?.status || 'scheduled';
  });
  const [notes, setNotes] = useState(() => editingSession?.notes || '');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (!isOpen) return null;

  const handleStaffSelect = (val: string) => {
    setSelectedStaffId(val);
    if (val !== 'custom') {
      const found = staffOptions.find((s) => String(s.id) === val);
      if (found) setPresenterName(found.name);
    }
  };

  const handleProposedDateChange = (nextDate: string) => {
    setPresentationDate(nextDate);
    if (nextDate && nextDate.length >= 7) {
      const yr = Number(nextDate.slice(0, 4));
      const mo = Number(nextDate.slice(5, 7));
      if (yr >= 2020 && yr <= 2050) setScheduleYear(yr);
      if (mo >= 1 && mo <= 12) setProposedMonth(String(mo));
    }
  };

  const handleRealDateChange = (nextReal: string) => {
    setRealDate(nextReal);
    if (nextReal) {
      setStatus('completed');
    } else if (status === 'completed') {
      setStatus('scheduled');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presenterName.trim()) return;
    const resolvedYear =
      Number.isFinite(scheduleYear) && scheduleYear >= 2020 && scheduleYear <= 2050
        ? scheduleYear
        : defaultYear;
    const resolvedMonth = presentationDate
      ? Number(presentationDate.slice(5, 7))
      : proposedMonth
        ? Number(proposedMonth)
        : null;
    try {
      await onSave({
        id: editingSession?.id,
        scheduleYear: resolvedYear,
        presentationDate: presentationDate || null,
        proposedMonth: resolvedMonth,
        realDate: realDate || null,
        staffId: selectedStaffId === 'custom' ? null : Number(selectedStaffId),
        presenterName: presenterName.trim(),
        cmeTitle: cmeTitle.trim(),
        notes: notes.trim(),
        status: realDate ? 'completed' : status,
      });
      showToast(editingSession ? 'CME session updated ✓' : 'CME session added ✓');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save CME session');
    }
  };

  const handleDelete = async () => {
    if (!editingSession) return;
    try {
      await onDelete(editingSession.id);
      showToast('CME session deleted ✓');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete CME session');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editingSession ? 'Edit CME Session' : 'Add CME Session'}
      description="Schedule or update a CME presentation in the department timetable"
      maxWidth="md"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <div className="rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5]/70 p-3.5 space-y-3">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#0F766E]">
            Schedule & Actual Presentation Date
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="cme-proposed-date"
                className="block text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#57534E] mb-1"
              >
                Proposed Date
              </label>
              <input
                id="cme-proposed-date"
                type="date"
                value={presentationDate}
                onChange={(e) => handleProposedDateChange(e.target.value)}
                className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] outline-none focus:border-[#0F766E]"
              />
            </div>

            <div>
              <label
                htmlFor="cme-proposed-month"
                className="block text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#57534E] mb-1"
              >
                Proposed Month
              </label>
              <select
                id="cme-proposed-month"
                value={proposedMonth}
                disabled={Boolean(presentationDate)}
                onChange={(e) => setProposedMonth(e.target.value)}
                className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] outline-none focus:border-[#0F766E] disabled:opacity-60"
              >
                <option value="">Month TBD</option>
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                  <option key={m} value={String(m)}>
                    {formatMonthLong(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="cme-real-date"
                  className="text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#57534E]"
                >
                  Real Date (Actual Presented)
                </label>
                <button
                  type="button"
                  onClick={() => handleRealDateChange(getTodayMalaysiaIso())}
                  className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] px-2 py-0.5 text-[10px] font-extrabold text-[#065F46] hover:bg-[#D1FAE5] cursor-pointer"
                >
                  <CalendarCheck className="h-2.5 w-2.5" />
                  <span>Today</span>
                </button>
              </div>
              <input
                id="cme-real-date"
                type="date"
                value={realDate}
                onChange={(e) => handleRealDateChange(e.target.value)}
                className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] outline-none focus:border-[#0F766E]"
              />
            </div>

            <div>
              <label
                htmlFor="cme-schedule-year"
                className="block text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#57534E] mb-1"
              >
                Schedule Year
              </label>
              <input
                id="cme-schedule-year"
                type="number"
                min={2020}
                max={2050}
                required
                value={scheduleYear}
                onChange={(e) => setScheduleYear(Number(e.target.value))}
                className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] outline-none focus:border-[#0F766E]"
              />
            </div>
          </div>

          <p className="text-[10.5px] font-medium text-[#78716C]">
            Leave Real Date blank while pending — missed proposed dates stay Upcoming and carry
            forward to next year until presented.
          </p>

          <div>
            <label
              htmlFor="cme-status"
              className="block text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#57534E] mb-1"
            >
              Status
            </label>
            <select
              id="cme-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as CmeSessionStatus)}
              className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] outline-none focus:border-[#0F766E]"
            >
              <option value="scheduled">Upcoming / Scheduled</option>
              <option value="completed">Presented / Completed</option>
              <option value="postponed">Postponed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </div>

        <div className="rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5]/70 p-3.5 space-y-3">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#0F766E]">
            Presenter & Topic Details
          </div>

          <div>
            <label
              htmlFor="cme-staff-select"
              className="block text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#57534E] mb-1"
            >
              Staff Presenter (Optional)
            </label>
            <select
              id="cme-staff-select"
              value={selectedStaffId}
              onChange={(e) => handleStaffSelect(e.target.value)}
              className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] outline-none focus:border-[#0F766E]"
            >
              <option value="custom">Custom / Guest Speaker</option>
              {staffOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.staffCode || s.rosterName})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="cme-presenter-name"
              className="block text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#57534E] mb-1"
            >
              Presenter Name
            </label>
            <input
              id="cme-presenter-name"
              type="text"
              required
              maxLength={150}
              value={presenterName}
              onChange={(e) => setPresenterName(e.target.value)}
              placeholder="e.g. Dr. Muhammad Adi Putera"
              className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] outline-none focus:border-[#0F766E]"
            />
          </div>

          <div>
            <label
              htmlFor="cme-title-input"
              className="block text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#57534E] mb-1"
            >
              CME Title / Topic
            </label>
            <input
              id="cme-title-input"
              type="text"
              maxLength={300}
              value={cmeTitle}
              onChange={(e) => setCmeTitle(e.target.value)}
              placeholder="e.g. Acute Stroke Thrombolysis Updates"
              className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] outline-none focus:border-[#0F766E]"
            />
          </div>

          <div>
            <label
              htmlFor="cme-notes-input"
              className="block text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#57534E] mb-1"
            >
              Notes / Venue
            </label>
            <textarea
              id="cme-notes-input"
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional venue, time, or remarks..."
              className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-medium text-[#18181B] outline-none focus:border-[#0F766E]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {editingSession ? (
            confirmingDelete ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={isDeleting || isSaving}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-full bg-rose-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                >
                  {isDeleting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  <span>Confirm Delete</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  disabled={isDeleting}
                  className="min-h-[40px] rounded-full border border-[#E7E5E4] bg-white px-3 py-2 text-xs font-extrabold text-[#57534E] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                disabled={isDeleting || isSaving}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-extrabold text-rose-700 hover:bg-rose-100 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete</span>
              </button>
            )
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-full border border-[#E7E5E4] bg-white px-4 py-2 text-xs font-extrabold text-[#57534E] hover:text-[#18181B] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || !presenterName.trim()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white hover:bg-[#115E59] cursor-pointer disabled:opacity-50"
            >
              {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{editingSession ? 'Save Changes' : 'Add Session'}</span>
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
