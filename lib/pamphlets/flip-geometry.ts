/**
 * Pure geometry helpers for 3D flipbook solo-cover transitions in StPageFlip.
 *
 * When closing to a solo front cover (e.g. spread 2-3 -> page 1) or solo back cover
 * (e.g. spread 4-5 -> page 6) with soft paper density, StPageFlip sets
 * `bottomPage === flippingPage` because there is no page underneath the lifted leaf.
 * Computing the exact complement polygon of the fold crease clips the lifted static
 * page cleanly along the crease line so no ghost remnant stays visible behind it.
 */

export interface FlipPoint {
  x: number;
  y: number;
}

export interface SoloCoverCloseGeometry {
  /** CSS `polygon(...)` clip-path for the still-flat portion of the lifted page */
  clipPath: string;
  /** Dynamic left offset (px) for the book drop-shadow container */
  shadowLeft: number;
  /** Dynamic width (px) for the book drop-shadow container */
  shadowWidth: number;
  /** Horizontal extent (px) from the center spine still lying flat on the lifted side */
  flatExtent: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampPoint(point: FlipPoint, width: number, height: number): FlipPoint {
  return {
    x: clamp(point.x, 0, width),
    y: clamp(point.y, 0, height),
  };
}

/**
 * Computes the exact still-flat polygon (in element-local CSS coordinates) and
 * adaptive shadow bounds for the lifted page while closing to a solo cover.
 *
 * Coordinate conventions:
 * - Input intersect points are in StPageFlip page-local coordinates where `x = 0`
 *   lies on the center spine and `x = pageWidth` lies on the outer book edge.
 * - For `direction === 'back'` (lifting `leftPage`, e.g. 2-3 -> 1), element CSS
 *   `x = 0` is the outer left edge and `x = pageWidth` is the spine, so `x` is mirrored.
 * - For `direction === 'forward'` (lifting `rightPage`, e.g. 4-5 -> 6), element CSS
 *   `x = 0` is the spine and `x = pageWidth` is the outer right edge.
 */
export function computeSoloCoverCloseGeometry(params: {
  direction: 'forward' | 'back';
  pageWidth: number;
  pageHeight: number;
  bookWidth: number;
  topIntersect: FlipPoint | null;
  sideIntersect: FlipPoint | null;
  bottomIntersect: FlipPoint | null;
}): SoloCoverCloseGeometry {
  const {
    direction,
    pageWidth,
    pageHeight,
    bookWidth,
    topIntersect,
    sideIntersect,
    bottomIntersect,
  } = params;

  const w = Math.max(0, pageWidth);
  const h = Math.max(0, pageHeight);
  const totalBookWidth = Math.max(w, bookWidth);

  let localPolygon: FlipPoint[];
  let flatExtent: number;

  if (topIntersect !== null && bottomIntersect !== null) {
    // Crease crosses from top edge to bottom edge — outer edge has fully lifted
    const t = clampPoint(topIntersect, w, h);
    const b = clampPoint(bottomIntersect, w, h);
    localPolygon = [
      { x: 0, y: 0 },
      t,
      b,
      { x: 0, y: h },
    ];
    flatExtent = Math.min(t.x, b.x);
  } else if (topIntersect !== null && sideIntersect !== null) {
    // Top outer corner is peeled back; bottom outer corner still lies flat
    const t = clampPoint(topIntersect, w, h);
    const s = clampPoint(sideIntersect, w, h);
    localPolygon = [
      { x: 0, y: 0 },
      t,
      s,
      { x: w, y: h },
      { x: 0, y: h },
    ];
    flatExtent = t.x;
  } else if (sideIntersect !== null && bottomIntersect !== null) {
    // Bottom outer corner is peeled back; top outer corner still lies flat
    const s = clampPoint(sideIntersect, w, h);
    const b = clampPoint(bottomIntersect, w, h);
    localPolygon = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      s,
      b,
      { x: 0, y: h },
    ];
    flatExtent = b.x;
  } else {
    // Degenerate / fully closed frame — hide the lifted page completely
    localPolygon = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ];
    flatExtent = 0;
  }

  const mappedPoints = localPolygon.map((pt) => ({
    x: direction === 'back' ? w - pt.x : pt.x,
    y: pt.y,
  }));

  const clipPath = `polygon(${mappedPoints
    .map((pt) => `${pt.x.toFixed(2)}px ${pt.y.toFixed(2)}px`)
    .join(', ')})`;

  const clampedFlat = clamp(flatExtent, 0, w);
  const shadowWidth = Math.min(totalBookWidth, Math.round(w + clampedFlat));
  const shadowLeft =
    direction === 'back' ? Math.max(0, Math.round(totalBookWidth - shadowWidth)) : 0;

  return {
    clipPath,
    shadowLeft,
    shadowWidth,
    flatExtent: clampedFlat,
  };
}

