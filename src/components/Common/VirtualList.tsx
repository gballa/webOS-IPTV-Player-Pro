import React, { useRef, useState, useEffect } from 'react';

/** Hard ceiling on mounted item DOM nodes for low-end webOS 4.0 hardware */
export const MAX_VIRTUAL_DOM_NODES = 15;

export interface VirtualListProps<T> {
  items: T[];
  itemHeight: number;
  viewportHeight?: number;
  renderItem: (item: T, index: number, isFocused: boolean) => React.ReactNode;
  focusedIndex?: number;
  overscan?: number;
  maxDomNodes?: number;
  className?: string;
  onScroll?: (scrollTop: number) => void;
  onScrollEnd?: (scrollTop: number) => void;
  getItemKey?: (item: T, index: number) => string;
}

export function VirtualList<T>({
  items,
  itemHeight,
  viewportHeight: propViewportHeight,
  renderItem,
  focusedIndex = 0,
  overscan = 2,
  maxDomNodes = MAX_VIRTUAL_DOM_NODES,
  className = '',
  getItemKey,
  onScroll,
  onScrollEnd,
}: VirtualListProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const scrollTopRef = useRef(0);
  const latestScrollTopRef = useRef(0);
  const [containerHeight, setContainerHeight] = useState<number>(() => propViewportHeight || 600);
  const rafRef = useRef<number | null>(null);
  const scrollEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onScrollRef = useRef(onScroll);
  const onScrollEndRef = useRef(onScrollEnd);

  onScrollRef.current = onScroll;
  onScrollEndRef.current = onScrollEnd;

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        const clientH = containerRef.current.clientHeight;
        if (clientH > 0) {
          setContainerHeight((prev) => (prev === clientH ? prev : clientH));
        }
      }
    };
    updateSize();
    window.addEventListener('resize', updateSize, { passive: true });
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  // Native { passive: true } scroll listener with rAF latching (at most 1 React state update per 16.6ms frame)
  useEffect(() => {
    const scroller = containerRef.current;
    if (!scroller) return;

    const supportsScrollEnd = typeof window !== 'undefined' && 'onscrollend' in window;

    const commitScrollEnd = () => {
      const finalSt = scroller.scrollTop;
      latestScrollTopRef.current = finalSt;
      if (Math.abs(finalSt - scrollTopRef.current) >= 1) {
        scrollTopRef.current = finalSt;
        setScrollTop(finalSt);
      }
      if (onScrollEndRef.current) {
        onScrollEndRef.current(finalSt);
      }
    };

    const handleNativeScroll = () => {
      const st = scroller.scrollTop;
      latestScrollTopRef.current = st;

      if (Math.abs(st - scrollTopRef.current) >= 1 && rafRef.current === null) {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          const nextSt = latestScrollTopRef.current;
          if (Math.abs(nextSt - scrollTopRef.current) >= 1) {
            scrollTopRef.current = nextSt;
            setScrollTop(nextSt);
            if (onScrollRef.current) {
              onScrollRef.current(nextSt);
            }
          }
        });
      }

      if (!supportsScrollEnd) {
        if (scrollEndTimerRef.current !== null) {
          clearTimeout(scrollEndTimerRef.current);
        }
        scrollEndTimerRef.current = setTimeout(() => {
          scrollEndTimerRef.current = null;
          commitScrollEnd();
        }, 100);
      }
    };

    scroller.addEventListener('scroll', handleNativeScroll, { passive: true });
    if (supportsScrollEnd) {
      scroller.addEventListener('scrollend', commitScrollEnd, { passive: true });
    }

    return () => {
      scroller.removeEventListener('scroll', handleNativeScroll);
      if (supportsScrollEnd) {
        scroller.removeEventListener('scrollend', commitScrollEnd);
      }
      if (scrollEndTimerRef.current !== null) {
        clearTimeout(scrollEndTimerRef.current);
        scrollEndTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const activeViewportHeight = containerHeight || propViewportHeight || 600;
  const safeItemHeight = Math.max(1, itemHeight);
  const totalHeight = items.length * safeItemHeight;
  const maxScrollTop = Math.max(0, totalHeight - activeViewportHeight);

  // Sync scrollTop if filtered list shrinks below previous scroll offset
  useEffect(() => {
    const scroller = containerRef.current;
    if (!scroller) return;
    if (scrollTopRef.current > maxScrollTop) {
      scrollTopRef.current = maxScrollTop;
      latestScrollTopRef.current = maxScrollTop;
      scroller.scrollTop = maxScrollTop;
      setScrollTop(maxScrollTop);
    }
  }, [maxScrollTop]);

  // Auto-scroll container when focused index changes (updates scrollTopRef to skip redundant native scroll rAF)
  useEffect(() => {
    if (focusedIndex >= 0 && focusedIndex < items.length && containerRef.current) {
      const targetTop = focusedIndex * safeItemHeight;
      const currentScroll = containerRef.current.scrollTop;
      const viewBottom = currentScroll + activeViewportHeight;

      if (targetTop < currentScroll) {
        scrollTopRef.current = targetTop;
        latestScrollTopRef.current = targetTop;
        containerRef.current.scrollTop = targetTop;
        setScrollTop(targetTop);
      } else if (targetTop + safeItemHeight > viewBottom) {
        const nextScroll = Math.max(0, targetTop + safeItemHeight - activeViewportHeight);
        scrollTopRef.current = nextScroll;
        latestScrollTopRef.current = nextScroll;
        containerRef.current.scrollTop = nextScroll;
        setScrollTop(nextScroll);
      }
    }
  }, [focusedIndex, items.length, safeItemHeight, activeViewportHeight]);

  const effectiveScrollTop = Math.max(0, Math.min(scrollTop, maxScrollTop));
  const cappedLimit = Math.min(MAX_VIRTUAL_DOM_NODES, Math.max(1, maxDomNodes));

  let startIndex = Math.max(0, Math.floor(effectiveScrollTop / safeItemHeight) - overscan);
  let endIndex = Math.min(
    items.length - 1,
    Math.ceil((effectiveScrollTop + activeViewportHeight) / safeItemHeight) + overscan
  );

  // Strictly enforce <= MAX_VIRTUAL_DOM_NODES while keeping focusedIndex in the active window
  if (endIndex - startIndex + 1 > cappedLimit) {
    if (focusedIndex >= startIndex && focusedIndex <= endIndex) {
      const half = Math.floor(cappedLimit / 2);
      startIndex = Math.max(0, Math.min(focusedIndex - half, items.length - cappedLimit));
      endIndex = Math.min(items.length - 1, startIndex + cappedLimit - 1);
    } else {
      endIndex = Math.min(items.length - 1, startIndex + cappedLimit - 1);
    }
  }

  const visibleItems = [];
  for (let i = startIndex; i <= endIndex; i++) {
    if (items[i] !== undefined) {
      visibleItems.push({
        item: items[i],
        index: i,
        offsetTop: i * safeItemHeight,
      });
    }
  }

  return (
    <div
      ref={containerRef}
      data-virtual-dom-nodes={visibleItems.length}
      className={`overflow-y-auto relative w-full h-full ${className}`}
      style={{ contain: 'strict', willChange: 'scroll-position' }}
    >
      <div style={{ height: totalHeight, width: '100%', position: 'relative' }}>
        {visibleItems.map(({ item, index, offsetTop }) => {
          const key = getItemKey ? getItemKey(item, index) : index;
          return (
            <div
              key={key}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: safeItemHeight,
                transform: `translate3d(0, ${offsetTop}px, 0)`,
                willChange: 'transform',
              }}
            >
              {renderItem(item, index, index === focusedIndex)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
