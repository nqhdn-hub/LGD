import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
} from 'react';
import type { AppTab } from '../types/schedule';

interface NavEntry {
  tab: AppTab;
  courseId: string | null;
}

interface LayerEntry {
  id: string;
  priority: number;
  order: number;
  allowWhileLocked: boolean;
  onClose: () => void;
}

interface LgdHistoryState {
  __lgdNav: true;
  sessionId: string;
  index: number;
  kind: 'exit' | 'rootGuard' | 'nav' | 'layer' | 'lock';
  rootGuard?: boolean;
  tab?: AppTab;
  courseId?: string | null;
  layerId?: string;
}

type DesiredItem =
  | { kind: 'exit' }
  | { kind: 'rootGuard'; nav: NavEntry }
  | { kind: 'nav'; nav: NavEntry }
  | { kind: 'layer' | 'lock'; layerId: string };

interface HistoryContextValue {
  registerLayer: (entry: LayerEntry) => void;
  updateLayer: (entry: LayerEntry) => void;
  unregisterLayer: (id: string, allowWhileLocked: boolean) => void;
}

const HistoryNavigationContext = createContext<HistoryContextValue | null>(null);

const DOUBLE_BACK_EXIT_WINDOW_MS = 2000;
const DOUBLE_BACK_EXIT_MESSAGE = 'Nhấn quay lại lần nữa để thoát';

