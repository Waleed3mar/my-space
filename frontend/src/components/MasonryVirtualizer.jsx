import React, { useState, useMemo, useEffect, useRef } from 'react';

/**
 * A highly optimized custom Masonry Virtualizer that uses Absolute Positioning.
 * By strictly rendering ONLY the DOM nodes within the viewport buffer, this achieves
 * 60fps scrolling even with >100,000 items in the data array.
 */
export const MasonryVirtualizer = ({ items, cols, gap, renderItem, OVERSCAN = 600 }) => {
    // Container references
    const containerRef = useRef(null);
    const scrollRef = useRef(null);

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

    // 2. Efficiently update scroll position (Throttled via RAF or passive listener)
    useEffect(() => {
        const scroller = scrollRef.current;
        if (!scroller) return;

        let ticking = false;
        let frameId = null;
        const handleScroll = () => {
             if (!ticking) {
                 frameId = window.requestAnimationFrame(() => {
                     setScrollTop(scroller.scrollTop);
                     ticking = false;
                     frameId = null;
                 });
                 ticking = true;
             }
        };

        scroller.addEventListener('scroll', handleScroll, { passive: true });
        handleScroll(); // init
        return () => {
            scroller.removeEventListener('scroll', handleScroll);
            if (frameId !== null) window.cancelAnimationFrame(frameId);
        };
    }, []);

    // 3. The Masonry Engine: Calc all X, Y, Width, and Heights
    const { virtualItems, totalHeight } = useMemo(() => {
        if (!containerWidth || containerWidth <= 0 || items.length === 0) {
             return { virtualItems: [], totalHeight: 0 };
        }

        // Calculate explicit column width
        // Formula: (Total Width - Total Gaps) / Columns
        const colWidth = (containerWidth - (gap * (cols - 1))) / cols;

        // Keep track of the current height of each column
        let colHeights = Array(cols).fill(0);
        
        const mappedItems = items.map((item) => {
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
             // Compute absolute target height based on column's fixed width
             const targetHeight = colWidth / ratio;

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

             return {
                 item,
                 hasDims,
                 x,
                 y,
                 width: colWidth,
                 height: targetHeight
             };
        });

        const maxTotalHeight = Math.max(...colHeights);

        return {
             virtualItems: mappedItems,
             totalHeight: maxTotalHeight
        };
    }, [items, cols, gap, containerWidth]);

    // 4. Windowing Strategy (Viewport Culling)
    const visibleItems = useMemo(() => {
         // The safe render boundary
         const boundaryStart = scrollTop - OVERSCAN;
         const boundaryEnd = scrollTop + viewportHeight + OVERSCAN;

         // Keep items whose top or bottom intersect with our rendering envelope
         return virtualItems.filter((pos) => {
              const itemTop = pos.y;
              const itemBottom = pos.y + pos.height;
              return (itemBottom >= boundaryStart) && (itemTop <= boundaryEnd);
         });
    }, [virtualItems, scrollTop, viewportHeight, OVERSCAN]);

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
                             transform: `translate3d(${x}px, ${y}px, 0)`,
                             width: `${width}px`,
                             height: `${height}px`,
                             willChange: 'transform'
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
