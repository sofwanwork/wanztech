import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import {
  isValidPamphletSlug,
  cleanPamphletSlug,
  generatePamphletSlugSuffix,
  appendUniqueSlugSuffix,
  getSamplePamphlet,
  getSampleLandscapePamphlet,
  getPamphletOrientation,
} from '@/lib/pamphlets/utils';
import {
  isPdfFile,
  isSupportedImageFile,
  isSupportedPamphletFile,
  validatePdfForImport,
  computePdfRenderDimensions,
  MAX_PDF_FILE_SIZE_BYTES,
  PDF_LIB_SRC,
  PDF_WORKER_SRC,
} from '@/lib/pamphlets/pdf-import';
import {
  sanitizePdfDownloadUrl,
  buildPamphletPdfFilename,
  isSupabaseStorageUrl,
  canDirectFetchPdf,
  buildSupabaseForcedDownloadUrl,
  downloadPamphletPdf,
} from '@/lib/pamphlets/pdf-download';
import { PamphletToolbar } from '@/components/pamphlet/viewer/toolbar';
import { PAMPHLET_THEMES, DEFAULT_PAMPHLET_THEME } from '@/lib/pamphlets/themes';
import { mapPamphletFromRow } from '@/lib/storage/pamphlets';
import { PamphletTheme, PamphletPageItem } from '@/lib/types/pamphlets';
import { computeSpread, computeBookStageLayout } from '@/components/pamphlet/viewer/flipbook-view';
import {
  clampZoomPanOffset,
  computeBookEdgeThickness,
  computeFlipbookStageDimensions,
  computeSoloCoverCloseGeometry,
  resolveIsCompactMobileLandscape,
  resolveIsTwoPageSpread,
  formatCompactPageCounter,
  formatFlipbookPageLabel,
} from '@/lib/pamphlets/flip-geometry';

describe('E-Pamphlet — Slug Validation & Cleaning', () => {
  it('accepts valid pamphlet slugs', () => {
    expect(isValidPamphletSlug('hari-guru-2026')).toBe(true);
    expect(isValidPamphletSlug('sukan-tahunan')).toBe(true);
    expect(isValidPamphletSlug('majlis_anugerah_cemerlang')).toBe(true);
    expect(isValidPamphletSlug('buku123')).toBe(true);
  });

  it('rejects invalid pamphlet slugs', () => {
    expect(isValidPamphletSlug('')).toBe(false);
    expect(isValidPamphletSlug('ab')).toBe(false); // too short (<3)
    expect(isValidPamphletSlug('a'.repeat(65))).toBe(false); // too long (>60)
    expect(isValidPamphletSlug('hari guru')).toBe(false); // space
    expect(isValidPamphletSlug('acara@2026')).toBe(false); // special char
    expect(isValidPamphletSlug('-buku-')).toBe(false); // starts/ends with hyphen
  });

  it('cleans raw input into valid slugs', () => {
    expect(cleanPamphletSlug('Majlis Hari Anugerah Cemerlang 2026')).toBe(
      'majlis-hari-anugerah-cemerlang-2026'
    );
    expect(cleanPamphletSlug('  @Kejohanan__Sukan!!  ')).toBe('kejohanan-sukan');
    expect(cleanPamphletSlug('Bengkel Web Dev 101')).toBe('bengkel-web-dev-101');
    expect(cleanPamphletSlug('a'.repeat(80)).length).toBe(60);
  });

  it('appends clean unique suffixes while staying within 3-60 valid slug bounds', () => {
    const suffix = generatePamphletSlugSuffix(4);
    expect(suffix).toMatch(/^[a-z0-9]{4}$/);

    const normal = appendUniqueSlugSuffix('test', 'k4m9');
    expect(normal).toBe('test-k4m9');
    expect(isValidPamphletSlug(normal)).toBe(true);

    // 60-character base slug must truncate cleanly to stay <= 60 chars
    const maxLenSlug = appendUniqueSlugSuffix('a'.repeat(60), 'x7p2');
    expect(maxLenSlug.length).toBe(60);
    expect(maxLenSlug.endsWith('-x7p2')).toBe(true);
    expect(isValidPamphletSlug(maxLenSlug)).toBe(true);

    // Trailing hyphen at truncation boundary must not produce double hyphens
    const boundarySlug = appendUniqueSlugSuffix(`${'a'.repeat(54)}-bbbbbb`, 'r8n3');
    expect(boundarySlug).toBe(`${'a'.repeat(54)}-r8n3`);
    expect(boundarySlug).not.toContain('--');
    expect(isValidPamphletSlug(boundarySlug)).toBe(true);

    // Empty base safely falls back to book-<suffix>
    expect(appendUniqueSlugSuffix('', 'k4m9')).toBe('book-k4m9');
  });
});

describe('E-Pamphlet — Themes & Aesthetics', () => {
  const expectedThemes: PamphletTheme[] = ['dark', 'light', 'paper', 'emerald'];

  it('has all 4 core visual themes configured', () => {
    for (const key of expectedThemes) {
      const theme = PAMPHLET_THEMES[key];
      expect(theme).toBeDefined();
      expect(theme.name).toBeTruthy();
      expect(theme.bgClass).toBeTruthy();
      expect(theme.cardBg).toBeTruthy();
      expect(theme.textColor).toBeTruthy();
      expect(theme.accentColor).toBeTruthy();
      expect(theme.toolbarBg).toBeTruthy();
    }
  });

  it('sets Clean Studio (light) as the system-wide default theme', () => {
    expect(DEFAULT_PAMPHLET_THEME).toBe('light');
    expect(PAMPHLET_THEMES[DEFAULT_PAMPHLET_THEME].name).toBe('Clean Studio');
  });
});