/**
 * Resolves whether the 3D Flipbook renders as a 2-page spread or 1-page view:
 * - Single-page document (`totalPages < 2`): always 1 page.
 * - `forceMobile` (e.g. vertical phone preview in builder): 1 page when vertical, 2 pages if horizontal.
 * - Desktop (`viewportWidth >= 768`): always 2 pages.
 * - Mobile (`viewportWidth < 768`): 1 page in vertical/portrait, 2 pages in horizontal/landscape.
 */
export function resolveIsTwoPageSpread(params: {
  totalPages: number;
  viewportWidth: number;
  viewportHeight: number;
  forceMobile?: boolean;
}): boolean {
  const { totalPages, viewportWidth, viewportHeight, forceMobile = false } = params;
  if (totalPages < 2) return false;
  if (forceMobile) {
    return viewportWidth > viewportHeight;
  }
  if (viewportWidth >= 768) return true;
  return viewportWidth > viewportHeight;
}

/**
 * Formats the page indicator label for 3D Flipbook mode (e.g. `1 / 6`, `2-3 / 6`, `6 / 6`, `1-2 / 2`).
 */
export function formatFlipbookPageLabel(params: {
  currentPage: number;
  totalPages: number;
  isTwoPageSpread: boolean;
}): string {
  const { currentPage, totalPages, isTwoPageSpread } = params;
  if (totalPages <= 0) return `${currentPage} / 1`;
  if (!isTwoPageSpread || totalPages === 1) {
    return `${currentPage} / ${totalPages}`;
  }
  if (totalPages === 2) {
    return '1-2 / 2';
  }
  if (currentPage <= 1) {
    return `1 / ${totalPages}`;
  }
  if (currentPage >= totalPages && totalPages % 2 === 0) {
    return `${totalPages} / ${totalPages}`;
  }
  const left = currentPage % 2 === 0 ? currentPage : currentPage - 1;
  const right = Math.min(totalPages, left + 1);
  return left === right ? `${left} / ${totalPages}` : `${left}-${right} / ${totalPages}`;
}

export interface BookEdgeThickness {
  /** Outer left page-stack thickness in px (0 when no pages lie on the left side) */
  leftThickness: number;
  /** Outer right page-stack thickness in px (0 when no pages lie on the right side) */
  rightThickness: number;
  /** Maximum full-book stack thickness in px for this document's page count */
  maxThickness: number;
}

/**
 * Computes realistic dynamic outer page-stack thicknesses for the left and right sides
 * of the 3D flipbook based on how many physical leaves sit on each side of the spine.
 *
 * Examples (6-page book, 3 leaves, maxThickness = 12px):
 * - Page 1 (Front Cover): left 0px, right 12px
 * - Spread 2-3: left 2px (thin), right 10px (thick)
 * - Spread 4-5: left 10px (thick), right 2px (thin)
 * - Page 6 (Back Cover): left 12px, right 0px
 */