function createSessionId(): string {
  return `lgd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function isLgdState(state: unknown, sessionId: string): state is LgdHistoryState {
  if (!state || typeof state !== 'object') return false;
  const candidate = state as Partial<LgdHistoryState>;
  return (
    candidate.__lgdNav === true &&
    candidate.sessionId === sessionId &&
    typeof candidate.index === 'number'
  );
}

function sameNavEntry(a: NavEntry, b: NavEntry): boolean {
  return a.tab === b.tab && a.courseId === b.courseId;
}

function buildStateFromDesired(
  sessionId: string,
  index: number,
  item: DesiredItem
): LgdHistoryState {
  if (item.kind === 'exit') {
    return {
      __lgdNav: true,
      sessionId,
      index,
      kind: 'exit',
    };
  }
  if (item.kind === 'rootGuard') {
    return {
      __lgdNav: true,
      sessionId,
      index,
      kind: 'rootGuard',
      rootGuard: true,
      tab: item.nav.tab,
      courseId: item.nav.courseId,
    };
  }
  if (item.kind === 'nav') {
    return {
      __lgdNav: true,
      sessionId,
      index,
      kind: 'nav',
      tab: item.nav.tab,
      courseId: item.nav.courseId,
    };
  }
  return {
    __lgdNav: true,
    sessionId,
    index,
    kind: item.kind,
    layerId: item.layerId,
  };
}

function statesEqual(a: unknown, b: LgdHistoryState): boolean {
  if (!a || typeof a !== 'object') return false;
  const cur = a as Partial<LgdHistoryState>;
  return (
    cur.__lgdNav === true &&
    cur.sessionId === b.sessionId &&
    cur.index === b.index &&
    cur.kind === b.kind &&
    cur.rootGuard === b.rootGuard &&
    cur.tab === b.tab &&
    cur.courseId === b.courseId &&
    cur.layerId === b.layerId
  );
}

export interface HistoryNavigationProviderProps {
  activeTab: AppTab;
  selectedCourseId: string | null;
  isLocked: boolean;
  onNavigateState: (tab: AppTab, courseId: string | null) => void;
  onShowExitToast?: (message: string, durationMs: number) => void;
  children: React.ReactNode;
}

export const HistoryNavigationProvider: React.FC<HistoryNavigationProviderProps> = ({
  activeTab,
  selectedCourseId,
  isLocked,
  onNavigateState,
  onShowExitToast,
  children,
}) => {
  const sessionIdRef = useRef<string>(createSessionId());
  const isLockedRef = useRef<boolean>(isLocked);
  const prevLockedRef = useRef<boolean>(isLocked);
  isLockedRef.current = isLocked;

  const activeTabRef = useRef<AppTab>(activeTab);
  activeTabRef.current = activeTab;

  const selectedCourseIdRef = useRef<string | null>(selectedCourseId);
  selectedCourseIdRef.current = selectedCourseId;

  const onNavigateStateRef = useRef(onNavigateState);
  onNavigateStateRef.current = onNavigateState;

  const onShowExitToastRef = useRef(onShowExitToast);
  onShowExitToastRef.current = onShowExitToast;

  // Logical navigation trail starts at Tab 1 ('schedule', null) anchored at index 1 (rootGuard)
  const navTrailRef = useRef<NavEntry[]>(
    (() => {
      const base: NavEntry[] = [{ tab: 'schedule', courseId: null }];
      if (activeTab === 'courses' && selectedCourseId) {
        base.push({ tab: 'courses', courseId: null });
        base.push({ tab: 'courses', courseId: selectedCourseId });
      } else if (activeTab !== 'schedule') {
        base.push({ tab: activeTab, courseId: null });
      }
      return base;
    })()
  );
  const layersRef = useRef<LayerEntry[]>([]);
  const lockLayersRef = useRef<LayerEntry[]>([]);

  // Browser history synchronization tracking:
  // index 0 = exit anchor, index 1 = rootGuard anchor, index 2+ = sub-tabs/course detail/modals
  const initializedRef = useRef<boolean>(false);
  const browserIndexRef = useRef<number>(0);
  const lockedBaseIndexRef = useRef<number>(1);
  const lastBackTimeRef = useRef<number>(0);
  const exitingRef = useRef<boolean>(false);
  const exitingResetTimerRef = useRef<number | null>(null);

  const lastTopStateRef = useRef<LgdHistoryState>({
    __lgdNav: true,
    sessionId: sessionIdRef.current,
    index: 1,
    kind: 'rootGuard',
    rootGuard: true,
    tab: 'schedule',
    courseId: null,
  });

  const isHandlingPopStateRef = useRef<boolean>(false);
  const popstateGuardTimerRef = useRef<number | null>(null);

  if (prevLockedRef.current !== isLocked) {
    if (isLocked) {
      lockedBaseIndexRef.current = Math.max(1, browserIndexRef.current);
      lastBackTimeRef.current = 0;
    }
    prevLockedRef.current = isLocked;
  }

  const awaitingPopTargetRef = useRef<number | null>(null);
  const awaitingPopTimerRef = useRef<number | null>(null);
  const reconcileQueuedRef = useRef<boolean>(false);

  const getSortedNormalLayers = useCallback(() => {
    return [...layersRef.current].sort((a, b) =>
      a.priority !== b.priority ? a.priority - b.priority : a.order - b.order
    );
  }, []);

  const getSortedLockLayers = useCallback(() => {
    return [...lockLayersRef.current].sort((a, b) =>
      a.priority !== b.priority ? a.priority - b.priority : a.order - b.order
    );
  }, []);

  const getDesiredStack = useCallback((): DesiredItem[] => {
    if (isLockedRef.current) {
      const baseLen = Math.max(2, lockedBaseIndexRef.current + 1);
      const lockedItems: DesiredItem[] = [{ kind: 'exit' }];
      for (let i = 1; i < baseLen; i += 1) {
        if (i === 1) {
          lockedItems.push({ kind: 'rootGuard', nav: { tab: 'schedule', courseId: null } });
        } else {
          lockedItems.push({ kind: 'lock', layerId: `locked_bg_${i}` });
        }
      }
      const lockLayers = getSortedLockLayers();
      for (const layer of lockLayers) {
        lockedItems.push({ kind: 'lock', layerId: layer.id });
      }
      return lockedItems;
    }

    const items: DesiredItem[] = [{ kind: 'exit' }];
    navTrailRef.current.forEach((nav, idx) => {
      items.push({
        kind: idx === 0 ? 'rootGuard' : 'nav',
        nav,
      });
    });

    const normalLayers = getSortedNormalLayers();
    for (const layer of normalLayers) {
      items.push({ kind: 'layer', layerId: layer.id });
    }

    return items;
  }, [getSortedNormalLayers, getSortedLockLayers]);

  const reconcileNow = useCallback(() => {
    reconcileQueuedRef.current = false;
    if (typeof window === 'undefined' || !window.history) return;
    if (exitingRef.current) return;

    // Wait until a pending programmatic history.go(-N) settles via popstate
    if (awaitingPopTargetRef.current !== null) return;

    const sessionId = sessionIdRef.current;

    if (!initializedRef.current) {
      initializedRef.current = true;
      const exitState = buildStateFromDesired(sessionId, 0, { kind: 'exit' });
      const existing =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as Record<string, unknown>)
          : {};
      try {
        window.history.replaceState({ ...existing, ...exitState }, '');
      } catch {}
      browserIndexRef.current = 0;
      lastTopStateRef.current = exitState;
    }

    const desired = getDesiredStack();
    const targetIndex = Math.max(1, desired.length - 1);
    const currentBrowserIndex = browserIndexRef.current;

    if (currentBrowserIndex > targetIndex) {
      const delta = currentBrowserIndex - targetIndex;
      awaitingPopTargetRef.current = targetIndex;
      if (awaitingPopTimerRef.current !== null) {
        window.clearTimeout(awaitingPopTimerRef.current);
      }
      awaitingPopTimerRef.current = window.setTimeout(() => {
        if (awaitingPopTargetRef.current !== null) {
          browserIndexRef.current = awaitingPopTargetRef.current;
          awaitingPopTargetRef.current = null;
          awaitingPopTimerRef.current = null;
          reconcileNow();
        }
      }, 180);

      try {
        window.history.go(-delta);
      } catch {
        browserIndexRef.current = targetIndex;
        awaitingPopTargetRef.current = null;
        if (awaitingPopTimerRef.current !== null) {
          window.clearTimeout(awaitingPopTimerRef.current);
          awaitingPopTimerRef.current = null;
        }
      }
      return;
    }

    if (currentBrowserIndex < targetIndex) {
      for (let i = currentBrowserIndex + 1; i <= targetIndex; i += 1) {
        const nextState = buildStateFromDesired(sessionId, i, desired[i]);
        try {
          window.history.pushState(nextState, '');
        } catch {}
        browserIndexRef.current = i;
        lastTopStateRef.current = nextState;
      }
      return;
    }

    // Same depth: ensure top state metadata matches desired top entry (never duplicate rootGuard)
    const desiredTopState = buildStateFromDesired(sessionId, targetIndex, desired[targetIndex]);
    lastTopStateRef.current = desiredTopState;
    if (!statesEqual(window.history.state, desiredTopState)) {
      try {
        window.history.replaceState(desiredTopState, '');
      } catch {}
    }
  }, [getDesiredStack]);

  // Handle bfcache page restoration via pageshow (event.persisted) using replaceState
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted && typeof window !== 'undefined' && window.history) {
        const sessionId = sessionIdRef.current;
        const desired = getDesiredStack();
        const targetIndex = Math.max(1, desired.length - 1);
        const desiredTopState = buildStateFromDesired(sessionId, targetIndex, desired[targetIndex]);
        try {
          window.history.replaceState(desiredTopState, '');
          browserIndexRef.current = targetIndex;
          lastTopStateRef.current = desiredTopState;
        } catch {}
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [getDesiredStack]);

  const scheduleReconcile = useCallback(() => {
    if (exitingRef.current || reconcileQueuedRef.current) return;
    reconcileQueuedRef.current = true;
    queueMicrotask(() => {
      reconcileNow();
    });
  }, [reconcileNow]);

  // Ensure initial exit + single rootGuard history entries exist immediately on mount
  useEffect(() => {
    reconcileNow();
  }, [reconcileNow]);

  // Synchronize Tab & Course Detail navigation into navTrailRef (ignored while locked)
  useEffect(() => {
    if (isLocked) return;

    // Any normal navigation cancels a pending exit window
    exitingRef.current = false;
    if (exitingResetTimerRef.current !== null) {
      window.clearTimeout(exitingResetTimerRef.current);
      exitingResetTimerRef.current = null;
    }

    const nextEntry: NavEntry = {
      tab: activeTab,
      courseId: activeTab === 'courses' ? selectedCourseId : null,
    };

    const trail = navTrailRef.current;
    const currentTop = trail[trail.length - 1];

    if (sameNavEntry(currentTop, nextEntry)) {
      scheduleReconcile();
      return;
    }

    lastBackTimeRef.current = 0;

    if (nextEntry.tab === 'schedule' && !nextEntry.courseId) {
      navTrailRef.current = [{ tab: 'schedule', courseId: null }];
      scheduleReconcile();
      return;
    }

    if (trail.length >= 2 && sameNavEntry(trail[trail.length - 2], nextEntry)) {
      navTrailRef.current = trail.slice(0, -1);
      scheduleReconcile();
      return;
    }

    // Deduplicate prior non-base entry so tab history stays concise and never duplicates rootGuard
    const dedupedTail = trail.slice(1).filter((item) => !sameNavEntry(item, nextEntry));
    navTrailRef.current = [trail[0], ...dedupedTail, nextEntry];
    scheduleReconcile();
  }, [activeTab, selectedCourseId, isLocked, scheduleReconcile]);

  // Reconcile when lock status changes
  useEffect(() => {
    if (!isLocked) {
      lockLayersRef.current = [];
    }
    scheduleReconcile();
  }, [isLocked, scheduleReconcile]);

  // Central popstate handler (Android Back / Browser Back)
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (exitingRef.current) return;

      isHandlingPopStateRef.current = true;
      if (popstateGuardTimerRef.current !== null) {
        window.clearTimeout(popstateGuardTimerRef.current);
      }
      popstateGuardTimerRef.current = window.setTimeout(() => {
        isHandlingPopStateRef.current = false;
        popstateGuardTimerRef.current = null;
      }, 300);

      const sessionId = sessionIdRef.current;
      const incomingState = event.state;
      const incomingIndex = isLgdState(incomingState, sessionId) ? incomingState.index : -1;

      // 1. Completion of our own programmatic history.go(-delta)
      if (awaitingPopTargetRef.current !== null) {
        const expected = awaitingPopTargetRef.current;
        awaitingPopTargetRef.current = null;
        if (awaitingPopTimerRef.current !== null) {
          window.clearTimeout(awaitingPopTimerRef.current);
          awaitingPopTimerRef.current = null;
        }
        browserIndexRef.current = incomingIndex >= 0 ? incomingIndex : expected;
        scheduleReconcile();
        return;
      }

      // 2. Priority 0 — PIN Lock Screen: NEVER unlock or allow Back past lock screen
      if (isLockedRef.current) {
        const lockLayers = getSortedLockLayers();
        const lockedTopIndex = Math.max(1, lockedBaseIndexRef.current) + lockLayers.length;

        if (lockLayers.length > 0 && incomingIndex < lockedTopIndex) {
          const topLockLayer = lockLayers[lockLayers.length - 1];
          browserIndexRef.current = Math.max(0, incomingIndex);
          lockLayersRef.current = lockLayersRef.current.filter((l) => l.id !== topLockLayer.id);
          topLockLayer.onClose();
          scheduleReconcile();
          return;
        }

        if (incomingIndex < lockedTopIndex) {
          try {
            window.history.pushState(lastTopStateRef.current, '');
            browserIndexRef.current = lastTopStateRef.current.index;
          } catch {}
        } else {
          browserIndexRef.current = Math.max(0, incomingIndex);
          scheduleReconcile();
        }
        return;
      }

      // Logical top index is 1 (rootGuard) + sub-tabs + open modals
      const desiredTopIndex = Math.max(
        1,
        navTrailRef.current.length + layersRef.current.length
      );

      // 3. Browser Forward button pressed beyond current UI stack -> snap back
      if (incomingIndex > desiredTopIndex) {
        browserIndexRef.current = incomingIndex;
        scheduleReconcile();
        return;
      }

      // 4. User pressed Back
      if (incomingIndex < desiredTopIndex) {
        browserIndexRef.current = Math.max(0, incomingIndex);

        // Priority 1: Close top-most Modal / Popup / Bottom Sheet / Confirmation
        const sortedLayers = getSortedNormalLayers();
        if (sortedLayers.length > 0) {
          lastBackTimeRef.current = 0;
          const topLayer = sortedLayers[sortedLayers.length - 1];
          layersRef.current = layersRef.current.filter((l) => l.id !== topLayer.id);
          topLayer.onClose();
          scheduleReconcile();
          return;
        }

        // Priority 2: Return to previous view / Tab 1 ('schedule')
        if (navTrailRef.current.length > 1) {
          lastBackTimeRef.current = 0;
          navTrailRef.current = navTrailRef.current.slice(0, -1);
          const target = navTrailRef.current[navTrailRef.current.length - 1];
          onNavigateStateRef.current(target.tab, target.courseId);
          scheduleReconcile();
          return;
        }

        if (activeTabRef.current !== 'schedule' || selectedCourseIdRef.current !== null) {
          lastBackTimeRef.current = 0;
          navTrailRef.current = [{ tab: 'schedule', courseId: null }];
          onNavigateStateRef.current('schedule', null);
          scheduleReconcile();
          return;
        }

        // Priority 3: At Tab 1 with no modals open -> Double-Back within 2s to exit
        const now = Date.now();
        if (
          lastBackTimeRef.current > 0 &&
          now - lastBackTimeRef.current <= DOUBLE_BACK_EXIT_WINDOW_MS
        ) {
          lastBackTimeRef.current = 0;
          exitingRef.current = true;
          if (exitingResetTimerRef.current !== null) {
            window.clearTimeout(exitingResetTimerRef.current);
          }
          exitingResetTimerRef.current = window.setTimeout(() => {
            exitingRef.current = false;
            exitingResetTimerRef.current = null;
          }, 1200);
          try {
            window.history.back();
          } catch {}
          return;
        }

        // First Back at Tab 1: record timestamp, show 2s toast, re-push rootGuard anchor
        lastBackTimeRef.current = now;
        onShowExitToastRef.current?.(DOUBLE_BACK_EXIT_MESSAGE, DOUBLE_BACK_EXIT_WINDOW_MS);
        const rootGuardState = buildStateFromDesired(sessionId, 1, {
          kind: 'rootGuard',
          nav: { tab: 'schedule', courseId: null },
        });
        try {
          window.history.pushState(rootGuardState, '');
          browserIndexRef.current = 1;
          lastTopStateRef.current = rootGuardState;
        } catch {}
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (awaitingPopTimerRef.current !== null) {
        window.clearTimeout(awaitingPopTimerRef.current);
      }
      if (exitingResetTimerRef.current !== null) {
        window.clearTimeout(exitingResetTimerRef.current);
      }
    };
  }, [getSortedLockLayers, getSortedNormalLayers, scheduleReconcile]);

  const registerLayer = useCallback(
    (entry: LayerEntry) => {
      if (entry.allowWhileLocked) {
        if (!isLockedRef.current) return;
        const exists = lockLayersRef.current.some((l) => l.id === entry.id);
        lockLayersRef.current = exists
          ? lockLayersRef.current.map((l) => (l.id === entry.id ? entry : l))
          : [...lockLayersRef.current, entry];
        scheduleReconcile();
        return;
      }

      if (isLockedRef.current) return;
      exitingRef.current = false;
      lastBackTimeRef.current = 0;
      const exists = layersRef.current.some((l) => l.id === entry.id);
      layersRef.current = exists
        ? layersRef.current.map((l) => (l.id === entry.id ? entry : l))
        : [...layersRef.current, entry];
      scheduleReconcile();
    },
    [scheduleReconcile]
  );

  const updateLayer = useCallback((entry: LayerEntry) => {
    const targetRef = entry.allowWhileLocked ? lockLayersRef : layersRef;
    const idx = targetRef.current.findIndex((l) => l.id === entry.id);
    if (idx >= 0) {
      targetRef.current[idx] = entry;
    }
  }, []);

  const unregisterLayer = useCallback(
    (id: string, allowWhileLocked: boolean) => {
      if (allowWhileLocked) {
        const had = lockLayersRef.current.some((l) => l.id === id);
        if (!had) return;
        lockLayersRef.current = lockLayersRef.current.filter((l) => l.id !== id);
        scheduleReconcile();
        return;
      }

      const had = layersRef.current.some((l) => l.id === id);
      if (!had) return;
      layersRef.current = layersRef.current.filter((l) => l.id !== id);
      // Do NOT alter browser history when unmounting background components due to locking,
      // or if unmounting was triggered by a popstate back navigation event.
      if (!isLockedRef.current && !isHandlingPopStateRef.current) {
        scheduleReconcile();
      }
    },
    [scheduleReconcile]
  );

  const contextValue = useRef<HistoryContextValue>({
    registerLayer,
    updateLayer,
    unregisterLayer,
  }).current;
  contextValue.registerLayer = registerLayer;
  contextValue.updateLayer = updateLayer;
  contextValue.unregisterLayer = unregisterLayer;

  return React.createElement(
    HistoryNavigationContext.Provider,
    { value: contextValue },
    children
  );
};

let nextLayerOrder = 1;

export interface UseHistoryLayerOptions {
  priority?: number;
  allowWhileLocked?: boolean;
}

/**
 * Registers an open modal / bottom sheet / popup / confirmation with the History API stack.
 * Pressing Android Back closes the top-most active layer cleanly before switching tabs or exiting.
 */
export function useHistoryLayer(
  open: boolean,
  onClose: () => void,
  options?: UseHistoryLayerOptions
): void {
  const ctx = useContext(HistoryNavigationContext);
  const layerId = useId();
  const orderRef = useRef<number>(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const priority = options?.priority ?? 0;
  const allowWhileLocked = options?.allowWhileLocked ?? false;

  useEffect(() => {
    if (!ctx || !open) return;
    if (orderRef.current === 0) {
      orderRef.current = nextLayerOrder++;
    }
    const entry: LayerEntry = {
      id: layerId,
      priority,
      order: orderRef.current,
      allowWhileLocked,
      onClose: () => onCloseRef.current(),
    };
    ctx.registerLayer(entry);
    return () => {
      orderRef.current = 0;
      ctx.unregisterLayer(layerId, allowWhileLocked);
    };
  }, [ctx, open, layerId, priority, allowWhileLocked]);

  useEffect(() => {
    if (!ctx || !open || orderRef.current === 0) return;
    ctx.updateLayer({
      id: layerId,
      priority,
      order: orderRef.current,
      allowWhileLocked,
      onClose: () => onCloseRef.current(),
    });
  }, [ctx, open, layerId, priority, allowWhileLocked]);
}
