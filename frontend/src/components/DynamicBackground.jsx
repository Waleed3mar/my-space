import { useState, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';

const normalizeFsPath = (value = '') => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

const isPathInsideFolder = (filePath, folderPath) => {
    const file = normalizeFsPath(filePath);
    const folder = normalizeFsPath(folderPath);
    return Boolean(folder) && (file === folder || file.startsWith(`${folder}/`));
};

// 1. Particle System component (Canvas based)
const ParticleBackground = ({ enableAnimations = true }) => {
    const canvasRef = useRef(null);
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const ctx = canvas.getContext('2d');
        if (!ctx) return undefined;
        let animationFrameId;
        let disposed = false;

        // Resize canvas
        const resize = () => {
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
        };
        window.addEventListener('resize', resize);
        resize();

        const particles = [];
        const numParticles = 48;
        const connectionDistance = 150;
        const connectionDistanceSq = connectionDistance * connectionDistance;

        for (let i = 0; i < numParticles; i++) {
            particles.push({
                x: Math.random() * canvas.width,
                y: Math.random() * canvas.height,
                vx: (Math.random() - 0.5) * 1,
                vy: (Math.random() - 0.5) * 1,
                radius: Math.random() * 2 + 1
            });
        }

        const draw = (advance = true) => {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            const uiText = getComputedStyle(document.documentElement).getPropertyValue('--ui-text').trim() || '#ffffff';
            ctx.fillStyle = uiText;
            ctx.strokeStyle = uiText;
            ctx.lineWidth = 1;

            particles.forEach((p, i) => {
                if (advance) {
                    p.x += p.vx;
                    p.y += p.vy;
                }

                if (p.x < 0 || p.x > canvas.width) p.vx *= -1;
                if (p.y < 0 || p.y > canvas.height) p.vy *= -1;

                ctx.beginPath();
                ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
                ctx.globalAlpha = 0.42;
                ctx.fill();

                for (let j = i + 1; j < particles.length; j++) {
                    const p2 = particles[j];
                    const dx = p.x - p2.x;
                    const dy = p.y - p2.y;
                    const distSq = dx * dx + dy * dy;

                    if (distSq < connectionDistanceSq) {
                        ctx.beginPath();
                        ctx.moveTo(p.x, p.y);
                        ctx.lineTo(p2.x, p2.y);
                        ctx.globalAlpha = 0.08;
                        ctx.stroke();
                    }
                }
            });
            ctx.globalAlpha = 1;

            if (!disposed && enableAnimations && !document.hidden) {
                animationFrameId = requestAnimationFrame(() => draw(true));
            }
        };

        const handleVisibility = () => {
            if (document.hidden) {
                cancelAnimationFrame(animationFrameId);
                return;
            }
            if (enableAnimations) draw(true);
        };
        const themeObserver = new MutationObserver(() => {
            if (!enableAnimations && !document.hidden) draw(false);
        });
        document.addEventListener('visibilitychange', handleVisibility);
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
        draw(enableAnimations);
        return () => {
            disposed = true;
            window.removeEventListener('resize', resize);
            document.removeEventListener('visibilitychange', handleVisibility);
            themeObserver.disconnect();
            cancelAnimationFrame(animationFrameId);
        };
    }, [enableAnimations]);

    return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full opacity-30" />;
};

// 2. Album Slideshow component. New configs use a real My Space Album name.
// Legacy configs that stored an absolute folder path continue to work.
const AlbumSlideshow = ({ albumName, albumPath, mediaList, enableAnimations = true }) => {
    const [currentIndex, setCurrentIndex] = useState(0);

    const images = useMemo(() => {
        const normalizedAlbum = String(albumName || '').trim().toLowerCase();
        return (Array.isArray(mediaList) ? mediaList : []).filter(media => {
            if (media.file_type !== 'image' || media.is_hidden || media.source_available === false) return false;
            if (normalizedAlbum) {
                return String(media.album || '').trim().toLowerCase() === normalizedAlbum;
            }
            return albumPath ? isPathInsideFolder(media.file_path, albumPath) : false;
        });
    }, [albumName, albumPath, mediaList]);

    useEffect(() => {
        if (!enableAnimations || images.length <= 1) return undefined;
        const interval = setInterval(() => {
            setCurrentIndex(prev => (prev + 1) % images.length);
        }, 5000); // 5 second crossfade
        return () => clearInterval(interval);
    }, [images, enableAnimations]);

    if (images.length === 0) return null;

    return (
        <div className="absolute inset-0 w-full h-full">
            <AnimatePresence>
                <motion.img
                    key={currentIndex}
                    src={`${API_BASE}/api/media/${images[currentIndex].id}/image`}
                    initial={enableAnimations ? { opacity: 0 } : false}
                    animate={{ opacity: 0.3 }}
                    exit={enableAnimations ? { opacity: 0 } : undefined}
                    transition={{ duration: enableAnimations ? 2 : 0 }}
                    className="absolute inset-0 w-full h-full object-cover"
                />
            </AnimatePresence>
        </div>
    );
};


// Main Wrapper Component
export const DynamicBackground = ({ config, mediaList = [], enableAnimations = true }) => {
    if (!config) return <div className="home-background-surface absolute inset-0" />;

    const { type, filePath } = config;
    const configuredMedia = filePath
        ? mediaList.find(media => normalizeFsPath(media.file_path) === normalizeFsPath(filePath))
        : null;
    const videoSource = configuredMedia?.file_type === 'video'
        ? `${API_BASE}/api/media/${configuredMedia.id}/video`
        : `${API_BASE}/api/serve?filepath=${encodeURIComponent(filePath || '')}`;
    const imageSource = configuredMedia?.file_type === 'image'
        ? `${API_BASE}/api/media/${configuredMedia.id}/image`
        : `${API_BASE}/api/serve?filepath=${encodeURIComponent(filePath || '')}`;
    // Types: 'video', 'gif', 'album', 'particles', 'none'

    return (
        <div className="home-background-surface absolute inset-0 w-full h-full z-0 overflow-hidden pointer-events-none">
            {type === 'video' && filePath && (
                <video 
                    autoPlay={enableAnimations}
                    loop={enableAnimations}
                    muted 
                    preload={enableAnimations ? 'auto' : 'metadata'}
                    className="absolute inset-0 w-full h-full object-cover opacity-40"
                    src={videoSource}
                />
            )}
            
            {type === 'gif' && filePath && (
                <img 
                    src={imageSource}
                    className="absolute inset-0 w-full h-full object-cover opacity-40"
                    alt="Background GIF"
                />
            )}

            {type === 'particles' && (
                <ParticleBackground enableAnimations={enableAnimations} />
            )}

            {type === 'album' && (config.albumName || filePath) && (
                <AlbumSlideshow
                    key={`${config.albumName || ''}:${filePath || ''}`}
                    albumName={config.albumName}
                    albumPath={filePath}
                    mediaList={mediaList}
                    enableAnimations={enableAnimations}
                />
            )}
            
            {/* Gradient Overlay to ensure text readability */}
            <div className="home-background-overlay absolute inset-0"></div>
        </div>
    );
};