export function computeBookEdgeThickness(params: {
  totalPages: number;
  currentPage: number;
  isTwoPageSpread: boolean;
}): BookEdgeThickness {
  const { totalPages, currentPage, isTwoPageSpread } = params;

  if (totalPages <= 1) {
    return { leftThickness: 0, rightThickness: 0, maxThickness: 0 };
  }

  const safePage = clamp(Math.round(currentPage), 1, totalPages);

  // Single-page (mobile vertical) mode: show remaining stack depth on the right edge only
  if (!isTwoPageSpread) {
    const maxSingle = Math.min(14, Math.max(4, Math.round(3 + Math.sqrt(totalPages - 1) * 2.5)));
    const remainingRatio = (totalPages - safePage) / Math.max(1, totalPages - 1);
    const rightThickness =
      safePage >= totalPages ? 0 : Math.max(2, Math.round(remainingRatio * maxSingle));
    return {
      leftThickness: 0,
      rightThickness,
      maxThickness: maxSingle,
    };
  }

  // Two-page spread of an exact 2-page single-leaf pamphlet (Page 1 left, Page 2 right)
  if (totalPages === 2) {
    return { leftThickness: 2, rightThickness: 2, maxThickness: 4 };
  }

  const totalLeaves = Math.ceil(totalPages / 2);
  const maxThickness = Math.min(18, Math.round(6 + Math.sqrt(totalLeaves - 1) * 4.2));

  // Solo Front Cover (Page 1 on right, nothing on left)
  if (safePage <= 1) {
    return { leftThickness: 0, rightThickness: maxThickness, maxThickness };
  }

  // Solo Back Cover for even-page books (Page N on left, nothing on right)
  if (safePage >= totalPages && totalPages % 2 === 0) {
    return { leftThickness: maxThickness, rightThickness: 0, maxThickness };
  }

  // Open interior 2-page spread
  const leftPageNum = safePage % 2 === 0 ? safePage : safePage - 1;
  const leftLeaves = Math.max(1, Math.ceil(leftPageNum / 2));
  const rightLeaves = Math.max(1, totalLeaves - leftLeaves);

  const minOpenEdge = 2;
  const maxOpenEdge = Math.max(minOpenEdge, maxThickness - 2);

  const computeOpenSide = (leaves: number): number => {
    if (totalLeaves <= 2) {
      return Math.round((minOpenEdge + maxOpenEdge) / 2);
    }
    const ratio = clamp((leaves - 1) / (totalLeaves - 2), 0, 1);
    return Math.round(minOpenEdge + ratio * (maxOpenEdge - minOpenEdge));
  };

  return {
    leftThickness: computeOpenSide(leftLeaves),
    rightThickness: computeOpenSide(rightLeaves),
    maxThickness,
  };
}

/**
 * Detects compact mobile landscape viewports (rotated phones where height is short
 * and width is below desktop breakpoints) so the viewer can reclaim vertical chrome
 * by shifting controls into sleek floating side rails.
 */
export function resolveIsCompactMobileLandscape(params: {
  viewportWidth: number;
  viewportHeight: number;
  forceMobile?: boolean;
}): boolean {
  const { viewportWidth, viewportHeight, forceMobile = false } = params;
  if (viewportWidth <= 0 || viewportHeight <= 0) return false;
  if (viewportWidth <= viewportHeight) return false;
  return viewportHeight <= 500 && (forceMobile || viewportWidth < 1024);
}

export interface FlipbookStageDimensions {
  bookWidth: number;
  bookHeight: number;
  pageWidth: number;
  padTop: number;
  padBottom: number;
  padX: number;
  verticalBreathingRoom: number;
  isVeryCompactHeight: boolean;
  isMobileSinglePage: boolean;
}

/**
 * Computes responsive 3D flipbook stage padding and page dimensions across Desktop,
 * Mobile Portrait, and Compact Mobile Landscape viewports.
 *
 * On rotated phones (`isCompactLandscape`), top/bottom chrome moves into floating
 * side rails (`padX = 60px`), reclaiming vertical height so pages render ~2.2x–2.5x
 * larger in area with zero toolbar overlap.
 */
