'use client';

import React from 'react';
import {
  Pamphlet,
  PamphletDisplayMode,
  PamphletTheme,
} from '@/lib/types/pamphlets';
import { PAMPHLET_THEMES, DEFAULT_PAMPHLET_THEME } from '@/lib/pamphlets/themes';
import { playPageTurnSound, getPamphletOrientation } from '@/lib/pamphlets/utils';
import {
  resolveIsTwoPageSpread,
  resolveIsCompactMobileLandscape,
} from '@/lib/pamphlets/flip-geometry';
import { PamphletToolbar } from './toolbar';
import { ThumbnailsStrip } from './thumbnails-strip';
import { FlipbookView, FlipbookViewRef } from './flipbook-view';
import { SliderView } from './slider-view';
import { VerticalView } from './vertical-view';
import { trackPamphletViewAction } from '@/actions/pamphlets';
import { cn } from '@/lib/utils';
import { BookOpen } from 'lucide-react';

interface PamphletViewerProps {
  pamphlet: Pamphlet;
  previewMode?: boolean;
  forceMobile?: boolean;
}

export function PamphletViewer({
  pamphlet,
  previewMode = false,
  forceMobile = false,
}: PamphletViewerProps) {
  const [currentPage, setCurrentPage] = React.useState(1);
  const [displayMode, setDisplayMode] = React.useState<PamphletDisplayMode>(
    pamphlet.displayMode || 'flipbook'
  );
  const [theme, setTheme] = React.useState<PamphletTheme>(
    pamphlet.theme || DEFAULT_PAMPHLET_THEME
  );
  const [viewportSize, setViewportSize] = React.useState<{ width: number; height: number }>({
    width: 1280,
    height: 800,
  });
  const [zoom, setZoom] = React.useState(1);
  const [soundEnabled, setSoundEnabled] = React.useState(false);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [showThumbnails, setShowThumbnails] = React.useState(false);
  const [isAutoSliding, setIsAutoSliding] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const flipbookRef = React.useRef<FlipbookViewRef>(null);

  // Sync theme when pamphlet prop updates (e.g. live preview in builder)
  React.useEffect(() => {
    setTheme(pamphlet.theme || DEFAULT_PAMPHLET_THEME);
  }, [pamphlet.theme]);

  // Turn off auto-sliding when switching away from 'slide' mode
  React.useEffect(() => {
    if (displayMode !== 'slide') {
      setIsAutoSliding(false);
    }
  }, [displayMode]);

  // Sync viewport/container dimensions deterministically after hydration (supports mobile rotate)
  React.useEffect(() => {
    let orientationTimer: ReturnType<typeof setTimeout> | null = null;
    const updateViewport = () => {
      if (forceMobile && containerRef.current) {
        const { clientWidth, clientHeight } = containerRef.current;
        if (clientWidth > 0 && clientHeight > 0) {
          setViewportSize({ width: clientWidth, height: clientHeight });
          return;
        }
      }
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    const handleOrientationChange = () => {
      updateViewport();
      if (orientationTimer) clearTimeout(orientationTimer);
      orientationTimer = setTimeout(updateViewport, 120);
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', handleOrientationChange);
    const ro =
      forceMobile && containerRef.current
        ? new ResizeObserver(() => updateViewport())
        : null;
    if (ro && containerRef.current) {
      ro.observe(containerRef.current);
    }
    return () => {
      if (orientationTimer) clearTimeout(orientationTimer);
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', handleOrientationChange);
      ro?.disconnect();
    };
  }, [forceMobile]);

  const isCompactLandscape = React.useMemo(() => {
    return resolveIsCompactMobileLandscape({
      viewportWidth: viewportSize.width,
      viewportHeight: viewportSize.height,
      forceMobile,
    });
  }, [forceMobile, viewportSize.width, viewportSize.height]);

  const isMobileViewport = forceMobile || viewportSize.width < 1024;
  const isLandscapeViewport = viewportSize.width > viewportSize.height;
  const prevLandscapeViewportRef = React.useRef<boolean | null>(null);

  // Reset zoom cleanly when user rotates phone between portrait and landscape
  React.useEffect(() => {
    if (
      prevLandscapeViewportRef.current !== null &&
      prevLandscapeViewportRef.current !== isLandscapeViewport
    ) {
      setZoom(1);
    }
    prevLandscapeViewportRef.current = isLandscapeViewport;
  }, [isLandscapeViewport]);

  const pages = React.useMemo(() => {
    return Array.isArray(pamphlet.pages) ? pamphlet.pages : [];
  }, [pamphlet.pages]);

  const orientation = React.useMemo(() => {
    return getPamphletOrientation(pamphlet);
  }, [pamphlet]);

  const totalPages = pages.length;

  // Keep currentPage within valid bounds if pages are added/removed live in the builder preview
  React.useEffect(() => {
    if (totalPages > 0 && currentPage > totalPages) {
      setCurrentPage(totalPages);
    } else if (totalPages === 0 && currentPage !== 1) {
      setCurrentPage(1);
    }
  }, [totalPages, currentPage]);

  // Auto-slide slideshow timer (advances every 3.5s with wrap-around)
  React.useEffect(() => {
    if (!isAutoSliding || displayMode !== 'slide' || totalPages <= 1) return;

    const interval = setInterval(() => {
      setCurrentPage((prev) => (prev >= totalPages ? 1 : prev + 1));
      if (soundEnabled) {
        playPageTurnSound();
      }
    }, 3500);

    return () => clearInterval(interval);
  }, [isAutoSliding, displayMode, totalPages, soundEnabled]);

  const isTwoPageSpread = React.useMemo(() => {
    return resolveIsTwoPageSpread({
      totalPages,
      viewportWidth: viewportSize.width,
      viewportHeight: viewportSize.height,
      forceMobile,
    });
  }, [forceMobile, totalPages, viewportSize.width, viewportSize.height]);

  // Track view once on mount if not in builder/preview mode
  React.useEffect(() => {
    if (!previewMode && pamphlet.id) {
      trackPamphletViewAction(pamphlet.id);
    }
  }, [pamphlet.id, previewMode]);

  // Handle page change with optional sound
  const handlePageChange = React.useCallback(
    (nextPage: number, playSound: boolean = true) => {
      if (nextPage === currentPage || nextPage < 1 || nextPage > totalPages) return;
      setCurrentPage(nextPage);
      if (soundEnabled && playSound) {
        playPageTurnSound();
      }
    },
    [currentPage, totalPages, soundEnabled]
  );

  // Spread-aware page change handlers for Desktop 3D Flipbook mode
  const handleNextPage = React.useCallback(() => {
    if (currentPage >= totalPages) return;
    if (displayMode === 'flipbook' && flipbookRef.current) {
      flipbookRef.current.flipNext();
      return;
    }
    handlePageChange(Math.min(totalPages, currentPage + 1));
  }, [currentPage, totalPages, displayMode, handlePageChange]);

  const handlePrevPage = React.useCallback(() => {
    if (currentPage <= 1) return;
    if (displayMode === 'flipbook' && flipbookRef.current) {
      flipbookRef.current.flipPrev();
      return;
    }
    handlePageChange(Math.max(1, currentPage - 1));
  }, [currentPage, displayMode, handlePageChange]);

  // Zoom handlers (snappy 25% steps up to 300% for crisp dense-PDF reading on mobile & desktop)
  const handleZoomIn = React.useCallback(() => {
    setZoom((prev) => Math.min(3, +(prev + 0.25).toFixed(2)));
  }, []);

  const handleZoomOut = React.useCallback(() => {
    const minZoom = isMobileViewport ? 1 : 0.6;
    setZoom((prev) => Math.max(minZoom, +(prev - 0.25).toFixed(2)));
  }, [isMobileViewport]);

  const handleZoomReset = React.useCallback(() => {
    setZoom(1);
  }, []);

  // Fullscreen handlers
  const handleToggleFullscreen = React.useCallback(async () => {
    if (!containerRef.current) return;

    if (!document.fullscreenElement) {
      try {
        await containerRef.current.requestFullscreen();
        setIsFullscreen(true);
      } catch (err) {
        console.warn('Fullscreen request failed:', err);
      }
    } else {
      try {
        await document.exitFullscreen();
        setIsFullscreen(false);
      } catch (err) {
        console.warn('Exit fullscreen failed:', err);
      }
    }
  }, []);

  React.useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  // Keyboard navigation shortcuts
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't trigger if user is typing in an input
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        handleNextPage();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        handlePrevPage();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        handleToggleFullscreen();
      } else if (e.key === 'Escape' && showThumbnails) {
        setShowThumbnails(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    handleNextPage,
    handlePrevPage,
    handleToggleFullscreen,
    showThumbnails,
  ]);

  const themeObj = PAMPHLET_THEMES[theme] || PAMPHLET_THEMES[DEFAULT_PAMPHLET_THEME];

  return (
    <div
      ref={containerRef}
      className={cn(
        'relative w-full overflow-hidden flex flex-col transition-colors duration-500 font-sans',
        previewMode ? 'h-full' : 'h-screen supports-[height:100dvh]:h-[100dvh]',
        themeObj.bgClass
      )}
    >
      {/* Top and Bottom Controls (switches to floating side rails in compact mobile landscape) */}
      <PamphletToolbar
        pamphlet={pamphlet}
        currentPage={currentPage}
        totalPages={totalPages}
        displayMode={displayMode}
        theme={theme}
        zoom={zoom}
        soundEnabled={soundEnabled}
        isFullscreen={isFullscreen}
        showThumbnails={showThumbnails}
        isTwoPageSpread={isTwoPageSpread}
        isCompactLandscape={isCompactLandscape}
        forceMobile={forceMobile}
        onPageChange={handlePageChange}
        onNextPage={handleNextPage}
        onPrevPage={handlePrevPage}
        onDisplayModeChange={setDisplayMode}
        onThemeChange={setTheme}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onZoomReset={handleZoomReset}
        onToggleSound={() => setSoundEnabled((prev) => !prev)}
        onToggleFullscreen={handleToggleFullscreen}
        onToggleThumbnails={() => setShowThumbnails((prev) => !prev)}
        isAutoSliding={isAutoSliding}
        onToggleAutoSlide={() => setIsAutoSliding((prev) => !prev)}
      />

      {/* Main Content Area */}
      <main className="relative flex-1 w-full h-full min-h-0 overflow-hidden flex items-center justify-center">
        {pages.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-8 text-center max-w-md mx-auto">
            <div className="h-16 w-16 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary mb-4 shadow-lg">
              <BookOpen className="h-8 w-8" />
            </div>
            <h2 className="text-xl font-bold mb-2">No Pages Found</h2>
            <p className="text-sm opacity-70">
              This e-pamphlet does not have any pages uploaded yet.
            </p>
          </div>
        ) : (
          <>
            {displayMode === 'flipbook' && (
              <FlipbookView
                ref={flipbookRef}
                pages={pages}
                currentPage={currentPage}
                zoom={zoom}
                orientation={orientation}
                isTwoPageSpread={isTwoPageSpread}
                isCompactLandscape={isCompactLandscape}
                forceMobile={forceMobile}
                onPrevPage={handlePrevPage}
                onNextPage={handleNextPage}
                onPageChange={(page) => handlePageChange(page, false)}
                onZoomChange={setZoom}
                soundEnabled={soundEnabled}
              />
            )}

            {displayMode === 'slide' && (
              <SliderView
                pages={pages}
                currentPage={currentPage}
                zoom={zoom}
                orientation={orientation}
                isCompactLandscape={isCompactLandscape}
                forceMobile={forceMobile}
                onPrevPage={() => handlePageChange(Math.max(1, currentPage - 1))}
                onNextPage={() =>
                  handlePageChange(Math.min(totalPages, currentPage + 1))
                }
                onPageChange={handlePageChange}
                isAutoSliding={isAutoSliding}
                onToggleAutoSlide={() => setIsAutoSliding((prev) => !prev)}
              />
            )}

            {displayMode === 'vertical' && (
              <VerticalView
                pages={pages}
                zoom={zoom}
                orientation={orientation}
                onPageVisible={(pageNum) => setCurrentPage(pageNum)}
              />
            )}
          </>
        )}
      </main>

      {/* Bottom Filmstrip Thumbnails Drawer */}
      <ThumbnailsStrip
        pages={pages}
        currentPage={currentPage}
        theme={theme}
        orientation={orientation}
        isCompactLandscape={isCompactLandscape}
        isOpen={showThumbnails}
        onClose={() => setShowThumbnails(false)}
        onSelectPage={(pageNum) => {
          handlePageChange(pageNum);
          setShowThumbnails(false);
        }}
      />
    </div>
  );
}