describe('E-Pamphlet — Sample Template & DB Mapping', () => {
  it('generates a rich sample pamphlet', () => {
    const sample = getSamplePamphlet();
    expect(sample.slug).toBe('excellence-awards-program-book');
    expect(sample.pages.length).toBe(6);
    expect(sample.actionButtons.length).toBeGreaterThan(0);
    expect(sample.displayMode).toBe('flipbook');
    expect(sample.theme).toBe('light');
    expect(sample.orientation).toBe('portrait');
  });

  it('generates a rich landscape sample pamphlet', () => {
    const sample = getSampleLandscapePamphlet();
    expect(sample.slug).toBe('digital-innovation-conference-program');
    expect(sample.pages.length).toBe(6);
    expect(sample.theme).toBe('light');
    expect(sample.orientation).toBe('landscape');
    expect(sample.pages[0].orientation).toBe('landscape');
  });

  it('correctly resolves orientation via getPamphletOrientation', () => {
    expect(getPamphletOrientation({ orientation: 'landscape' })).toBe('landscape');
    expect(getPamphletOrientation({ orientation: 'portrait' })).toBe('portrait');
    expect(getPamphletOrientation({ pages: [{ orientation: 'landscape', id: '1', pageNumber: 1, imageUrl: '' }] })).toBe('landscape');
    expect(getPamphletOrientation()).toBe('portrait');
  });

  it('maps database rows safely with fallbacks', () => {
    const row = {
      id: 'p-123',
      user_id: 'u-456',
      slug: 'acara-sekolah',
      title: null,
      description: null,
      pages: null, // should fallback to []
      action_buttons: null,
      is_active: null, // should fallback to true
      views: null, // should fallback to 0
      created_at: '2026-10-02T00:00:00Z',
      updated_at: '2026-10-02T00:00:00Z',
    };

    const mapped = mapPamphletFromRow(row);
    expect(mapped.id).toBe('p-123');
    expect(mapped.userId).toBe('u-456');
    expect(mapped.title).toBe('');
    expect(mapped.pages).toEqual([]);
    expect(mapped.actionButtons).toEqual([]);
    expect(mapped.isActive).toBe(true);
    expect(mapped.views).toBe(0);
    expect(mapped.orientation).toBe('portrait');
    expect(mapped.theme).toBe('light');
  });
});

describe('E-Pamphlet — 3D Flipbook computeSpread Logic', () => {
  const dummyPage = (num: number): PamphletPageItem => ({
    id: `page-${num}`,
    pageNumber: num,
    imageUrl: `https://example.com/p${num}.jpg`,
    title: `Halaman ${num}`,
  });

  it('returns all nulls for an empty page list', () => {
    const spread = computeSpread(1, []);
    expect(spread.leftPage).toBeNull();
    expect(spread.rightPage).toBeNull();
    expect(spread.isCover).toBe(false);
    expect(spread.isBackCover).toBe(false);
  });

  it('correctly maps 2-page brochures side-by-side (Page 1 Left, Page 2 Right)', () => {
    const pages = [dummyPage(1), dummyPage(2)];
    const spread = computeSpread(1, pages);
    // Crucial fix: 2-page documents never isolate page 1 to half the screen with an empty left side!
    expect(spread.isCover).toBe(false);
    expect(spread.isBackCover).toBe(false);
    expect(spread.leftPage?.pageNumber).toBe(1);
    expect(spread.rightPage?.pageNumber).toBe(2);
    expect(spread.leftPageNum).toBe(1);
    expect(spread.rightPageNum).toBe(2);
  });

  it('correctly handles multi-page books (Cover, Spreads, Back Cover)', () => {
    const pages = [dummyPage(1), dummyPage(2), dummyPage(3), dummyPage(4)];

    // Page 1: Cover on right
    const coverSpread = computeSpread(1, pages);
    expect(coverSpread.isCover).toBe(true);
    expect(coverSpread.leftPage).toBeNull();
    expect(coverSpread.rightPage?.pageNumber).toBe(1);

    // Page 2 & 3: Inside 2-page spread
    const insideSpread = computeSpread(2, pages);
    expect(insideSpread.isCover).toBe(false);
    expect(insideSpread.isBackCover).toBe(false);
    expect(insideSpread.leftPage?.pageNumber).toBe(2);
    expect(insideSpread.rightPage?.pageNumber).toBe(3);

    // Page 4: Back cover solo on left
    const backCoverSpread = computeSpread(4, pages);
    expect(backCoverSpread.isCover).toBe(false);
    expect(backCoverSpread.isBackCover).toBe(true);
    expect(backCoverSpread.leftPage?.pageNumber).toBe(4);
    expect(backCoverSpread.rightPage).toBeNull();
  });
});