export function computeFlipbookStageDimensions(params: {
  containerWidth: number;
  containerHeight: number;
  singlePageRatio: number;
  isTwoPageSpread: boolean;
  isLandscapeDoc: boolean;
  isCompactLandscape?: boolean;
}): FlipbookStageDimensions {
  const {
    containerWidth,
    containerHeight,
    singlePageRatio,
    isTwoPageSpread,
    isLandscapeDoc,
    isCompactLandscape = false,
  } = params;

  const safeRatio =
    Number.isFinite(singlePageRatio) && singlePageRatio > 0.1
      ? singlePageRatio
      : isLandscapeDoc
        ? 1.414
        : 0.707;

  const isVeryCompactHeight = !isCompactLandscape && containerHeight < 450;
  const isMobileSinglePage = !isTwoPageSpread && !isVeryCompactHeight && !isCompactLandscape;

  const padTop = isCompactLandscape ? 8 : isVeryCompactHeight ? 8 : isMobileSinglePage ? 12 : 20;
  const padBottom = isCompactLandscape
    ? 14
    : isVeryCompactHeight
      ? 68
      : isMobileSinglePage
        ? 72
        : 88;
  const padX = isCompactLandscape ? 60 : isVeryCompactHeight ? 16 : isMobileSinglePage ? 10 : 24;
  const verticalBreathingRoom = isCompactLandscape
    ? 4
    : isVeryCompactHeight
      ? 20
      : isMobileSinglePage
        ? 16
        : 36;

  let bookWidth: number;
  let bookHeight: number;

  if (isTwoPageSpread) {
    const availW = Math.max(220, containerWidth - padX * 2);
    const availH = Math.max(130, containerHeight - padTop - padBottom - verticalBreathingRoom);
    const spreadRatio = safeRatio * 2;
    const maxHeightCap = isCompactLandscape ? availH : isLandscapeDoc ? 580 : 640;
    let targetH = Math.min(availH, maxHeightCap);
    let targetW = targetH * spreadRatio;

    const widthBudget = isCompactLandscape ? availW : availW * 0.98;
    if (targetW > widthBudget) {
      targetW = widthBudget;
      targetH = targetW / spreadRatio;
    }
    bookWidth = Math.round(targetW);
    bookHeight = Math.round(targetH);
  } else {
    const availW = Math.max(220, containerWidth - padX * 2);
    const availH = Math.max(160, containerHeight - padTop - padBottom - verticalBreathingRoom);
    const maxHeightCap = isCompactLandscape ? availH : isLandscapeDoc ? 560 : 680;
    let targetH = Math.min(availH, maxHeightCap);
    let targetW = targetH * safeRatio;

    if (targetW > availW) {
      targetW = availW;
      targetH = targetW / safeRatio;
    }
    bookWidth = Math.round(targetW);
    bookHeight = Math.round(targetH);
  }

  const pageWidth = isTwoPageSpread ? Math.round(bookWidth / 2) : bookWidth;
  if (isTwoPageSpread) {
    bookWidth = pageWidth * 2;
  }

  return {
    bookWidth,
    bookHeight,
    pageWidth,
    padTop,
    padBottom,
    padX,
    verticalBreathingRoom,
    isVeryCompactHeight,
    isMobileSinglePage,
  };
}

/**
 * Clamps zoom pan coordinates so zoomed pages remain reachable across their full edges
 * (accounting for optional floating side/bottom rail insets) without drifting off-screen.
 */
export function clampZoomPanOffset(params: {
  panX: number;
  panY: number;
  contentWidth: number;
  contentHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  zoom: number;
  safeInsetX?: number;
  safeInsetY?: number;
}): { x: number; y: number } {
  const {
    panX,
    panY,
    contentWidth,
    contentHeight,
    viewportWidth,
    viewportHeight,
    zoom,
    safeInsetX = 0,
    safeInsetY = 0,
  } = params;

  if (!Number.isFinite(zoom) || zoom <= 1.001) {
    return { x: 0, y: 0 };
  }

  const usableW = Math.max(80, viewportWidth - safeInsetX * 2);
  const usableH = Math.max(80, viewportHeight - safeInsetY * 2);

  const maxX = Math.max(0, Math.ceil((contentWidth * zoom - usableW) / 2));
  const maxY = Math.max(0, Math.ceil((contentHeight * zoom - usableH) / 2));

  return {
    x: Math.round(clamp(Number.isFinite(panX) ? panX : 0, -maxX, maxX)),
    y: Math.round(clamp(Number.isFinite(panY) ? panY : 0, -maxY, maxY)),
  };
}

/**
 * Splits a flipbook page indicator into stacked primary + total strings (e.g. `2-3` & `4`)
 * for compact mobile landscape side-rail badges.
 */
export function formatCompactPageCounter(params: {
  currentPage: number;
  totalPages: number;
  isTwoPageSpread: boolean;
}): { primary: string; total: string } {
  const label = formatFlipbookPageLabel(params);
  const parts = label.split('/').map((part) => part.trim());
  return {
    primary: parts[0] || String(params.currentPage),
    total: parts[1] || String(Math.max(1, params.totalPages)),
  };
}
