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
  kind: 'base' | 'nav' | 'layer' | 'lock';
  tab?: AppTab;
  courseId?: string | null;
  layerId?: string;
}

interface HistoryContextValue {
  registerLayer: (entry: LayerEntry) => void;
  updateLayer: (entry: LayerEntry) => void;
  unregisterLayer: (id: string, allowWhileLocked: boolean) => void;
}

const HistoryNavigationContext = createContext<HistoryContextValue | null>(null);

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
  item: { kind: 'base' | 'nav'; nav: NavEntry } | { kind: 'layer' | 'lock'; layerId: string }
): LgdHistoryState {
  if (!('nav' in item)) {
    return {
      __lgdNav: true,
      sessionId,
      index,
      kind: item.kind,
      layerId: item.layerId,
    };
  }
  return {
    __lgdNav: true,
    sessionId,
    index,
    kind: item.kind,
    tab: item.nav.tab,
    courseId: item.nav.courseId,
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
  children: React.ReactNode;
}

export const HistoryNavigationProvider: React.FC<HistoryNavigationProviderProps> = ({
  activeTab,
  selectedCourseId,
  isLocked,
  onNavigateState,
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

  // Logical navigation trail starts at Tab 1 ('schedule', null)
  const navTrailRef = useRef<NavEntry[]>([{ tab: 'schedule', courseId: null }]);
  const layersRef = useRef<LayerEntry[]>([]);
  const lockLayersRef = useRef<LayerEntry[]>([]);

  // Browser history synchronization tracking
  const initializedRef = useRef<boolean>(false);
  const browserIndexRef = useRef<number>(0);
  const lockedBaseIndexRef = useRef<number>(0);
  const lastTopStateRef = useRef<LgdHistoryState>({
    __lgdNav: true,
    sessionId: sessionIdRef.current,
    index: 0,
    kind: 'base',
    tab: 'schedule',
    courseId: null,
  });

  if (prevLockedRef.current !== isLocked) {
    if (isLocked) {
      lockedBaseIndexRef.current = browserIndexRef.current;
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

  const getDesiredStack = useCallback((): Array<
    { kind: 'base' | 'nav'; nav: NavEntry } | { kind: 'layer' | 'lock'; layerId: string }
  > => {
    if (isLockedRef.current) {
      const baseLen = lockedBaseIndexRef.current + 1;
      const lockedItems: Array<
        { kind: 'base' | 'nav'; nav: NavEntry } | { kind: 'layer' | 'lock'; layerId: string }
      > = [];
      for (let i = 0; i < baseLen; i += 1) {
        if (i === 0) {
          lockedItems.push({ kind: 'base', nav: { tab: 'schedule', courseId: null } });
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

    const items: Array<
      { kind: 'base' | 'nav'; nav: NavEntry } | { kind: 'layer' | 'lock'; layerId: string }
    > = navTrailRef.current.map((nav, idx) => ({
      kind: idx === 0 ? 'base' : 'nav',
      nav,
    }));

    const normalLayers = getSortedNormalLayers();
    for (const layer of normalLayers) {
      items.push({ kind: 'layer', layerId: layer.id });
    }

    return items;
  }, [getSortedNormalLayers, getSortedLockLayers]);

  const reconcileNow = useCallback(() => {
    reconcileQueuedRef.current = false;
    if (typeof window === 'undefined' || !window.history) return;

    // Wait until a pending programmatic history.go(-N) settles via popstate
    if (awaitingPopTargetRef.current !== null) return;

    const sessionId = sessionIdRef.current;

    if (!initializedRef.current) {
      initializedRef.current = true;
      const baseState = buildStateFromDesired(sessionId, 0, {
        kind: 'base',
        nav: { tab: 'schedule', courseId: null },
      });
      const existing =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as Record<string, unknown>)
          : {};
      try {
        window.history.replaceState({ ...existing, ...baseState }, '');
      } catch {}
      browserIndexRef.current = 0;
      lockedBaseIndexRef.current = 0;
      lastTopStateRef.current = baseState;
    }

    const desired = getDesiredStack();
    const targetIndex = Math.max(0, desired.length - 1);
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

    // Same depth: ensure top state metadata matches desired top entry
    const desiredTopState = buildStateFromDesired(sessionId, targetIndex, desired[targetIndex]);
    lastTopStateRef.current = desiredTopState;
    if (!statesEqual(window.history.state, desiredTopState)) {
      try {
        const preserve =
          targetIndex === 0 && window.history.state && typeof window.history.state === 'object'
            ? (window.history.state as Record<string, unknown>)
            : {};
        window.history.replaceState({ ...preserve, ...desiredTopState }, '');
      } catch {}
    }
  }, [getDesiredStack]);

  const scheduleReconcile = useCallback(() => {
    if (reconcileQueuedRef.current) return;
    reconcileQueuedRef.current = true;
    queueMicrotask(() => {
      reconcileNow();
    });
  }, [reconcileNow]);

  // Ensure initial base history entry exists immediately on mount
  useEffect(() => {
    reconcileNow();
  }, [reconcileNow]);

  // Synchronize Tab & Course Detail navigation into navTrailRef (ignored while locked)
  useEffect(() => {
    if (isLocked) return;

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

    // Deduplicate prior non-base entry so tab history stays concise and predictable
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

      // 2. App Lock protection: NEVER unlock or touch background modals/tabs while locked
      if (isLockedRef.current) {
        const lockLayers = getSortedLockLayers();
        const lockedTopIndex = lockedBaseIndexRef.current + lockLayers.length;

        if (lockLayers.length > 0 && incomingIndex < lockedTopIndex) {
          const topLockLayer = lockLayers[lockLayers.length - 1];
          browserIndexRef.current = Math.max(0, incomingIndex);
          lockLayersRef.current = lockLayersRef.current.filter((l) => l.id !== topLockLayer.id);
          topLockLayer.onClose();
          scheduleReconcile();
          return;
        }

        // Block navigating backwards behind locked background state
        if (incomingIndex < lockedTopIndex && lockedTopIndex > 0) {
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

      const desiredTopIndex = Math.max(
        0,
        navTrailRef.current.length + layersRef.current.length - 1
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
          const topLayer = sortedLayers[sortedLayers.length - 1];
          layersRef.current = layersRef.current.filter((l) => l.id !== topLayer.id);
          topLayer.onClose();
          scheduleReconcile();
          return;
        }

        // Priority 2: Return to previous View / Tab (eventually Tab 1 'schedule')
        if (navTrailRef.current.length > 1) {
          navTrailRef.current = navTrailRef.current.slice(0, -1);
          const target = navTrailRef.current[navTrailRef.current.length - 1];
          onNavigateStateRef.current(target.tab, target.courseId);
          scheduleReconcile();
          return;
        }

        // Fallback safety: if somehow on non-Tab 1 while at base stack, return to Tab 1
        if (activeTabRef.current !== 'schedule' || selectedCourseIdRef.current !== null) {
          navTrailRef.current = [{ tab: 'schedule', courseId: null }];
          onNavigateStateRef.current('schedule', null);
          if (incomingIndex < 0) {
            const baseState = buildStateFromDesired(sessionId, 0, {
              kind: 'base',
              nav: { tab: 'schedule', courseId: null },
            });
            try {
              window.history.pushState(baseState, '');
              browserIndexRef.current = 0;
              lastTopStateRef.current = baseState;
            } catch {}
          } else {
            scheduleReconcile();
          }
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (awaitingPopTimerRef.current !== null) {
        window.clearTimeout(awaitingPopTimerRef.current);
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
      // Do NOT alter browser history when unmounting background components due to locking
      if (!isLockedRef.current) {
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
