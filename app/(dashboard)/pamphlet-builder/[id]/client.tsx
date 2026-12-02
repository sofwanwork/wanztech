'use client';

import React, { useState, useTransition, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Pamphlet,
  PamphletPageItem,
  PamphletTheme,
  PamphletActionButton,
  PamphletOrientation,
} from '@/lib/types/pamphlets';
import { PAMPHLET_THEMES } from '@/lib/pamphlets/themes';
import {
  cleanPamphletSlug,
  isValidPamphletSlug,
  getSamplePamphlet,
  getSampleLandscapePamphlet,
} from '@/lib/pamphlets/utils';
import {
  isPdfFile,
  isSupportedPamphletFile,
  renderPdfFileToPageImages,
  MAX_PDF_PAGES,
} from '@/lib/pamphlets/pdf-import';
import { updatePamphletAction } from '@/actions/pamphlets';
import { PamphletViewer } from '@/components/pamphlet/viewer';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ChevronLeft,
  Save,
  ExternalLink,
  BookOpen,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Upload,
  Sparkles,
  Layers,
  Smartphone,
  Monitor,
  Calendar,
  MapPin,
  FileText,
  Palette,
  Link as LinkIcon,
  MessageCircle,
  QrCode,
  Award,
  Loader2,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';
import { createClient } from '@/utils/supabase/client';

interface PamphletBuilderClientProps {
  initialPamphlet: Pamphlet;
}