describe('E-Pamphlet — Responsive 3D Flipbook Spread Mode (Desktop 2-Page, Mobile Portrait 1-Page / Landscape 2-Page)', () => {
  it('always renders 2-page spread on desktop viewports for 2+ pages (no 1-page mode)', () => {
    expect(
      resolveIsTwoPageSpread({ totalPages: 6, viewportWidth: 1280, viewportHeight: 800 })
    ).toBe(true);
    expect(
      resolveIsTwoPageSpread({ totalPages: 2, viewportWidth: 1440, viewportHeight: 900 })
    ).toBe(true);
    expect(
      resolveIsTwoPageSpread({ totalPages: 6, viewportWidth: 768, viewportHeight: 1024 })
    ).toBe(true);
    // Single-page document stays 1-page
    expect(
      resolveIsTwoPageSpread({ totalPages: 1, viewportWidth: 1280, viewportHeight: 800 })
    ).toBe(false);
  });

  it('renders 1-page on mobile vertical (portrait) viewports', () => {
    expect(
      resolveIsTwoPageSpread({ totalPages: 6, viewportWidth: 390, viewportHeight: 844 })
    ).toBe(false);
    expect(
      resolveIsTwoPageSpread({ totalPages: 6, viewportWidth: 375, viewportHeight: 667 })
    ).toBe(false);
    expect(
      resolveIsTwoPageSpread({ totalPages: 6, viewportWidth: 430, viewportHeight: 932 })
    ).toBe(false);
  });

  it('renders 2-page spread on mobile horizontal (landscape) viewports', () => {
    expect(
      resolveIsTwoPageSpread({ totalPages: 6, viewportWidth: 667, viewportHeight: 375 })
    ).toBe(true);
    expect(
      resolveIsTwoPageSpread({ totalPages: 6, viewportWidth: 844, viewportHeight: 390 })
    ).toBe(true);
    expect(
      resolveIsTwoPageSpread({ totalPages: 6, viewportWidth: 568, viewportHeight: 320 })
    ).toBe(true);
  });

  it('respects forceMobile container orientation (builder phone simulator)', () => {
    expect(
      resolveIsTwoPageSpread({
        totalPages: 6,
        viewportWidth: 400,
        viewportHeight: 780,
        forceMobile: true,
      })
    ).toBe(false);
    expect(
      resolveIsTwoPageSpread({
        totalPages: 6,
        viewportWidth: 780,
        viewportHeight: 400,
        forceMobile: true,
      })
    ).toBe(true);
  });

  it('formats flipbook page indicator labels accurately across 1-page and 2-page spreads', () => {
    expect(formatFlipbookPageLabel({ currentPage: 1, totalPages: 6, isTwoPageSpread: true })).toBe('1 / 6');
    expect(formatFlipbookPageLabel({ currentPage: 2, totalPages: 6, isTwoPageSpread: true })).toBe('2-3 / 6');
    expect(formatFlipbookPageLabel({ currentPage: 3, totalPages: 6, isTwoPageSpread: true })).toBe('2-3 / 6');
    expect(formatFlipbookPageLabel({ currentPage: 4, totalPages: 6, isTwoPageSpread: true })).toBe('4-5 / 6');
    expect(formatFlipbookPageLabel({ currentPage: 6, totalPages: 6, isTwoPageSpread: true })).toBe('6 / 6');
    expect(formatFlipbookPageLabel({ currentPage: 5, totalPages: 5, isTwoPageSpread: true })).toBe('4-5 / 5');
    expect(formatFlipbookPageLabel({ currentPage: 1, totalPages: 2, isTwoPageSpread: true })).toBe('1-2 / 2');
    expect(formatFlipbookPageLabel({ currentPage: 2, totalPages: 6, isTwoPageSpread: false })).toBe('2 / 6');
  });
});

describe('E-Pamphlet — Touch Slider & Auto Slider Mechanics', () => {
  it('correctly derives transition direction between page transitions', () => {
    const getDirection = (currentPage: number, prevPage: number) => {
      return currentPage > prevPage ? 1 : -1;
    };

    expect(getDirection(2, 1)).toBe(1); // Moving to next page
    expect(getDirection(3, 2)).toBe(1); // Moving to next page
    expect(getDirection(1, 2)).toBe(-1); // Moving to prev page
    expect(getDirection(2, 3)).toBe(-1); // Moving to prev page
  });

  it('correctly calculates next page in auto-slider loop with wrap-around', () => {
    const getNextAutoSlidePage = (current: number, total: number) => {
      return current >= total ? 1 : current + 1;
    };

    const totalPages = 4;
    expect(getNextAutoSlidePage(1, totalPages)).toBe(2);
    expect(getNextAutoSlidePage(2, totalPages)).toBe(3);
    expect(getNextAutoSlidePage(3, totalPages)).toBe(4);
    // At final page, it must wrap seamlessly back to page 1
    expect(getNextAutoSlidePage(4, totalPages)).toBe(1);
  });

  it('safely clamps slide index within valid bounds', () => {
    const getSafePageIndex = (currentPage: number, totalPages: number) => {
      return Math.max(0, Math.min(totalPages - 1, currentPage - 1));
    };

    const totalPages = 3;
    expect(getSafePageIndex(1, totalPages)).toBe(0);
    expect(getSafePageIndex(2, totalPages)).toBe(1);
    expect(getSafePageIndex(3, totalPages)).toBe(2);
    // Boundary guards
    expect(getSafePageIndex(0, totalPages)).toBe(0);
    expect(getSafePageIndex(99, totalPages)).toBe(2);
    expect(getSafePageIndex(-5, totalPages)).toBe(0);
  });
});

describe('E-Pamphlet — 3D Stage Dynamic Cover Centering & Adaptive Shadow (computeBookStageLayout)', () => {
  it('centers the front cover and restricts shadow to right page on Page 1 of a multi-page two-page spread', () => {
    const layout = computeBookStageLayout({
      isTwoPageSpread: true,
      totalPages: 6,
      currentPage: 1,
      bookWidth: 900,
      pageWidth: 450,
    });

    expect(layout.isFrontCoverSolo).toBe(true);
    expect(layout.isBackCoverSolo).toBe(false);
    expect(layout.isCoverSolo).toBe(true);
    expect(layout.stageShiftX).toBe(-225);
    expect(layout.activeShadowLeft).toBe(450);
    expect(layout.activeShadowWidth).toBe(450);
    expect(layout.showCenterSpine).toBe(false);
  });

  it('expands shadow to full 2-page spread and shows center spine on inside pages', () => {
    const layout = computeBookStageLayout({
      isTwoPageSpread: true,
      totalPages: 6,
      currentPage: 2,
      bookWidth: 900,
      pageWidth: 450,
    });

    expect(layout.isCoverSolo).toBe(false);
    expect(layout.stageShiftX).toBe(0);
    expect(layout.activeShadowLeft).toBe(0);
    expect(layout.activeShadowWidth).toBe(900);
    expect(layout.showCenterSpine).toBe(true);
  });

  it('centers the back cover and restricts shadow to left page on the final page of an even-page book', () => {
    const layout = computeBookStageLayout({
      isTwoPageSpread: true,
      totalPages: 6,
      currentPage: 6,
      bookWidth: 900,
      pageWidth: 450,
    });

    expect(layout.isFrontCoverSolo).toBe(false);
    expect(layout.isBackCoverSolo).toBe(true);
    expect(layout.isCoverSolo).toBe(true);
    expect(layout.stageShiftX).toBe(225);
    expect(layout.activeShadowLeft).toBe(0);
    expect(layout.activeShadowWidth).toBe(450);
    expect(layout.showCenterSpine).toBe(false);
  });

  it('keeps single-page mode unshifted with no center spine', () => {
    const layout = computeBookStageLayout({
      isTwoPageSpread: false,
      totalPages: 6,
      currentPage: 1,
      bookWidth: 450,
      pageWidth: 450,
    });

    expect(layout.isCoverSolo).toBe(false);
    expect(layout.stageShiftX).toBe(0);
    expect(layout.activeShadowLeft).toBe(0);
    expect(layout.activeShadowWidth).toBe(450);
    expect(layout.showCenterSpine).toBe(false);
  });
});

