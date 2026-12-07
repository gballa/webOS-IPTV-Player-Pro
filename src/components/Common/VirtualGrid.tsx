import React, { useRef, useState, useEffect, useMemo } from 'react';

export interface VirtualGridProps<T> {
  items: T[];
  columns?: number;
  rowHeight: number;
  viewportHeight?: number;
  renderItem: (item: T, index: number, isFocused: boolean) => React.ReactNode;
  focusedIndex?: number;
  overscanRows?: number;
  className?: string;
  getItemKey?: (item: T, index: number) => string;
}

export function VirtualGrid<T>({
  items,
  columns = 5,
  rowHeight,
  viewportHeight: propViewportHeight,
  renderItem,
  focusedIndex = -1,
  overscanRows = 1,
  className = '',
  getItemKey,
}: VirtualGridProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const scrollTopRef = useRef(0);
  const latestScrollTopRef = useRef(0);
  const [containerHeight, setContainerHeight] = useState<number>(() => propViewportHeight || 600);
  const rafRef = useRef<number | null>(null);
  const scrollEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  // Native { passive: true } scroll listener with rAF latching (max 1 state update per 16.6ms frame)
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
  const safeColumns = Math.max(1, columns);
  const safeRowHeight = Math.max(1, rowHeight);
  const totalRows = Math.ceil(items.length / safeColumns);
  const totalHeight = totalRows * safeRowHeight;
  const maxScrollTop = Math.max(0, totalHeight - activeViewportHeight);

  // Sync scrollTop if filtered grid shrinks below previous scroll offset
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

  // Auto-scroll when focused item changes (skips redundant rAF state write from programmatic scroll)
  useEffect(() => {
    if (focusedIndex >= 0 && focusedIndex < items.length && containerRef.current) {
      const rowIndex = Math.floor(focusedIndex / safeColumns);
      const targetTop = rowIndex * safeRowHeight;
      const currentScroll = containerRef.current.scrollTop;
      const viewBottom = currentScroll + activeViewportHeight;

      if (targetTop < currentScroll) {
        scrollTopRef.current = targetTop;
        latestScrollTopRef.current = targetTop;
        containerRef.current.scrollTop = targetTop;
        setScrollTop(targetTop);
      } else if (targetTop + safeRowHeight > viewBottom) {
        const nextScroll = Math.max(0, targetTop + safeRowHeight - activeViewportHeight);
        scrollTopRef.current = nextScroll;
        latestScrollTopRef.current = nextScroll;
        containerRef.current.scrollTop = nextScroll;
        setScrollTop(nextScroll);
      }
    }
  }, [focusedIndex, items.length, safeColumns, safeRowHeight, activeViewportHeight]);

  const effectiveScrollTop = Math.max(0, Math.min(scrollTop, maxScrollTop));
  const startRow = Math.max(0, Math.floor(effectiveScrollTop / safeRowHeight) - overscanRows);
  const endRow = Math.min(
    totalRows - 1,
    Math.ceil((effectiveScrollTop + activeViewportHeight) / safeRowHeight) + overscanRows
  );

  const visibleRows = useMemo(() => {
    const rows = [];
    for (let r = startRow; r <= endRow; r++) {
      const rowStartIndex = r * safeColumns;
      const rowItems = [];
      for (let c = 0; c < safeColumns; c++) {
        const itemIdx = rowStartIndex + c;
        if (itemIdx < items.length) {
          rowItems.push({
            item: items[itemIdx],
            index: itemIdx,
          });
        }
      }
      if (rowItems.length > 0) {
        rows.push({
          rowIndex: r,
          offsetTop: r * safeRowHeight,
          items: rowItems,
        });
      }
    }
    return rows;
  }, [startRow, endRow, safeColumns, safeRowHeight, items]);

  return (
    <div
      ref={containerRef}
      className={`overflow-y-auto relative w-full h-full ${className}`}
      style={{ contain: 'strict', willChange: 'scroll-position' }}
    >
      <div style={{ height: totalHeight, width: '100%', position: 'relative' }}>
        {visibleRows.map(({ rowIndex, offsetTop, items: rowItems }) => (
          <div
            key={rowIndex}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: safeRowHeight,
              transform: `translate3d(0, ${offsetTop}px, 0)`,
              willChange: 'transform',
            }}
            className="px-2"
          >
            <div
              className="grid gap-4 w-full h-full"
              style={{ gridTemplateColumns: `repeat(${safeColumns}, minmax(0, 1fr))` }}
            >
              {rowItems.map(({ item, index }) => {
                const key = getItemKey ? getItemKey(item, index) : index;
                return (
                  <div key={key} className="h-full flex flex-col min-w-0">
                    {renderItem(item, index, index === focusedIndex)}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