export function PamphletBuilderClient({
  initialPamphlet,
}: PamphletBuilderClientProps) {
  const [pamphlet, setPamphlet] = useState<Pamphlet>(initialPamphlet);
  const [isSaving, startSaveTransition] = useTransition();
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    label: string;
    percent: number;
  } | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [isPreviewExpanded, setIsPreviewExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<'pages' | 'details' | 'appearance'>('pages');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  // Save changes to database
  const handleSave = () => {
    if (!pamphlet.title.trim()) {
      toast.error('Please enter program book title.');
      return;
    }
    if (!isValidPamphletSlug(pamphlet.slug)) {
      toast.error('Invalid slug. Please use 3-60 alphanumeric characters and hyphens (-).');
      return;
    }

    startSaveTransition(async () => {
      const res = await updatePamphletAction(pamphlet.id, {
        title: pamphlet.title,
        slug: pamphlet.slug,
        description: pamphlet.description,
        eventDate: pamphlet.eventDate,
        location: pamphlet.location,
        coverImage: pamphlet.coverImage,
        pdfUrl: pamphlet.pdfUrl,
        theme: pamphlet.theme,
        displayMode: pamphlet.displayMode,
        pages: pamphlet.pages,
        actionButtons: pamphlet.actionButtons,
      });

      if (res.success) {
        toast.success('Changes saved successfully!');
        router.refresh();
      } else {
        toast.error(res.error || 'Failed to save changes.');
      }
    });
  };

  // Helper to upload a File or rendered Blob to Supabase Storage (with Data URL fallback)
  const uploadAssetToStorage = async (
    supabase: ReturnType<typeof createClient>,
    userId: string | undefined,
    data: Blob,
    fileExt: string,
    contentType?: string,
    allowDataUrlFallback: boolean = true
  ): Promise<string> => {
    if (userId) {
      const safeExt = fileExt.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'webp';
      const filePath = `${userId}/pamphlet_${pamphlet.id}_${uuidv4()}.${safeExt}`;

      const { error: uploadError } = await supabase.storage
        .from('certificate_backgrounds')
        .upload(filePath, data, {
          cacheControl: '3600',
          upsert: true,
          ...(contentType ? { contentType } : {}),
        });

      if (!uploadError) {
        const {
          data: { publicUrl },
        } = supabase.storage.from('certificate_backgrounds').getPublicUrl(filePath);
        return publicUrl;
      }

      console.warn('Pamphlet asset storage upload failed:', uploadError.message);
    }

    if (!allowDataUrlFallback) {
      return '';
    }

    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = (event) => resolve((event.target?.result as string) || '');
      reader.readAsDataURL(data);
    });
  };

  // Process uploaded PDF documents and/or raster image files into pamphlet pages
  const processSelectedFiles = async (rawFiles: FileList | File[]) => {
    const allFiles = Array.from(rawFiles);
    if (allFiles.length === 0) return;

    const supportedFiles = allFiles.filter((file) => isSupportedPamphletFile(file));
    const skippedCount = allFiles.length - supportedFiles.length;

    if (supportedFiles.length === 0) {
      toast.error('Please upload a PDF (.pdf) or image files (PNG, JPG, WebP).');
      return;
    }

    if (skippedCount > 0) {
      toast.info(`Skipped ${skippedCount} unsupported file(s). Only PDF, PNG, JPG, and WebP are supported.`);
    }

    const hasPdf = supportedFiles.some((file) => isPdfFile(file));
    setIsUploading(true);
    setUploadProgress({
      label: hasPdf ? 'Preparing PDF document...' : `Uploading ${supportedFiles.length} image(s)...`,
      percent: 5,
    });
    const toastId = toast.loading(
      hasPdf ? 'Reading PDF pages for 3D Flipbook...' : `Uploading ${supportedFiles.length} page image(s)...`
    );

    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      const newPages: PamphletPageItem[] = [];
      let resolvedPdfUrl = '';
      const pdfWarnings: string[] = [];
      const failedErrors: string[] = [];

      for (let fileIdx = 0; fileIdx < supportedFiles.length; fileIdx++) {
        const file = supportedFiles[fileIdx];

        if (isPdfFile(file)) {
          try {
            const pdfResult = await renderPdfFileToPageImages(file, {
              maxPages: MAX_PDF_PAGES,
              onProgress: ({ stage, currentPage, totalPages }) => {
                if (stage === 'loading') {
                  const label = `Opening "${file.name}"...`;
                  setUploadProgress({ label, percent: 8 });
                  toast.loading(label, { id: toastId });
                } else {
                  const pct = totalPages > 0 ? Math.round((currentPage / totalPages) * 50) : 15;
                  const label = `Converting PDF page ${currentPage} of ${totalPages}...`;
                  setUploadProgress({ label, percent: pct });
                  toast.loading(label, { id: toastId });
                }
              },
            });

            if (pdfResult.truncated) {
              pdfWarnings.push(
                `"${file.name}" has ${pdfResult.totalPdfPages} pages — imported the first ${MAX_PDF_PAGES} pages.`
              );
            }

            // Upload each rendered PDF page image sequentially with clear progress feedback
            for (let pIdx = 0; pIdx < pdfResult.pages.length; pIdx++) {
              const rendered = pdfResult.pages[pIdx];
              const pct =
                50 + Math.round(((pIdx + 1) / Math.max(1, pdfResult.pages.length)) * 45);
              const label = `Uploading PDF page ${pIdx + 1} of ${pdfResult.pages.length}...`;
              setUploadProgress({ label, percent: pct });
              toast.loading(label, { id: toastId });

              const imageUrl = await uploadAssetToStorage(
                supabase,
                user?.id,
                rendered.blob,
                rendered.fileExt,
                rendered.mimeType,
                true
              );

              if (!imageUrl) continue;

              const existingCount = (pamphlet.pages || []).length + newPages.length;
              newPages.push({
                id: uuidv4(),
                pageNumber: existingCount + 1,
                title: `Page ${existingCount + 1}`,
                imageUrl,
                aspectRatio: rendered.aspectRatio,
                orientation: rendered.orientation,
              });
            }

            // Best-effort: save the original PDF file to storage so the viewer "Download PDF" button works automatically
            if (!resolvedPdfUrl && user?.id) {
              try {
                setUploadProgress({ label: 'Linking original PDF for download...', percent: 97 });
                const uploadedPdfUrl = await uploadAssetToStorage(
                  supabase,
                  user.id,
                  file,
                  'pdf',
                  'application/pdf',
                  false
                );
                if (uploadedPdfUrl) {
                  resolvedPdfUrl = uploadedPdfUrl;
                } else {
                  pdfWarnings.push(
                    `Pages imported, but original "${file.name}" could not be stored automatically. Paste a PDF link in the Details tab to enable Download PDF.`
                  );
                }
              } catch {
                pdfWarnings.push(
                  `Pages imported, but original "${file.name}" could not be stored automatically. Paste a PDF link in the Details tab to enable Download PDF.`
                );
              }
            }
          } catch (pdfErr) {
            failedErrors.push(
              pdfErr instanceof Error ? pdfErr.message : `Failed to process "${file.name}".`
            );
          }
        } else {
          // Standard raster image upload (PNG, JPG, WebP)
          const pct = Math.round(((fileIdx + 1) / supportedFiles.length) * 95);
          const label = `Uploading image ${fileIdx + 1} of ${supportedFiles.length}...`;
          setUploadProgress({ label, percent: pct });
          toast.loading(label, { id: toastId });

          const fileExt = file.name.split('.').pop() || 'png';
          const imageUrl = await uploadAssetToStorage(
            supabase,
            user?.id,
            file,
            fileExt,
            file.type || undefined,
            true
          );

          if (!imageUrl) continue;

          // Auto-detect image aspect ratio (width/height) and orientation
          let pageOrientation: PamphletOrientation = 'portrait';
          let pageRatio = 0.707;
          try {
            const img = new Image();
            img.src = imageUrl;
            await new Promise<void>((resolve) => {
              img.onload = () => resolve();
              img.onerror = () => resolve();
            });
            if (img.naturalWidth && img.naturalHeight) {
              pageRatio = +(img.naturalWidth / img.naturalHeight).toFixed(3);
              pageOrientation = pageRatio > 1.05 ? 'landscape' : 'portrait';
            }
          } catch {
            // fallback gracefully
          }

          const existingCount = (pamphlet.pages || []).length + newPages.length;
          newPages.push({
            id: uuidv4(),
            pageNumber: existingCount + 1,
            title: `Page ${existingCount + 1}`,
            imageUrl,
            aspectRatio: pageRatio,
            orientation: pageOrientation,
          });
        }
      }

      if (newPages.length > 0) {
        setPamphlet((prev) => {
          const wasEmpty = !prev.pages || prev.pages.length === 0;
          const updatedPages = [...(prev.pages || []), ...newPages];
          const coverImage = prev.coverImage || updatedPages[0]?.imageUrl || '';
          const orientation = wasEmpty
            ? newPages[0]?.orientation || prev.orientation || 'portrait'
            : prev.orientation || newPages[0]?.orientation || 'portrait';
          const pdfUrl = resolvedPdfUrl || prev.pdfUrl;
          return { ...prev, pages: updatedPages, coverImage, orientation, pdfUrl };
        });

        setUploadProgress({ label: 'Done!', percent: 100 });
        toast.success(
          hasPdf
            ? `${newPages.length} page(s) imported into 3D Flipbook! Remember to click Save.`
            : `${newPages.length} page(s) uploaded successfully!`,
          { id: toastId }
        );

        pdfWarnings.forEach((msg) => toast.info(msg));
        failedErrors.forEach((msg) => toast.error(msg));
      } else {
        toast.error(
          failedErrors[0] || 'Failed to import pages. Please check the file and try again.',
          { id: toastId }
        );
      }
    } catch (err) {
      console.error('File upload error:', err);
      toast.error(
        err instanceof Error ? err.message : 'Failed to upload files. Please try again.',
        { id: toastId }
      );
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFilesUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    await processSelectedFiles(e.target.files);
  };

  const handleDropFiles = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFiles(false);
    if (isUploading) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processSelectedFiles(e.dataTransfer.files);
    }
  };

  // Reorder page up
  const movePageUp = (index: number) => {
    if (index <= 0) return;
    setPamphlet((prev) => {
      const copy = [...prev.pages];
      const temp = copy[index - 1];
      copy[index - 1] = copy[index];
      copy[index] = temp;
      // Re-index page numbers
      const reindexed = copy.map((p, i) => ({ ...p, pageNumber: i + 1 }));
      return { ...prev, pages: reindexed };
    });
  };

  // Reorder page down
  const movePageDown = (index: number) => {
    if (index >= pamphlet.pages.length - 1) return;
    setPamphlet((prev) => {
      const copy = [...prev.pages];
      const temp = copy[index + 1];
      copy[index + 1] = copy[index];
      copy[index] = temp;
      // Re-index page numbers
      const reindexed = copy.map((p, i) => ({ ...p, pageNumber: i + 1 }));
      return { ...prev, pages: reindexed };
    });
  };

  // Delete page
  const deletePage = (id: string) => {
    setPamphlet((prev) => {
      const filtered = prev.pages.filter((p) => p.id !== id);
      const reindexed = filtered.map((p, i) => ({ ...p, pageNumber: i + 1 }));
      return { ...prev, pages: reindexed };
    });
    toast.info('Page deleted.');
  };

  // Update page title / bookmark
  const updatePageTitle = (id: string, title: string) => {
    setPamphlet((prev) => ({
      ...prev,
      pages: prev.pages.map((p) => (p.id === id ? { ...p, title } : p)),
    }));
  };

  // Load sample demo pages (Portrait)
  const handleLoadDemoPages = () => {
    const demo = getSamplePamphlet();
    setPamphlet((prev) => ({
      ...prev,
      orientation: 'portrait',
      pages: demo.pages,
      coverImage: demo.coverImage,
      actionButtons: demo.actionButtons,
    }));
    toast.success('Sample Portrait pages loaded into editor!');
  };

  // Load sample demo pages (Landscape)
  const handleLoadLandscapeDemoPages = () => {
    const demo = getSampleLandscapePamphlet();
    setPamphlet((prev) => ({
      ...prev,
      orientation: 'landscape',
      pages: demo.pages,
      coverImage: demo.coverImage,
      actionButtons: demo.actionButtons,
    }));
    toast.success('Sample Landscape pages loaded into editor!');
  };

  // Switch booklet orientation between portrait and landscape
  const handleOrientationChange = (newOrientation: PamphletOrientation) => {
    setPamphlet((prev) => ({
      ...prev,
      orientation: newOrientation,
      pages: (prev.pages || []).map((p) => ({
        ...p,
        orientation: newOrientation,
      })),
    }));
    toast.info(
      `Orientation switched to ${newOrientation === 'landscape' ? 'Landscape (Horizontal)' : 'Portrait (Vertical)'}`
    );
  };

  // Add Action Button
  const handleAddActionButton = (type: 'checkin' | 'cert' | 'whatsapp' | 'primary') => {
    const defaultLabels = {
      checkin: 'Attendance Check-In',
      cert: 'Redeem E-Certificate',
      whatsapp: 'WhatsApp Organizer',
      primary: 'More Info',
    };

    const newBtn: PamphletActionButton = {
      id: uuidv4(),
      label: defaultLabels[type] || 'New Button',
      url: type === 'whatsapp' ? 'https://wa.me/60123456789' : '#',
      type,
    };

    setPamphlet((prev) => ({
      ...prev,
      actionButtons: [...(prev.actionButtons || []), newBtn],
    }));
  };

  // Remove Action Button
  const handleRemoveActionButton = (id: string) => {
    setPamphlet((prev) => ({
      ...prev,
      actionButtons: (prev.actionButtons || []).filter((b) => b.id !== id),
    }));
  };

  // Update Action Button
  const handleUpdateActionButton = (id: string, updates: Partial<PamphletActionButton>) => {
    setPamphlet((prev) => ({
      ...prev,
      actionButtons: (prev.actionButtons || []).map((b) =>
        b.id === id ? { ...b, ...updates } : b
      ),
    }));
  };

  return (
    <div className="flex flex-col h-[calc(100dvh-64px)] md:h-full overflow-hidden bg-slate-50">
      {/* Top Action Header */}
      <header className="h-16 bg-white border-b border-slate-200 px-4 md:px-6 flex items-center justify-between gap-3 shrink-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <Button asChild variant="ghost" size="icon" className="h-9 w-9 rounded-md text-slate-600 hover:text-slate-900">
            <Link href="/pamphlets">
              <ChevronLeft className="h-5 w-5" />
            </Link>
          </Button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-violet-900 shrink-0" />
              <h1 className="text-base font-bold text-slate-900 truncate">
                {pamphlet.title || 'Untitled Program Book'}
              </h1>
            </div>
            <p className="text-xs text-slate-500 truncate font-mono">
              /p/{pamphlet.slug}
            </p>
          </div>
        </div>

        {/* Header Right Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Preview Device Toggle */}
          <div className="hidden sm:flex items-center h-9 bg-slate-100 p-1 rounded-md border border-slate-200">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPreviewDevice('desktop')}
              className={`h-7 px-2.5 rounded text-xs gap-1.5 ${
                previewDevice === 'desktop' ? 'bg-white shadow-2xs font-semibold text-violet-900' : 'text-slate-500'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              <span>Desktop</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPreviewDevice('mobile')}
              className={`h-7 px-2.5 rounded text-xs gap-1.5 ${
                previewDevice === 'mobile' ? 'bg-white shadow-2xs font-semibold text-violet-900' : 'text-slate-500'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Mobile</span>
            </Button>
          </div>

          {/* Expand / Minimize Preview Toggle */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsPreviewExpanded((prev) => !prev)}
            className={`hidden md:inline-flex h-9 px-3 rounded-md text-xs font-medium gap-1.5 border-slate-200 ${
              isPreviewExpanded
                ? 'bg-violet-50 text-violet-900 font-semibold border-violet-200 hover:bg-violet-100/70'
                : 'text-slate-700 hover:text-slate-900'
            }`}
            title={isPreviewExpanded ? 'Return to split view' : 'Expand preview to fullscreen'}
          >
            {isPreviewExpanded ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Collapse</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Fullscreen</span>
              </>
            )}
          </Button>

          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-9 px-3 rounded-md text-xs font-medium gap-1.5 border-slate-200 text-slate-700 hover:text-slate-900"
          >
            <Link href={`/p/${pamphlet.slug}`} target="_blank">
              <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
              <span className="hidden sm:inline">Public View</span>
            </Link>
          </Button>

          <Button
            onClick={handleSave}
            disabled={isSaving}
            size="sm"
            className="h-9 px-3.5 rounded-md text-xs font-semibold gap-1.5 bg-violet-900 hover:bg-violet-950 text-white shadow-xs"
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>{isSaving ? 'Saving...' : 'Save'}</span>
          </Button>
        </div>
      </header>

      {/* Main Builder Body (Split Left: Controls, Right: Live Interactive Preview) */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Side: Configuration Panel */}
        <div
          className={cn(
            'w-full lg:w-[480px] xl:w-[520px] bg-white border-r border-slate-200 flex flex-col shrink-0 overflow-y-auto transition-all duration-300',
            isPreviewExpanded && 'hidden'
          )}
        >
          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as 'pages' | 'details' | 'appearance')}
            className="w-full flex-1 flex flex-col"
          >
            <div className="px-4 pt-3 pb-3 border-b border-slate-200 bg-slate-50/70 sticky top-0 z-10">
              <TabsList className="grid grid-cols-3 w-full h-10 rounded-md bg-slate-200/70 p-1">
                <TabsTrigger value="pages" className="h-full text-xs font-semibold rounded gap-1.5 py-0 flex items-center justify-center">
                  <Layers className="h-3.5 w-3.5" />
                  <span>Pages ({pamphlet.pages?.length || 0})</span>
                </TabsTrigger>
                <TabsTrigger value="details" className="h-full text-xs font-semibold rounded gap-1.5 py-0 flex items-center justify-center">
                  <FileText className="h-3.5 w-3.5" />
                  <span>Details</span>
                </TabsTrigger>
                <TabsTrigger value="appearance" className="h-full text-xs font-semibold rounded gap-1.5 py-0 flex items-center justify-center">
                  <Palette className="h-3.5 w-3.5" />
                  <span>Style &amp; Buttons</span>
                </TabsTrigger>
              </TabsList>
            </div>

            {/* TAB 1: PAGES MANAGER */}
            <TabsContent value="pages" className="p-4 space-y-4 flex-1 m-0">
              {/* Upload Actions Banner (Supports PDF & Images + Drag-and-Drop) */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isUploading) setIsDraggingFiles(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(false);
                }}
                onDrop={handleDropFiles}
                className={cn(
                  'p-4 rounded-lg border border-dashed flex flex-col items-center justify-center text-center gap-3 transition-colors',
                  isDraggingFiles
                    ? 'border-violet-900 bg-violet-100/70'
                    : 'border-violet-300 bg-violet-50/50'
                )}
              >
                <div className="h-10 w-10 rounded-md bg-white border border-slate-200 text-violet-900 flex items-center justify-center">
                  <Upload className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Upload Pages (PDF or Images)
                  </h4>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Drop a <strong>PDF file</strong> to auto-split into 3D Flipbook pages, or select multiple images (PNG, JPG, WebP).
                  </p>
                </div>

                {isUploading && uploadProgress && (
                  <div className="w-full max-w-xs space-y-1.5">
                    <div className="h-1.5 w-full rounded-full bg-violet-200/80 overflow-hidden">
                      <div
                        className="h-full bg-violet-900 transition-all duration-200 rounded-full"
                        style={{
                          width: `${Math.max(6, Math.min(100, uploadProgress.percent))}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] font-medium text-violet-900 truncate">
                      {uploadProgress.label}
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="application/pdf,.pdf,image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={handleFilesUpload}
                    disabled={isUploading}
                  />
                  <Button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploading}
                    size="sm"
                    className="gap-2 font-semibold bg-violet-900 hover:bg-violet-950 text-white rounded-md shadow-xs"
                  >
                    {isUploading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    <span>{isUploading ? 'Processing...' : 'Choose PDF / Images'}</span>
                  </Button>

                  {(!pamphlet.pages || pamphlet.pages.length === 0) && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleLoadDemoPages}
                        size="sm"
                        className="gap-1.5 text-xs rounded-md border-slate-200"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                        <span>Sample Portrait</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleLoadLandscapeDemoPages}
                        size="sm"
                        className="gap-1.5 text-xs rounded-md border-slate-200"
                      >
                        <Monitor className="w-3.5 h-3.5 text-blue-500" />
                        <span>Sample Landscape</span>
                      </Button>
                    </>
                  )}
                </div>

                <p className="text-[11px] text-slate-500">
                  PDF up to 30MB &amp; {MAX_PDF_PAGES} pages &bull; Auto-detects Portrait / Landscape
                </p>
              </div>

              {/* Orientation Selector Card */}
              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <span>Program Book Orientation</span>
                  </Label>
                  <span className="text-[11px] font-semibold text-violet-900 px-2 py-0.5 rounded bg-violet-100/80 border border-violet-200">
                    {pamphlet.orientation === 'landscape' ? 'Landscape (Horizontal)' : 'Portrait (Vertical)'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleOrientationChange('portrait')}
                    className={cn(
                      'flex items-center justify-center gap-1.5 py-2 px-3 rounded-md border text-xs font-semibold transition-colors',
                      pamphlet.orientation !== 'landscape'
                        ? 'border-violet-900 bg-violet-900 text-white shadow-xs font-semibold'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    )}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Portrait (Vertical)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOrientationChange('landscape')}
                    className={cn(
                      'flex items-center justify-center gap-1.5 py-2 px-3 rounded-md border text-xs font-semibold transition-colors',
                      pamphlet.orientation === 'landscape'
                        ? 'border-violet-900 bg-violet-900 text-white shadow-xs font-semibold'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    )}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>Landscape (Horizontal)</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 leading-normal">
                  The system smartly optimizes 3D Flipbook geometry and slide dimensions according to your book orientation.
                </p>
              </div>

              {/* Pages List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Page Order
                  </Label>
                  <span className="text-xs text-slate-500">
                    {pamphlet.pages?.length || 0} pages
                  </span>
                </div>

                {(!pamphlet.pages || pamphlet.pages.length === 0) ? (
                  <div className="p-8 text-center border border-slate-200 rounded-lg bg-slate-50/70 text-slate-500 text-xs">
                    No pages yet. Upload a PDF or images, or click a sample template above.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {pamphlet.pages.map((page, idx) => (
                      <div
                        key={page.id}
                        className="flex items-center gap-3 p-2.5 rounded-md border border-slate-200 bg-white hover:border-violet-300 transition-colors shadow-2xs group"
                      >
                        {/* Page Number & Thumbnail */}
                        <div
                          className={cn(
                            'relative rounded-lg overflow-hidden border border-gray-200 bg-slate-900 shrink-0 transition-all',
                            pamphlet.orientation === 'landscape'
                              ? 'w-16 aspect-[1.414/1]'
                              : 'w-12 aspect-[1/1.414]'
                          )}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={page.imageUrl}
                            alt={page.title || `Page ${page.pageNumber}`}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute bottom-0 inset-x-0 bg-black/70 text-white text-[9px] font-bold text-center py-0.5">
                            {idx + 1}
                          </div>
                        </div>

                        {/* Title input */}
                        <div className="flex-1 min-w-0">
                          <Input
                            value={page.title || ''}
                            onChange={(e) => updatePageTitle(page.id, e.target.value)}
                            placeholder={`Page ${idx + 1}`}
                            className="h-8 text-xs font-medium"
                          />
                        </div>

                        {/* Move Up / Down / Delete Buttons */}
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            disabled={idx === 0}
                            onClick={() => movePageUp(idx)}
                            className="h-7 w-7 rounded-lg text-gray-500 hover:text-gray-900"
                            title="Move Up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            disabled={idx === pamphlet.pages.length - 1}
                            onClick={() => movePageDown(idx)}
                            className="h-7 w-7 rounded-lg text-gray-500 hover:text-gray-900"
                            title="Move Down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => deletePage(page.id)}
                            className="h-7 w-7 rounded-lg text-red-500 hover:text-red-700 hover:bg-red-50"
                            title="Delete Page"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </TabsContent>

            {/* TAB 2: EVENT DETAILS */}
            <TabsContent value="details" className="p-4 space-y-4 flex-1 m-0">
              <div className="space-y-1.5">
                <Label htmlFor="edit-title" className="text-xs font-semibold">
                  Program Book / Event Title <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="edit-title"
                  value={pamphlet.title}
                  onChange={(e) => setPamphlet({ ...pamphlet, title: e.target.value })}
                  placeholder="Example: Annual Excellence Awards 2026"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-slug" className="text-xs font-semibold">
                  Short URL Link <span className="text-destructive">*</span>
                </Label>
                <div className="flex items-center rounded-md border border-input bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
                  <span className="shrink-0 text-xs font-mono opacity-60">klikform.com/p/</span>
                  <input
                    id="edit-slug"
                    className="w-full bg-transparent pl-1 font-mono text-sm text-foreground focus:outline-none"
                    value={pamphlet.slug}
                    onChange={(e) =>
                      setPamphlet({ ...pamphlet, slug: cleanPamphletSlug(e.target.value) })
                    }
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-desc" className="text-xs font-semibold">
                  Short Description
                </Label>
                <Textarea
                  id="edit-desc"
                  rows={3}
                  value={pamphlet.description || ''}
                  onChange={(e) => setPamphlet({ ...pamphlet, description: e.target.value })}
                  placeholder="Official digital program book for..."
                  className="text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-date" className="text-xs font-semibold flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
                    <span>Event Date</span>
                  </Label>
                  <Input
                    id="edit-date"
                    value={pamphlet.eventDate || ''}
                    onChange={(e) => setPamphlet({ ...pamphlet, eventDate: e.target.value })}
                    placeholder="24 October 2026"
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="edit-loc" className="text-xs font-semibold flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-muted-foreground" />
                    <span>Venue / Location</span>
                  </Label>
                  <Input
                    id="edit-loc"
                    value={pamphlet.location || ''}
                    onChange={(e) => setPamphlet({ ...pamphlet, location: e.target.value })}
                    placeholder="Grand Ballroom"
                    className="text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5 pt-2 border-t">
                <Label htmlFor="edit-pdf" className="text-xs font-semibold flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-primary" />
                  <span>Original PDF File Link (Optional)</span>
                </Label>
                <Input
                  id="edit-pdf"
                  value={pamphlet.pdfUrl || ''}
                  onChange={(e) => setPamphlet({ ...pamphlet, pdfUrl: e.target.value })}
                  placeholder="https://drive.google.com/... or direct PDF link"
                  className="text-xs font-mono"
                />
                <p className="text-[11px] text-muted-foreground">
                  Automatically filled when you upload a PDF in the Pages tab, or paste a link to show a &ldquo;Download PDF&rdquo; button in the viewer toolbar.
                </p>
              </div>
            </TabsContent>

            {/* TAB 3: APPEARANCE & ACTIONS */}
            <TabsContent value="appearance" className="p-4 space-y-5 flex-1 m-0">
              {/* Display Mode Selection */}
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Default Display Mode (Viewer Mode)
                </Label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setPamphlet({ ...pamphlet, displayMode: 'flipbook' })}
                    className={`p-3 rounded-md border text-xs font-medium flex flex-col items-center gap-1.5 transition-colors ${
                      pamphlet.displayMode === 'flipbook'
                        ? 'border-violet-900 bg-violet-50/70 text-violet-950 font-semibold shadow-2xs'
                        : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <BookOpen className="w-5 h-5" />
                    <span>3D Flipbook</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPamphlet({ ...pamphlet, displayMode: 'slide' })}
                    className={`p-3 rounded-md border text-xs font-medium flex flex-col items-center gap-1.5 transition-colors ${
                      pamphlet.displayMode === 'slide'
                        ? 'border-violet-900 bg-violet-50/70 text-violet-950 font-semibold shadow-2xs'
                        : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <Layers className="w-5 h-5" />
                    <span>Touch Slider</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPamphlet({ ...pamphlet, displayMode: 'vertical' })}
                    className={`p-3 rounded-md border text-xs font-medium flex flex-col items-center gap-1.5 transition-colors ${
                      pamphlet.displayMode === 'vertical'
                        ? 'border-violet-900 bg-violet-50/70 text-violet-950 font-semibold shadow-2xs'
                        : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <Calendar className="w-5 h-5" />
                    <span>Vertical Scroll</span>
                  </button>
                </div>
              </div>

              {/* Theme Selector */}
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Backdrop Theme
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(PAMPHLET_THEMES) as PamphletTheme[]).map((themeKey) => {
                    const t = PAMPHLET_THEMES[themeKey];
                    const isSelected = pamphlet.theme === themeKey;
                    return (
                      <button
                        key={themeKey}
                        type="button"
                        onClick={() => setPamphlet({ ...pamphlet, theme: themeKey })}
                        className={`p-3 rounded-md border text-left flex items-start gap-2.5 transition-colors ${
                          isSelected
                            ? 'border-violet-900 bg-violet-50/70 ring-1 ring-violet-900/20 shadow-2xs'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className="h-5 w-5 rounded-full border border-slate-400 shrink-0 mt-0.5"
                          style={{ backgroundColor: t.accentColor }}
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900">{t.name}</p>
                          <p className="text-[10px] text-slate-500 line-clamp-1">
                            {t.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Action Buttons in Viewer */}
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <div>
                    <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Event Action Buttons
                    </Label>
                    <p className="text-[11px] text-slate-500">
                      Quick action links in the top viewer bar (e.g., Check-In, E-Cert, WhatsApp).
                    </p>
                  </div>
                </div>

                {/* Add Action Buttons Toolbar */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleAddActionButton('checkin')}
                    className="text-xs gap-1.5 h-7 rounded-md border-slate-200"
                  >
                    <QrCode className="w-3.5 h-3.5 text-violet-900" />
                    <span>+ Form Check-In</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleAddActionButton('cert')}
                    className="text-xs gap-1.5 h-7 rounded-md border-slate-200"
                  >
                    <Award className="w-3.5 h-3.5 text-amber-500" />
                    <span>+ Redeem E-Cert</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleAddActionButton('whatsapp')}
                    className="text-xs gap-1.5 h-7 rounded-md border-slate-200"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
                    <span>+ WhatsApp</span>
                  </Button>
                </div>

                {/* List of current action buttons */}
                {pamphlet.actionButtons && pamphlet.actionButtons.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {pamphlet.actionButtons.map((btn) => (
                      <div
                        key={btn.id}
                        className="p-3 rounded-md border border-slate-200 bg-slate-50/70 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-700 capitalize flex items-center gap-1">
                            <LinkIcon className="w-3 h-3 text-violet-900" />
                            {btn.type || 'Link'}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleRemoveActionButton(btn.id)}
                            className="h-6 w-6 text-red-500 hover:text-red-700"
                          >
                            <Trash2 className="w-3 h-3" />
                          </Button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <Input
                            value={btn.label}
                            onChange={(e) =>
                              handleUpdateActionButton(btn.id, { label: e.target.value })
                            }
                            placeholder="Button label"
                            className="h-8 text-xs bg-white rounded-md border-slate-200"
                          />
                          <Input
                            value={btn.url}
                            onChange={(e) =>
                              handleUpdateActionButton(btn.id, { url: e.target.value })
                            }
                            placeholder="https://..."
                            className="h-8 text-xs font-mono bg-white rounded-md border-slate-200"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </div>

        {/* Right Side: Live Interactive Pamphlet Preview */}
        <div
          className={cn(
            'flex flex-1 min-w-0 min-h-0 bg-slate-950 items-center justify-center p-3 sm:p-4 overflow-hidden relative transition-all duration-300',
            !isPreviewExpanded && 'hidden lg:flex'
          )}
        >
          <div
            className={`transition-all duration-300 relative shadow-sm overflow-hidden border border-white/10 ${
              previewDevice === 'mobile'
                ? 'w-[380px] max-w-full h-full max-h-[760px] rounded-[28px] border-[6px] border-slate-800 shadow-2xl ring-1 ring-white/20'
                : 'w-full h-full rounded-lg'
            }`}
          >
            <PamphletViewer
              pamphlet={pamphlet}
              previewMode={true}
              forceMobile={previewDevice === 'mobile'}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