describe('E-Pamphlet — 3D Solo-Cover Close Clipping Geometry (computeSoloCoverCloseGeometry)', () => {
  it('clips the lifted left page along the fold crease when closing to the front cover (2-3 -> 1)', () => {
    const geom = computeSoloCoverCloseGeometry({
      direction: 'back',
      pageWidth: 400,
      pageHeight: 560,
      bookWidth: 800,
      topIntersect: { x: 90, y: 0 },
      sideIntersect: null,
      bottomIntersect: { x: 50, y: 560 },
    });

    // Element x=0 is outer-left, x=400 is spine; peeled outer-left [0..310] / [0..350] is clipped away
    expect(geom.clipPath).toBe(
      'polygon(400.00px 0.00px, 310.00px 0.00px, 350.00px 560.00px, 400.00px 560.00px)'
    );
    expect(geom.flatExtent).toBe(50);
    expect(geom.shadowWidth).toBe(450);
    expect(geom.shadowLeft).toBe(350);
  });

  it('clips the lifted right page along the fold crease when closing to the back cover (4-5 -> 6)', () => {
    const geom = computeSoloCoverCloseGeometry({
      direction: 'forward',
      pageWidth: 400,
      pageHeight: 560,
      bookWidth: 800,
      topIntersect: { x: 90, y: 0 },
      sideIntersect: null,
      bottomIntersect: { x: 50, y: 560 },
    });

    // Element x=0 is spine, x=400 is outer-right; peeled outer-right [90..400] / [50..400] is clipped away
    expect(geom.clipPath).toBe(
      'polygon(0.00px 0.00px, 90.00px 0.00px, 50.00px 560.00px, 0.00px 560.00px)'
    );
    expect(geom.flatExtent).toBe(50);
    expect(geom.shadowLeft).toBe(0);
    expect(geom.shadowWidth).toBe(450);
  });

  it('handles top outer corner peel while keeping the unpeeled bottom corner intact', () => {
    const geom = computeSoloCoverCloseGeometry({
      direction: 'back',
      pageWidth: 400,
      pageHeight: 560,
      bookWidth: 800,
      topIntersect: { x: 340, y: 0 },
      sideIntersect: { x: 400, y: 80 },
      bottomIntersect: null,
    });

    expect(geom.clipPath).toBe(
      'polygon(400.00px 0.00px, 60.00px 0.00px, 0.00px 80.00px, 0.00px 560.00px, 400.00px 560.00px)'
    );
    expect(geom.flatExtent).toBe(340);
    expect(geom.shadowLeft).toBe(60);
    expect(geom.shadowWidth).toBe(740);
  });

  it('handles bottom outer corner peel while keeping the unpeeled top corner intact', () => {
    const geom = computeSoloCoverCloseGeometry({
      direction: 'forward',
      pageWidth: 400,
      pageHeight: 560,
      bookWidth: 800,
      topIntersect: null,
      sideIntersect: { x: 400, y: 470 },
      bottomIntersect: { x: 320, y: 560 },
    });

    expect(geom.clipPath).toBe(
      'polygon(0.00px 0.00px, 400.00px 0.00px, 400.00px 470.00px, 320.00px 560.00px, 0.00px 560.00px)'
    );
    expect(geom.flatExtent).toBe(320);
    expect(geom.shadowLeft).toBe(0);
    expect(geom.shadowWidth).toBe(720);
  });

  it('clamps slightly out-of-bounds intersection points and collapses degenerate end-of-flip frames cleanly', () => {
    const clamped = computeSoloCoverCloseGeometry({
      direction: 'forward',
      pageWidth: 400,
      pageHeight: 560,
      bookWidth: 800,
      topIntersect: { x: -1, y: 0 },
      sideIntersect: null,
      bottomIntersect: { x: 402, y: 561 },
    });
    expect(clamped.clipPath).toBe(
      'polygon(0.00px 0.00px, 0.00px 0.00px, 400.00px 560.00px, 0.00px 560.00px)'
    );
    expect(clamped.flatExtent).toBe(0);
    expect(clamped.shadowLeft).toBe(0);
    expect(clamped.shadowWidth).toBe(400);

    const degenerateBack = computeSoloCoverCloseGeometry({
      direction: 'back',
      pageWidth: 400,
      pageHeight: 560,
      bookWidth: 800,
      topIntersect: null,
      sideIntersect: null,
      bottomIntersect: null,
    });
    expect(degenerateBack.flatExtent).toBe(0);
    expect(degenerateBack.shadowLeft).toBe(400);
    expect(degenerateBack.shadowWidth).toBe(400);
  });
});

