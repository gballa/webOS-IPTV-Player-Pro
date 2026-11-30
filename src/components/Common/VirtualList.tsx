import React, { useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';

/** Hard ceiling on mounted item DOM nodes for low-end webOS 4.0 hardware */
export const MAX_VIRTUAL_DOM_NODES = 15;

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function computeCenteredScrollTop(
  targetIndex: number,
  rowHeight: number,
  viewHeight: number,
  totalCount: number
): number {
  if (targetIndex <= 0 || totalCount <= 0 || rowHeight <= 0) return 0;
  const maxScroll = Math.max(0, totalCount * rowHeight - viewHeight);
  const centered = targetIndex * rowHeight - Math.floor(viewHeight / 2) + Math.floor(rowHeight / 2);
  return Math.max(0, Math.min(maxScroll, centered));
}

interface VirtualListProps<T> {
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
  const [scrollTop, setScrollTop] = useState<number>(() =>
    computeCenteredScrollTop(focusedIndex, itemHeight, propViewportHeight || 600, items.length)
  );
  const scrollTopRef = useRef<number>(scrollTop);
  const didInitialMountScrollRef = useRef<boolean>(false);
  const [containerHeight, setContainerHeight] = useState<number>(() => propViewportHeight || 600);
  const rafRef = useRef<number | null>(null);
  const scrollEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        const clientH = containerRef.current.clientHeight;
        if (clientH > 0) {
          setContainerHeight(clientH);
        }
      }
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  // Defer post-scroll work until scrolling finishes (native scrollend + fallback for webOS 4.0)
  useEffect(() => {
    const scroller = containerRef.current;
    if (!scroller) return;

    const handleScrollEndEvent = () => {
      const finalScrollTop = scroller.scrollTop;
      setScrollTop(finalScrollTop);
      if (onScrollEnd) {
        onScrollEnd(finalScrollTop);
      }
    };

    scroller.addEventListener('scrollend', handleScrollEndEvent);

    let fallbackScrollListener: (() => void) | null = null;
    if (!('onscrollend' in window)) {
      fallbackScrollListener = () => {
        if (scrollEndTimerRef.current) {
          clearTimeout(scrollEndTimerRef.current);
        }
        scrollEndTimerRef.current = setTimeout(() => {
          scroller.dispatchEvent(new CustomEvent('scrollend'));
        }, 100);
      };
      scroller.addEventListener('scroll', fallbackScrollListener, { passive: true });
    }

    return () => {
      scroller.removeEventListener('scrollend', handleScrollEndEvent);
      if (fallbackScrollListener) {
        scroller.removeEventListener('scroll', fallbackScrollListener);
      }
      if (scrollEndTimerRef.current) {
        clearTimeout(scrollEndTimerRef.current);
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [onScrollEnd]);

  const activeViewportHeight = containerHeight || propViewportHeight || 600;
  const totalHeight = items.length * itemHeight;

  // Synchronously position scroll container before paint on mount (centered on focusedIndex)
  // and edge-clamp smoothly on subsequent UP/DOWN cursor movement
  useIsoLayoutEffect(() => {
    const scroller = containerRef.current;
    if (!scroller) return;

    const measuredHeight = scroller.clientHeight > 0 ? scroller.clientHeight : activeViewportHeight;
    if (scroller.clientHeight > 0 && scroller.clientHeight !== containerHeight) {
      setContainerHeight(scroller.clientHeight);
    }

    if (!didInitialMountScrollRef.current) {
      didInitialMountScrollRef.current = true;
      if (focusedIndex > 0) {
        const centered = computeCenteredScrollTop(
          focusedIndex,
          itemHeight,
          measuredHeight,
          items.length
        );
        scrollTopRef.current = centered;
        scroller.scrollTop = centered;
        setScrollTop(centered);
      }
      return;
    }

    if (focusedIndex >= 0) {
      const targetTop = focusedIndex * itemHeight;
      const currentScroll = scroller.scrollTop;
      const viewBottom = currentScroll + measuredHeight;

      if (targetTop < currentScroll) {
        scrollTopRef.current = targetTop;
        scroller.scrollTop = targetTop;
        setScrollTop(targetTop);
      } else if (targetTop + itemHeight > viewBottom) {
        const nextScroll = targetTop + itemHeight - measuredHeight;
        scrollTopRef.current = nextScroll;
        scroller.scrollTop = nextScroll;
        setScrollTop(nextScroll);
      }
    }
  }, [focusedIndex, itemHeight, activeViewportHeight, containerHeight, items.length]);

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const st = e.currentTarget.scrollTop;
      if (Math.abs(st - scrollTopRef.current) < 1) {
        return;
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = requestAnimationFrame(() => {
        scrollTopRef.current = st;
        setScrollTop(st);
        if (onScroll) {
          onScroll(st);
        }
        rafRef.current = null;
      });
    },
    [onScroll]
  );

  const safeItemHeight = Math.max(1, itemHeight);
  const cappedLimit = Math.min(MAX_VIRTUAL_DOM_NODES, Math.max(1, maxDomNodes));

  let startIndex = Math.max(0, Math.floor(scrollTop / safeItemHeight) - overscan);
  let endIndex = Math.min(
    items.length - 1,
    Math.ceil((scrollTop + activeViewportHeight) / safeItemHeight) + overscan
  );

  // Strictly enforce <= 15 DOM nodes while keeping focusedIndex in the active window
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
      onScroll={handleScroll}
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
                top: offsetTop,
                left: 0,
                right: 0,
                height: safeItemHeight,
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
