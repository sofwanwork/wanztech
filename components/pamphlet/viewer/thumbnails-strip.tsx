'use client';

import React from 'react';
import { X, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PamphletPageItem, PamphletTheme, PamphletOrientation } from '@/lib/types/pamphlets';
import { PAMPHLET_THEMES, DEFAULT_PAMPHLET_THEME } from '@/lib/pamphlets/themes';
import { cn } from '@/lib/utils';

interface ThumbnailsStripProps {
  pages: PamphletPageItem[];
  currentPage: number;
  theme: PamphletTheme;
  orientation?: PamphletOrientation;
  isCompactLandscape?: boolean;
  isOpen: boolean;
  onClose: () => void;
  onSelectPage: (pageNumber: number) => void;
}

export function ThumbnailsStrip({
  pages,
  currentPage,
  theme,
  orientation,
  isCompactLandscape = false,
  isOpen,
  onClose,
  onSelectPage,
}: ThumbnailsStripProps) {
  if (!isOpen) return null;

  const themeObj = PAMPHLET_THEMES[theme] || PAMPHLET_THEMES[DEFAULT_PAMPHLET_THEME];

  const isLandscape = orientation === 'landscape' || pages[0]?.orientation === 'landscape';

  return (
    <aside
      aria-label="Page Thumbnails"
      className={cn(
        'absolute left-1/2 -translate-x-1/2 z-40 rounded-lg border shadow-lg backdrop-blur-md flex flex-col gap-2 transition-all animate-in fade-in zoom-in-95 duration-200',
        isCompactLandscape
          ? 'bottom-3 w-[calc(100%-7.5rem)] max-w-2xl max-h-[calc(100%-1.5rem)] p-2.5'
          : 'bottom-20 w-[94%] max-w-4xl max-h-[calc(100%-7rem)] p-3 sm:p-4',
        themeObj.toolbarBg
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b pb-2 border-current/15 shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wider">
            Page List ({pages.length})
          </span>
          <span className="text-[11px] opacity-60">
            • Click to jump to page
          </span>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          className="h-6 w-6 rounded-md hover:bg-current/15"
          title="Close"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Horizontal Scrollable Thumbnails List */}
      <div
        className={cn(
          'flex items-start gap-3 overflow-x-auto overflow-y-hidden scrollbar-thin scrollbar-thumb-current/20',
          isCompactLandscape ? 'pt-2.5 pb-2 px-2' : 'pt-3.5 pb-3 px-2.5'
        )}
      >
        {pages.map((page) => {
          const isActive = page.pageNumber === currentPage;
          return (
            <button
              key={page.id}
              onClick={() => {
                onSelectPage(page.pageNumber);
              }}
              className={cn(
                'group flex flex-col items-center gap-1.5 shrink-0 transition-transform hover:-translate-y-1 focus:outline-none',
                isActive && 'scale-105'
              )}
            >
              {/* Thumbnail Image Box */}
              <div
                className={cn(
                  'relative rounded-md overflow-hidden border-2 shadow-xs bg-black/10 transition-colors',
                  isCompactLandscape
                    ? isLandscape
                      ? 'w-24 aspect-[1.414/1]'
                      : 'w-16 aspect-[1/1.414]'
                    : isLandscape
                      ? 'w-24 sm:w-28 aspect-[1.414/1]'
                      : 'w-20 sm:w-24 aspect-[1/1.414]',
                  isActive
                    ? 'border-primary ring-2 ring-primary/40 shadow-sm'
                    : 'border-current/20 hover:border-primary/60'
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={page.imageUrl}
                  alt={page.title || `Page ${page.pageNumber}`}
                  className="w-full h-full object-cover"
                  loading="lazy"
                />

                {/* Active Indicator Badge */}
                {isActive && (
                  <div className="absolute top-1 right-1 h-4 w-4 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-md">
                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                  </div>
                )}

                {/* Page Number Overlay */}
                <div className="absolute bottom-0 inset-x-0 bg-black/60 backdrop-blur-xs text-white text-[10px] font-semibold text-center py-0.5">
                  {page.pageNumber}
                </div>
              </div>

              {/* Title / Label */}
              <span
                className={cn(
                  'text-[10px] max-w-[80px] sm:max-w-[96px] truncate font-medium text-center',
                  isActive ? 'text-primary font-bold' : 'opacity-70 group-hover:opacity-100'
                )}
                title={page.title || `Page ${page.pageNumber}`}
              >
                {page.title || `Page ${page.pageNumber}`}
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