describe('E-Pamphlet — Dynamic 3D Outer Paper-Stack Thickness (computeBookEdgeThickness)', () => {
  it('makes right stack thick and left stack thin near the start, and reverses near the end (6-page book)', () => {
    // Page 1 (Front Cover): 0 on left, full stack on right
    const cover = computeBookEdgeThickness({ totalPages: 6, currentPage: 1, isTwoPageSpread: true });
    expect(cover.leftThickness).toBe(0);
    expect(cover.rightThickness).toBe(cover.maxThickness);
    expect(cover.rightThickness).toBeGreaterThanOrEqual(10);

    // Spread 2-3: few pages on left (thin), many pages on right (thick)
    const early = computeBookEdgeThickness({ totalPages: 6, currentPage: 2, isTwoPageSpread: true });
    expect(early.leftThickness).toBe(2);
    expect(early.rightThickness).toBeGreaterThan(early.leftThickness * 3);

    // Spread 4-5: many pages on left (thick), few pages on right (thin)
    const late = computeBookEdgeThickness({ totalPages: 6, currentPage: 4, isTwoPageSpread: true });
    expect(late.leftThickness).toBe(early.rightThickness);
    expect(late.rightThickness).toBe(early.leftThickness);

    // Page 6 (Back Cover): full stack on left, 0 on right
    const back = computeBookEdgeThickness({ totalPages: 6, currentPage: 6, isTwoPageSpread: true });
    expect(back.leftThickness).toBe(back.maxThickness);
    expect(back.rightThickness).toBe(0);
  });

  it('progressively shifts thickness from right to left across a large 20-page book', () => {
    const start = computeBookEdgeThickness({ totalPages: 20, currentPage: 2, isTwoPageSpread: true });
    const mid = computeBookEdgeThickness({ totalPages: 20, currentPage: 10, isTwoPageSpread: true });
    const end = computeBookEdgeThickness({ totalPages: 20, currentPage: 18, isTwoPageSpread: true });

    expect(start.leftThickness).toBeLessThan(mid.leftThickness);
    expect(mid.leftThickness).toBeLessThan(end.leftThickness);
    expect(start.rightThickness).toBeGreaterThan(mid.rightThickness);
    expect(mid.rightThickness).toBeGreaterThan(end.rightThickness);
    expect(mid.leftThickness).toBe(mid.rightThickness);
    expect(start.maxThickness).toBeLessThanOrEqual(18);
  });

  it('handles 1-page, 2-page, odd-page, and single-page vertical modes cleanly', () => {
    expect(
      computeBookEdgeThickness({ totalPages: 1, currentPage: 1, isTwoPageSpread: true })
    ).toEqual({ leftThickness: 0, rightThickness: 0, maxThickness: 0 });

    const twoPage = computeBookEdgeThickness({ totalPages: 2, currentPage: 1, isTwoPageSpread: true });
    expect(twoPage.leftThickness).toBe(2);
    expect(twoPage.rightThickness).toBe(2);

    // Single-page mobile vertical mode: right stack thins down to 0 on the final page
    const mobileFirst = computeBookEdgeThickness({ totalPages: 6, currentPage: 1, isTwoPageSpread: false });
    const mobileMid = computeBookEdgeThickness({ totalPages: 6, currentPage: 3, isTwoPageSpread: false });
    const mobileLast = computeBookEdgeThickness({ totalPages: 6, currentPage: 6, isTwoPageSpread: false });
    expect(mobileFirst.leftThickness).toBe(0);
    expect(mobileFirst.rightThickness).toBeGreaterThan(mobileMid.rightThickness);
    expect(mobileLast.rightThickness).toBe(0);
  });
});

