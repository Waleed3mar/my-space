import React, { useState, useMemo, useEffect, useRef } from 'react';

/**
 * A highly optimized custom Masonry Virtualizer that uses Absolute Positioning.
 * By strictly rendering ONLY the DOM nodes within the viewport buffer, this achieves
 * 60fps scrolling even with >100,000 items in the data array.
 */
export const MasonryVirtualizer = ({
    items,
    cols,
    gap,
    renderItem,
    topInset = 0,
    itemPadding = 0,
    showMediaName = false,
    OVERSCAN,
}) => {
    // Container references
    const containerRef = useRef(null);
    const scrollRef = useRef(null);
    const renderedScrollTopRef = useRef(0);
    const scrollIdleTimerRef = useRef(null);

    // Viewport dimensions State
    const [containerWidth, setContainerWidth] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(1000); // Default fallback
    const [scrollTop, setScrollTop] = useState(0);

    // 1. Observe parent for Width/Height to compute element logic
    useEffect(() => {
        if (!scrollRef.current) return;
        
        const updateSizes = (entries) => {
            const entry = entries[0];
            if (entry) {
                setContainerWidth(entry.contentRect.width);
                setViewportHeight(entry.contentRect.height);
            }
        };

        const resizeObserver = new ResizeObserver(updateSizes);
        resizeObserver.observe(scrollRef.current);
        
        // Initial setup
        setContainerWidth(scrollRef.current.clientWidth);
        setViewportHeight(scrollRef.current.clientHeight);

        return () => resizeObserver.disconnect();
    }, []);

    // 2. Update the virtual window only after a meaningful scroll delta.
    // Native scrolling moves the already-rendered absolute nodes for free; the
    // overscan buffer lets React wait until the viewport approaches its edge.
    useEffect(() => {
        const scroller = scrollRef.current;
        if (!scroller) return;

        let ticking = false;
        let frameId = null;
        const effectiveOverscan = Math.max(64, Math.min(180, OVERSCAN ?? Math.max(80, containerWidth / Math.max(1, cols) * 0.75)));
        const updateThreshold = Math.max(40, effectiveOverscan * 0.5);

        const publishScrollPosition = (nextScrollTop) => {
            renderedScrollTopRef.current = nextScrollTop;
            setScrollTop(nextScrollTop);
        };

        const handleScroll = () => {
             if (!ticking) {
                 frameId = window.requestAnimationFrame(() => {
                     const nextScrollTop = scroller.scrollTop;
                     if (Math.abs(nextScrollTop - renderedScrollTopRef.current) >= updateThreshold) {
                         publishScrollPosition(nextScrollTop);
                     }
                     ticking = false;
                     frameId = null;
                 });
                 ticking = true;
             }

             window.clearTimeout(scrollIdleTimerRef.current);
             scrollIdleTimerRef.current = window.setTimeout(() => {
                 const settledScrollTop = scroller.scrollTop;
                 if (settledScrollTop !== renderedScrollTopRef.current) {
                     publishScrollPosition(settledScrollTop);
                 }
             }, 80);
        };

        scroller.addEventListener('scroll', handleScroll, { passive: true });
        publishScrollPosition(scroller.scrollTop);
        return () => {
            scroller.removeEventListener('scroll', handleScroll);
            if (frameId !== null) window.cancelAnimationFrame(frameId);
            window.clearTimeout(scrollIdleTimerRef.current);
        };
    }, [OVERSCAN, cols, containerWidth]);

    // 3. The Masonry Engine: Calc all X, Y, Width, and Heights
    const { itemColumns, totalHeight } = useMemo(() => {
        if (!containerWidth || containerWidth <= 0 || items.length === 0) {
             return { itemColumns: [], totalHeight: 0 };
        }

        // Calculate explicit column width
        // Formula: (Total Width - Total Gaps) / Columns
        const colWidth = (containerWidth - (gap * (cols - 1))) / cols;

        // Keep track of the current height and positioned items in each column.
        const colHeights = Array(cols).fill(topInset);
        const columns = Array.from({ length: cols }, () => []);
        
        const cardBorderWidth = 2;
        const cardChrome = 2 * (Math.max(0, Number(itemPadding) || 0) + cardBorderWidth);
        const mediaNameHeight = showMediaName ? 28 : 0;

        items.forEach((item, index) => {
             // Use width and height integers directly from db
             let w = 512, h = 512;
             let hasDims = false;
             if (item.width && item.height && item.width > 0 && item.height > 0) {
                 w = item.width;
                 h = item.height;
                 hasDims = true;
             }
             
             // Compute Aspect Ratio
             const ratio = w / h;
             // Match the actual card box: the media uses the inner width while
             // padding/borders/name live outside that media area. Keeping the
             // virtual height aligned with the rendered card prevents wide
             // assets from spilling into the item below when the gap is small.
             const mediaWidth = Math.max(1, colWidth - cardChrome);
             const targetHeight = Math.ceil((mediaWidth / ratio) + cardChrome + mediaNameHeight);

             // Find Shortest Column
             let shortestColIndex = 0;
             let minHeight = colHeights[0];
             for (let i = 1; i < cols; i++) {
                 if (colHeights[i] < minHeight) {
                     minHeight = colHeights[i];
                     shortestColIndex = i;
                 }
             }

             // Compute X / Y
             const x = shortestColIndex * (colWidth + gap);
             const y = minHeight;

             // Update Column Height with this element's height + next row gap space
             colHeights[shortestColIndex] = minHeight + targetHeight + gap;
             columns[shortestColIndex].push({
                 item,
                 index,
                 hasDims,
                 x,
                 y,
                 width: colWidth,
                 height: targetHeight
             });
        });

        return {
             itemColumns: columns,
             totalHeight: Math.max(...colHeights)
        };
    }, [items, cols, gap, containerWidth, topInset, itemPadding, showMediaName]);

    // 4. Windowing Strategy (Viewport Culling)
    const visibleItems = useMemo(() => {
         const effectiveOverscan = Math.max(64, Math.min(180, OVERSCAN ?? Math.max(80, containerWidth / Math.max(1, cols) * 0.75)));
         const boundaryStart = scrollTop - effectiveOverscan;
         const boundaryEnd = scrollTop + viewportHeight + effectiveOverscan;
         const visible = [];

         // Each column is naturally ordered by Y. Binary-search the first item whose
         // bottom can intersect the viewport, then scan only the visible slice.
         itemColumns.forEach((column) => {
              let low = 0;
              let high = column.length;
              while (low < high) {
                   const mid = Math.floor((low + high) / 2);
                   const pos = column[mid];
                   if (pos.y + pos.height < boundaryStart) low = mid + 1;
                   else high = mid;
              }

              for (let i = low; i < column.length; i++) {
                   const pos = column[i];
                   if (pos.y > boundaryEnd) break;
                   visible.push(pos);
              }
         });

         // Preserve the original media order for stable DOM/key behavior.
         visible.sort((a, b) => a.index - b.index);
         return visible;
    }, [itemColumns, scrollTop, viewportHeight, OVERSCAN, cols, containerWidth]);

    return (
        <div ref={scrollRef} className="absolute inset-0 overflow-y-auto overflow-x-hidden w-full h-full custom-masonry-scroller">
            {/* The structural container imposing the true height of all elements if they were rendered */}
            <div 
                ref={containerRef} 
                className="relative w-full" 
                style={{ height: `${totalHeight}px` }}
            >
                {/* Dynamically injected rendered nodes matching strictly current visible slice */}
                {visibleItems.map(({ item, hasDims, x, y, width, height }) => (
                    <div 
                        key={item.id}
                        className="absolute top-0 left-0 transition-none"
                        style={{
                             left: `${x}px`,
                             top: `${y}px`,
                             width: `${width}px`,
                             height: `${height}px`
                        }}
                    >
                         {!hasDims && (
                             <div 
                                className="absolute -top-3 -right-3 z-[100] bg-rose-600/90 text-[10px] font-bold text-white px-2 py-0.5 rounded shadow-lg border border-red-400 backdrop-blur-md pointer-events-none" 
                                style={{ transform: 'scale(0.8)' }}
                             >
                                 DIM ERROR
                             </div>
                         )}
                         <div className="w-full h-full relative z-[1]">
                              {renderItem(item)}
                         </div>
                    </div>
                ))}
            </div>
        </div>
    );
};
