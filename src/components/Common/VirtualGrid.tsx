import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';

interface VirtualGridProps<T> {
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

  useEffect(() => {
    const scroller = containerRef.current;
    if (!scroller) return;

    const handleScrollEndEvent = () => {
      setScrollTop(scroller.scrollTop);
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
  }, []);

  const activeViewportHeight = containerHeight || propViewportHeight || 600;
  const safeRowHeight = Math.max(1, rowHeight);
  const totalRows = Math.ceil(items.length / columns);
  const totalHeight = totalRows * safeRowHeight;

  // Auto-scroll when focused item changes (skips redundant rAF state write from programmatic scroll)
  useEffect(() => {
    if (focusedIndex >= 0 && containerRef.current) {
      const rowIndex = Math.floor(focusedIndex / columns);
      const targetTop = rowIndex * safeRowHeight;
      const currentScroll = containerRef.current.scrollTop;
      const viewBottom = currentScroll + activeViewportHeight;

      if (targetTop < currentScroll) {
        scrollTopRef.current = targetTop;
        containerRef.current.scrollTop = targetTop;
        setScrollTop(targetTop);
      } else if (targetTop + safeRowHeight > viewBottom) {
        const nextScroll = targetTop + safeRowHeight - activeViewportHeight;
        scrollTopRef.current = nextScroll;
        containerRef.current.scrollTop = nextScroll;
        setScrollTop(nextScroll);
      }
    }
  }, [focusedIndex, columns, safeRowHeight, activeViewportHeight]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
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
      rafRef.current = null;
    });
  }, []);

  const startRow = Math.max(0, Math.floor(scrollTop / safeRowHeight) - overscanRows);
  const endRow = Math.min(totalRows - 1, Math.ceil((scrollTop + activeViewportHeight) / safeRowHeight) + overscanRows);

  const visibleRows = useMemo(() => {
    const rows = [];
    for (let r = startRow; r <= endRow; r++) {
      const rowStartIndex = r * columns;
      const rowItems = [];
      for (let c = 0; c < columns; c++) {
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
  }, [startRow, endRow, columns, safeRowHeight, items]);

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className={`overflow-y-auto relative w-full h-full ${className}`}
      style={{ contain: 'strict' }}
    >
      <div style={{ height: totalHeight, width: '100%', position: 'relative' }}>
        {visibleRows.map(({ rowIndex, offsetTop, items: rowItems }) => (
          <div
            key={rowIndex}
            style={{
              position: 'absolute',
              top: offsetTop,
              left: 0,
              right: 0,
              height: rowHeight,
            }}
            className="px-2"
          >
            <div
              className="grid gap-4 w-full h-full"
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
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