describe('E-Pamphlet — PDF Import Validation, Dimensions & Self-Hosted Worker', () => {
  it('detects PDF and supported image files accurately by MIME type or extension', () => {
    expect(isPdfFile({ name: 'buku-program.pdf', type: 'application/pdf' })).toBe(true);
    expect(isPdfFile({ name: 'ANNUAL_REPORT.PDF', type: '' })).toBe(true);
    expect(isPdfFile({ name: 'brochure', type: 'application/x-pdf' })).toBe(true);
    expect(isPdfFile({ name: 'cover.png', type: 'image/png' })).toBe(false);
    expect(isPdfFile(null)).toBe(false);

    expect(isSupportedImageFile({ name: 'page1.png', type: 'image/png' })).toBe(true);
    expect(isSupportedImageFile({ name: 'page2.jpg', type: 'image/jpeg' })).toBe(true);
    expect(isSupportedImageFile({ name: 'page3.webp', type: '' })).toBe(true);
    expect(isSupportedImageFile({ name: 'doc.pdf', type: 'application/pdf' })).toBe(false);

    expect(isSupportedPamphletFile({ name: 'booklet.pdf', type: 'application/pdf' })).toBe(true);
    expect(isSupportedPamphletFile({ name: 'page1.webp', type: 'image/webp' })).toBe(true);
    expect(isSupportedPamphletFile({ name: 'notes.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toBe(false);
    expect(isSupportedPamphletFile({ name: 'vector.svg', type: 'image/svg+xml' })).toBe(false);
  });

  it('validates PDF type, non-empty size, and maximum file size limit', () => {
    expect(
      validatePdfForImport({ name: 'program.pdf', type: 'application/pdf', size: 2_500_000 })
    ).toEqual({ valid: true });

    const notPdf = validatePdfForImport({ name: 'image.png', type: 'image/png', size: 50_000 });
    expect(notPdf.valid).toBe(false);

    const emptyPdf = validatePdfForImport({ name: 'empty.pdf', type: 'application/pdf', size: 0 });
    expect(emptyPdf.valid).toBe(false);
    if (!emptyPdf.valid) {
      expect(emptyPdf.error).toContain('empty');
    }

    const hugePdf = validatePdfForImport({
      name: 'huge.pdf',
      type: 'application/pdf',
      size: MAX_PDF_FILE_SIZE_BYTES + 1,
    });
    expect(hugePdf.valid).toBe(false);
    if (!hugePdf.valid) {
      expect(hugePdf.error).toContain('30MB');
    }
  });

  it('computes accurate HD render dimensions, aspect ratio, and orientation for portrait, landscape, slide, and edge-case PDFs', () => {
    // A4 Portrait (595 x 842 pt)
    const a4Portrait = computePdfRenderDimensions(595, 842);
    expect(a4Portrait.orientation).toBe('portrait');
    expect(a4Portrait.aspectRatio).toBeCloseTo(0.707, 2);
    expect(a4Portrait.height).toBe(1600);
    expect(a4Portrait.width).toBeLessThan(a4Portrait.height);

    // A4 Landscape (842 x 595 pt)
    const a4Landscape = computePdfRenderDimensions(842, 595);
    expect(a4Landscape.orientation).toBe('landscape');
    expect(a4Landscape.aspectRatio).toBeCloseTo(1.414, 2);
    expect(a4Landscape.width).toBe(1600);
    expect(a4Landscape.width).toBeGreaterThan(a4Landscape.height);

    // 16:9 Presentation Slide (960 x 540 pt)
    const slide = computePdfRenderDimensions(960, 540);
    expect(slide.orientation).toBe('landscape');
    expect(slide.aspectRatio).toBeCloseTo(1.778, 2);
    expect(slide.width).toBe(1600);

    // Tiny PDF clamps scale <= 3.0
    const tiny = computePdfRenderDimensions(100, 100);
    expect(tiny.scale).toBeLessThanOrEqual(3);
    expect(tiny.orientation).toBe('portrait');

    // Giant poster clamps within canvas safety bounds (<= 2400px)
    const poster = computePdfRenderDimensions(5000, 3500);
    expect(poster.width).toBeLessThanOrEqual(2400);
    expect(poster.height).toBeLessThanOrEqual(2400);
    expect(poster.orientation).toBe('landscape');

    // Invalid / zero dimensions fall back gracefully to A4 portrait
    const invalid = computePdfRenderDimensions(0, -100);
    expect(invalid.orientation).toBe('portrait');
    expect(invalid.width).toBeGreaterThan(0);
    expect(invalid.height).toBeGreaterThan(0);
    expect(Number.isFinite(invalid.aspectRatio)).toBe(true);
  });

  it('serves both PDF.js runtime and worker from self-hosted /public paths (CSP & Webpack 5 safe)', () => {
    expect(PDF_LIB_SRC).toBe('/pdf.min.mjs');
    expect(PDF_WORKER_SRC).toBe('/pdf.worker.min.mjs');

    const libAbsPath = path.join(process.cwd(), 'public', 'pdf.min.mjs');
    const workerAbsPath = path.join(process.cwd(), 'public', 'pdf.worker.min.mjs');

    expect(fs.existsSync(libAbsPath)).toBe(true);
    expect(fs.statSync(libAbsPath).size).toBeGreaterThan(100_000);
    expect(fs.existsSync(workerAbsPath)).toBe(true);
    expect(fs.statSync(workerAbsPath).size).toBeGreaterThan(100_000);
  });
});

describe('E-Pamphlet — Mobile Landscape Side-Rail Readability & Touch Zoom Geometry', () => {
  it('activates compact mobile landscape mode only on rotated phones (never desktop, tablet, or portrait)', () => {
    // Rotated phones (landscape) -> true
    expect(resolveIsCompactMobileLandscape({ viewportWidth: 667, viewportHeight: 375 })).toBe(true);
    expect(resolveIsCompactMobileLandscape({ viewportWidth: 844, viewportHeight: 390 })).toBe(true);
    expect(resolveIsCompactMobileLandscape({ viewportWidth: 915, viewportHeight: 412 })).toBe(true);
    expect(resolveIsCompactMobileLandscape({ viewportWidth: 932, viewportHeight: 430 })).toBe(true);
    expect(
      resolveIsCompactMobileLandscape({ viewportWidth: 760, viewportHeight: 380, forceMobile: true })
    ).toBe(true);

    // Portrait phones, tablets, and desktops -> false
    expect(resolveIsCompactMobileLandscape({ viewportWidth: 390, viewportHeight: 844 })).toBe(false);
    expect(resolveIsCompactMobileLandscape({ viewportWidth: 375, viewportHeight: 667 })).toBe(false);
    expect(resolveIsCompactMobileLandscape({ viewportWidth: 1024, viewportHeight: 768 })).toBe(false);
    expect(resolveIsCompactMobileLandscape({ viewportWidth: 1280, viewportHeight: 800 })).toBe(false);
    expect(resolveIsCompactMobileLandscape({ viewportWidth: 1280, viewportHeight: 440 })).toBe(false);
    expect(
      resolveIsCompactMobileLandscape({ viewportWidth: 380, viewportHeight: 760, forceMobile: true })
    ).toBe(false);
  });

  it('maximizes 2-page spread height on rotated phones while maintaining clear side-rail margins', () => {
    // iPhone 14 landscape (844x390), A4 Portrait PDF (0.707)
    const iphone14 = computeFlipbookStageDimensions({
      containerWidth: 844,
      containerHeight: 390,
      singlePageRatio: 0.707,
      isTwoPageSpread: true,
      isLandscapeDoc: false,
      isCompactLandscape: true,
    });
    // Previously ~238px tall (with 57px header + 96px stage reserve); now ~364px tall (>50% taller!)
    expect(iphone14.bookHeight).toBeGreaterThanOrEqual(360);
    expect(iphone14.bookWidth).toBe(iphone14.pageWidth * 2);
    expect((844 - iphone14.bookWidth) / 2).toBeGreaterThanOrEqual(60);

    // iPhone SE landscape (667x375), A4 Portrait PDF (0.707)
    const iphoneSE = computeFlipbookStageDimensions({
      containerWidth: 667,
      containerHeight: 375,
      singlePageRatio: 0.707,
      isTwoPageSpread: true,
      isLandscapeDoc: false,
      isCompactLandscape: true,
    });
    expect(iphoneSE.bookHeight).toBeGreaterThanOrEqual(345);
    expect((667 - iphoneSE.bookWidth) / 2).toBeGreaterThanOrEqual(60);

    // Landscape A4 PDF (1.414) on iPhone 14 landscape still clears 60px rails cleanly
    const landscapeDoc = computeFlipbookStageDimensions({
      containerWidth: 844,
      containerHeight: 390,
      singlePageRatio: 1.414,
      isTwoPageSpread: true,
      isLandscapeDoc: true,
      isCompactLandscape: true,
    });
    expect(landscapeDoc.bookWidth).toBeLessThanOrEqual(844 - 120);
    expect(landscapeDoc.bookHeight).toBeGreaterThanOrEqual(240);

    // Desktop & mobile portrait preserve standard chrome padding
    const desktop = computeFlipbookStageDimensions({
      containerWidth: 1280,
      containerHeight: 743,
      singlePageRatio: 0.707,
      isTwoPageSpread: true,
      isLandscapeDoc: false,
      isCompactLandscape: false,
    });
    expect(desktop.padBottom).toBe(88);
    expect(desktop.bookHeight).toBeLessThanOrEqual(640);

    const mobilePortrait = computeFlipbookStageDimensions({
      containerWidth: 390,
      containerHeight: 787,
      singlePageRatio: 0.707,
      isTwoPageSpread: false,
      isLandscapeDoc: false,
      isCompactLandscape: false,
    });
    expect(mobilePortrait.isMobileSinglePage).toBe(true);
    expect(mobilePortrait.bookWidth).toBe(370);
  });

  it('clamps zoomed pan offsets cleanly with side-rail safe insets and resets at 100%', () => {
    // At 100% zoom, pan always resets to origin
    expect(
      clampZoomPanOffset({
        panX: 150,
        panY: -80,
        contentWidth: 516,
        contentHeight: 364,
        viewportWidth: 844,
        viewportHeight: 390,
        zoom: 1,
        safeInsetX: 60,
        safeInsetY: 12,
      })
    ).toEqual({ x: 0, y: 0 });

    // At 200% zoom on 844x390 (usable 724x366, scaled 1032x728 -> maxX=154, maxY=181)
    const clampedPos = clampZoomPanOffset({
      panX: 999,
      panY: -999,
      contentWidth: 516,
      contentHeight: 364,
      viewportWidth: 844,
      viewportHeight: 390,
      zoom: 2,
      safeInsetX: 60,
      safeInsetY: 12,
    });
    expect(clampedPos.x).toBe(154);
    expect(clampedPos.y).toBe(-181);

    // Within bounds passes through unchanged
    const inBounds = clampZoomPanOffset({
      panX: -40,
      panY: 55,
      contentWidth: 516,
      contentHeight: 364,
      viewportWidth: 844,
      viewportHeight: 390,
      zoom: 2,
      safeInsetX: 60,
      safeInsetY: 12,
    });
    expect(inBounds).toEqual({ x: -40, y: 55 });
  });

  it('splits flipbook page indicators into compact stacked counters for side-rail badges', () => {
    expect(
      formatCompactPageCounter({ currentPage: 1, totalPages: 4, isTwoPageSpread: true })
    ).toEqual({ primary: '1', total: '4' });
    expect(
      formatCompactPageCounter({ currentPage: 2, totalPages: 4, isTwoPageSpread: true })
    ).toEqual({ primary: '2-3', total: '4' });
    expect(
      formatCompactPageCounter({ currentPage: 4, totalPages: 4, isTwoPageSpread: true })
    ).toEqual({ primary: '4', total: '4' });
    expect(
      formatCompactPageCounter({ currentPage: 1, totalPages: 2, isTwoPageSpread: true })
    ).toEqual({ primary: '1-2', total: '2' });
    expect(
      formatCompactPageCounter({ currentPage: 3, totalPages: 6, isTwoPageSpread: false })
    ).toEqual({ primary: '3', total: '6' });
  });
});

describe('E-Pamphlet — PDF Download Helpers & Security Validation', () => {
  it('sanitizes valid PDF URLs and blocks unsafe schemes or malformed strings', () => {
    expect(
      sanitizePdfDownloadUrl(
        '  https://abc.supabase.co/storage/v1/object/public/certificate_backgrounds/u1/doc.pdf  '
      )
    ).toBe('https://abc.supabase.co/storage/v1/object/public/certificate_backgrounds/u1/doc.pdf');
    expect(sanitizePdfDownloadUrl('http://localhost:3000/files/sample.pdf')).toBe(
      'http://localhost:3000/files/sample.pdf'
    );
    expect(sanitizePdfDownloadUrl('/files/program.pdf')).toBe('/files/program.pdf');

    // Unsafe or invalid inputs must return null
    expect(sanitizePdfDownloadUrl('')).toBeNull();
    expect(sanitizePdfDownloadUrl('   ')).toBeNull();
    expect(sanitizePdfDownloadUrl(null)).toBeNull();
    expect(sanitizePdfDownloadUrl(undefined)).toBeNull();
    expect(sanitizePdfDownloadUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizePdfDownloadUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizePdfDownloadUrl('//evil.example.com/file.pdf')).toBeNull();
    expect(sanitizePdfDownloadUrl('not-a-valid-url')).toBeNull();
  });

  it('builds clean, cross-OS safe PDF filenames with fallbacks and no duplicate .pdf extension', () => {
    expect(buildPamphletPdfFilename('test', 'test')).toBe('test.pdf');
    expect(buildPamphletPdfFilename('Annual Report 2026: Day 1 / Final', 'annual-report')).toBe(
      'Annual-Report-2026-Day-1-Final.pdf'
    );
    expect(buildPamphletPdfFilename('already-named.PDF', 'fallback')).toBe('already-named.pdf');
    expect(buildPamphletPdfFilename('   ', 'hari-guru-2026')).toBe('hari-guru-2026.pdf');
    expect(buildPamphletPdfFilename('<>:"/\\|?*', 'my-book')).toBe('my-book.pdf');
    expect(buildPamphletPdfFilename('', '')).toBe('program-book.pdf');

    const longName = buildPamphletPdfFilename('A'.repeat(120), 'slug');
    expect(longName.endsWith('.pdf')).toBe(true);
    expect(longName.length).toBeLessThanOrEqual(84);
  });

  it('identifies CSP-safe direct fetch URLs and appends Supabase forced-download query params cleanly', () => {
    const supabasePdf =
      'https://xyzproj.supabase.co/storage/v1/object/public/certificate_backgrounds/uid/pamphlet_1.pdf';
    const externalDrive = 'https://drive.google.com/file/d/12345/view';

    expect(isSupabaseStorageUrl(supabasePdf)).toBe(true);
    expect(isSupabaseStorageUrl('http://xyzproj.supabase.co/storage/v1/object/public/a.pdf')).toBe(
      false
    );
    expect(isSupabaseStorageUrl(externalDrive)).toBe(false);

    // Direct fetch allowed only for same-origin and Supabase Storage (matches strict connect-src CSP)
    expect(canDirectFetchPdf(supabasePdf, 'https://www.klikform.com')).toBe(true);
    expect(canDirectFetchPdf('/downloads/book.pdf', 'https://www.klikform.com')).toBe(true);
    expect(
      canDirectFetchPdf('https://www.klikform.com/book.pdf', 'https://www.klikform.com')
    ).toBe(true);
    expect(canDirectFetchPdf(externalDrive, 'https://www.klikform.com')).toBe(false);

    // Supabase forced download query parameter preserves URL integrity
    const forced = buildSupabaseForcedDownloadUrl(supabasePdf, 'test.pdf');
    expect(forced).toBe(`${supabasePdf}?download=test.pdf`);
    expect(buildSupabaseForcedDownloadUrl(externalDrive, 'test.pdf')).toBe(externalDrive);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('downloads Supabase PDFs via blob with clean filename, falls back cleanly on fetch failure, and opens external PDFs without fetch (CSP-safe)', async () => {
    const clickedAnchors: Array<{
      href: string;
      download: string;
      target: string;
      rel: string;
    }> = [];

    const mockDocument = {
      createElement: () => {
        const el = {
          href: '',
          download: '',
          target: '',
          rel: '',
          style: { display: '' },
          click: () => {
            clickedAnchors.push({
              href: el.href,
              download: el.download,
              target: el.target,
              rel: el.rel,
            });
          },
        };
        return el;
      },
      body: {
        appendChild: () => {},
        removeChild: () => {},
      },
    };

    const createObjectURL = vi.fn(() => 'blob:https://www.klikform.com/fake-pdf');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('window', {
      location: { origin: 'https://www.klikform.com' },
      setTimeout: vi.fn(),
    });
    vi.stubGlobal('document', mockDocument);
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);

    // 1. Supabase Storage PDF succeeds via direct Blob download
    const supabasePdf =
      'https://xyzproj.supabase.co/storage/v1/object/public/certificate_backgrounds/uid/pamphlet_1.pdf';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'application/pdf' }),
      blob: async () => new Blob(['%PDF-1.4 mock'], { type: 'application/pdf' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const blobRes = await downloadPamphletPdf({
      url: supabasePdf,
      title: 'test',
      slug: 'test',
    });
    expect(blobRes).toEqual({ ok: true, method: 'blob', filename: 'test.pdf' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(clickedAnchors[0]).toEqual({
      href: 'blob:https://www.klikform.com/fake-pdf',
      download: 'test.pdf',
      target: '',
      rel: '',
    });

    // 2. Supabase Storage PDF falls back to ?download=test.pdf if fetch fails
    fetchMock.mockRejectedValueOnce(new Error('network error'));
    const fallbackRes = await downloadPamphletPdf({
      url: supabasePdf,
      title: 'test',
      slug: 'test',
    });
    expect(fallbackRes).toEqual({ ok: true, method: 'fallback', filename: 'test.pdf' });
    expect(clickedAnchors[1]).toEqual({
      href: `${supabasePdf}?download=test.pdf`,
      download: 'test.pdf',
      target: '_blank',
      rel: 'noopener noreferrer',
    });

    // 3. External third-party link (Google Drive) skips fetch (respects strict connect-src CSP)
    fetchMock.mockClear();
    const externalUrl = 'https://drive.google.com/file/d/abc123/view';
    const extRes = await downloadPamphletPdf({
      url: externalUrl,
      title: 'Annual Book',
      slug: 'annual-book',
    });
    expect(extRes).toEqual({ ok: true, method: 'external', filename: 'Annual-Book.pdf' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(clickedAnchors[2]).toEqual({
      href: externalUrl,
      download: 'Annual-Book.pdf',
      target: '_blank',
      rel: 'noopener noreferrer',
    });

    // 4. Unsafe URL is rejected cleanly
    const unsafeRes = await downloadPamphletPdf({
      url: 'javascript:alert(1)',
      title: 'test',
      slug: 'test',
    });
    expect(unsafeRes).toEqual({ ok: false, method: 'none' });
  });

  it('renders the Download PDF button in PamphletToolbar only when a valid pdfUrl is present (standard & compact landscape)', () => {
    const basePamphlet = getSamplePamphlet();
    const baseProps = {
      currentPage: 1,
      totalPages: 4,
      displayMode: 'flipbook' as const,
      theme: 'light' as const,
      zoom: 1,
      soundEnabled: false,
      isFullscreen: false,
      showThumbnails: false,
      isTwoPageSpread: true,
      onPageChange: () => {},
      onDisplayModeChange: () => {},
      onThemeChange: () => {},
      onZoomIn: () => {},
      onZoomOut: () => {},
      onZoomReset: () => {},
      onToggleSound: () => {},
      onToggleFullscreen: () => {},
      onToggleThumbnails: () => {},
    };

    const validPdfUrl =
      'https://xyzproj.supabase.co/storage/v1/object/public/certificate_backgrounds/u1/test.pdf';

    // With PDF (standard header) -> button rendered
    const withPdfHtml = renderToStaticMarkup(
      React.createElement(PamphletToolbar, {
        ...baseProps,
        pamphlet: { ...basePamphlet, pdfUrl: validPdfUrl },
        isCompactLandscape: false,
      })
    );
    expect(withPdfHtml).toContain('data-testid="pamphlet-download-pdf-btn"');
    expect(withPdfHtml).toContain('aria-label="Download PDF"');

    // With PDF (compact mobile landscape side rail) -> button rendered
    const withPdfCompactHtml = renderToStaticMarkup(
      React.createElement(PamphletToolbar, {
        ...baseProps,
        pamphlet: { ...basePamphlet, pdfUrl: validPdfUrl },
        isCompactLandscape: true,
      })
    );
    expect(withPdfCompactHtml).toContain('data-testid="pamphlet-download-pdf-btn"');
    expect(withPdfCompactHtml).toContain('aria-label="Download PDF"');

    // Without PDF (image-only pamphlet) -> button hidden
    const noPdfHtml = renderToStaticMarkup(
      React.createElement(PamphletToolbar, {
        ...baseProps,
        pamphlet: { ...basePamphlet, pdfUrl: '' },
        isCompactLandscape: false,
      })
    );
    expect(noPdfHtml).not.toContain('data-testid="pamphlet-download-pdf-btn"');

    // Unsafe PDF URL -> button hidden
    const unsafePdfHtml = renderToStaticMarkup(
      React.createElement(PamphletToolbar, {
        ...baseProps,
        pamphlet: { ...basePamphlet, pdfUrl: 'javascript:alert(1)' },
        isCompactLandscape: false,
      })
    );
    expect(unsafePdfHtml).not.toContain('data-testid="pamphlet-download-pdf-btn"');
  });
});





