export interface FloatingPosition {
  x: number;
  y: number;
}

export interface FloatingSize {
  width: number;
  height: number;
}

export interface FloatingViewport {
  width: number;
  height: number;
}

export interface FloatingWindowPrefs {
  compactHeight: boolean;
  translucent: boolean;
}

export const AI_FLOATING_POS_STORAGE_KEY = 'lgd_hung_ai_floating_pos_v1';
export const AI_FLOATING_PREFS_STORAGE_KEY = 'lgd_hung_ai_floating_prefs_v1';
export const FLOATING_MIN_VISIBLE_HEADER_PX = 48;

export function getFloatingPanelSize(
  viewport: FloatingViewport,
  options: { minimized: boolean; compactHeight: boolean }
): FloatingSize {
  const safeVw = Math.max(280, Math.round(viewport.width));
  const safeVh = Math.max(240, Math.round(viewport.height));

  if (options.minimized) {
    return {
      width: Math.min(safeVw - 24, 280),
      height: 48,
    };
  }

  const width =
    safeVw < 640
      ? Math.min(safeVw - 24, 380)
      : Math.min(safeVw - 32, 356);

  const maxAllowedHeight = Math.max(200, safeVh - 24);
  const targetHeight =
    safeVw < 640
      ? options.compactHeight
        ? Math.min(250, Math.max(200, Math.floor(safeVh * 0.36)))
        : Math.min(360, Math.max(240, Math.floor(safeVh * 0.54)))
      : options.compactHeight
      ? Math.min(270, Math.max(210, Math.floor(safeVh * 0.38)))
      : Math.min(410, Math.max(280, Math.floor(safeVh * 0.6)));

  return {
    width,
    height: Math.min(targetHeight, maxAllowedHeight),
  };
}

export function clampFloatingPosition(
  pos: FloatingPosition,
  panelSize: FloatingSize,
  viewport: FloatingViewport,
  margin = 8
): FloatingPosition {
  const maxX = Math.max(margin, viewport.width - panelSize.width - margin);
  const effectiveHeight = Math.max(
    FLOATING_MIN_VISIBLE_HEADER_PX,
    Math.min(panelSize.height, viewport.height - margin * 2)
  );
  const maxY = Math.max(margin, viewport.height - effectiveHeight - margin);

  const rawX = Number.isFinite(pos.x) ? pos.x : margin;
  const rawY = Number.isFinite(pos.y) ? pos.y : margin;

  return {
    x: Math.round(Math.min(Math.max(rawX, margin), maxX)),
    y: Math.round(Math.min(Math.max(rawY, margin), maxY)),
  };
}

export function getDefaultFloatingPosition(
  panelSize: FloatingSize,
  viewport: FloatingViewport,
  margin = 8
): FloatingPosition {
  const bottomOffset = viewport.width < 640 ? 78 : 84;
  const preferredX =
    viewport.width < 640
      ? Math.round((viewport.width - panelSize.width) / 2)
      : viewport.width - panelSize.width - 20;
  const preferredY = viewport.height - panelSize.height - bottomOffset;

  return clampFloatingPosition(
    { x: preferredX, y: preferredY },
    panelSize,
    viewport,
    margin
  );
}

export function loadSavedFloatingPosition(
  storage: Pick<Storage, 'getItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : null
): FloatingPosition | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(AI_FLOATING_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FloatingPosition> | null;
    if (
      !parsed ||
      typeof parsed.x !== 'number' ||
      typeof parsed.y !== 'number' ||
      !Number.isFinite(parsed.x) ||
      !Number.isFinite(parsed.y)
    ) {
      return null;
    }
    return { x: parsed.x, y: parsed.y };
  } catch {
    return null;
  }
}

export function saveFloatingPosition(
  pos: FloatingPosition,
  storage: Pick<Storage, 'setItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : null
): void {
  if (!storage) return;
  try {
    storage.setItem(
      AI_FLOATING_POS_STORAGE_KEY,
      JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) })
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function loadSavedFloatingPrefs(
  storage: Pick<Storage, 'getItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : null
): FloatingWindowPrefs {
  const defaults: FloatingWindowPrefs = { compactHeight: false, translucent: false };
  if (!storage) return defaults;
  try {
    const raw = storage.getItem(AI_FLOATING_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<FloatingWindowPrefs> | null;
    return {
      compactHeight: Boolean(parsed?.compactHeight),
      translucent: Boolean(parsed?.translucent),
    };
  } catch {
    return defaults;
  }
}

export function saveFloatingPrefs(
  prefs: FloatingWindowPrefs,
  storage: Pick<Storage, 'setItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : null
): void {
  if (!storage) return;
  try {
    storage.setItem(AI_FLOATING_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}
