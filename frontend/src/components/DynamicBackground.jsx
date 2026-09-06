import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';

const normalizeFsPath = (value = '') => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

const isPathInsideFolder = (filePath, folderPath) => {
    const file = normalizeFsPath(filePath);
    const folder = normalizeFsPath(folderPath);
    return Boolean(folder) && (file === folder || file.startsWith(`${folder}/`));
};

// 1. Particle System component (Canvas based)
const ParticleBackground = () => {
    const canvasRef = useRef(null);
    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        let animationFrameId;

        // Resize canvas
        const resize = () => {
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
        };
        window.addEventListener('resize', resize);
        resize();

        const particles = [];
        const numParticles = 80;
        const connectionDistance = 150;

        for (let i = 0; i < numParticles; i++) {
            particles.push({
                x: Math.random() * canvas.width,
                y: Math.random() * canvas.height,
                vx: (Math.random() - 0.5) * 1,
                vy: (Math.random() - 0.5) * 1,
                radius: Math.random() * 2 + 1
            });
        }

        const draw = () => {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
            ctx.lineWidth = 1;

            particles.forEach((p, i) => {
                p.x += p.vx;
                p.y += p.vy;

                if (p.x < 0 || p.x > canvas.width) p.vx *= -1;
                if (p.y < 0 || p.y > canvas.height) p.vy *= -1;

                ctx.beginPath();
                ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
                ctx.fill();

                for (let j = i + 1; j < particles.length; j++) {
                    const p2 = particles[j];
                    const dx = p.x - p2.x;
                    const dy = p.y - p2.y;
                    const dist = Math.sqrt(dx * dx + dy * dy);

                    if (dist < connectionDistance) {
                        ctx.beginPath();
                        ctx.moveTo(p.x, p.y);
                        ctx.lineTo(p2.x, p2.y);
                        ctx.stroke();
                    }
                }
            });

            animationFrameId = requestAnimationFrame(draw);
        };

        draw();
        return () => {
            window.removeEventListener('resize', resize);
            cancelAnimationFrame(animationFrameId);
        };
    }, []);

    return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full opacity-30" />;
};

// 2. Album Slideshow component
const AlbumSlideshow = ({ albumPath }) => {
    const [images, setImages] = useState([]);
    const [currentIndex, setCurrentIndex] = useState(0);

    useEffect(() => {
        if (!albumPath) return;

        let cancelled = false;
        fetch(`${API_BASE}/api/media`)
            .then(r => {
                if (!r.ok) throw new Error(`Media request failed (${r.status})`);
                return r.json();
            })
            .then(data => {
                if (cancelled || !Array.isArray(data)) return;
                const filtered = data.filter(m => m.file_type === 'image' && isPathInsideFolder(m.file_path, albumPath));
                setImages(filtered);
                setCurrentIndex(0);
            })
            .catch(() => {
                if (!cancelled) setImages([]);
            });

        return () => {
            cancelled = true;
        };
    }, [albumPath]);

    useEffect(() => {
        if (images.length === 0) return;
        const interval = setInterval(() => {
            setCurrentIndex(prev => (prev + 1) % images.length);
        }, 5000); // 5 second crossfade
        return () => clearInterval(interval);
    }, [images]);

    if (images.length === 0) return null;

    return (
        <div className="absolute inset-0 w-full h-full">
            <AnimatePresence>
                <motion.img
                    key={currentIndex}
                    src={`${API_BASE}/api/media/${images[currentIndex].id}/image`}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 0.3 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 2 }}
                    className="absolute inset-0 w-full h-full object-cover"
                />
            </AnimatePresence>
        </div>
    );
};


// Main Wrapper Component
export const DynamicBackground = ({ config, mediaList = [] }) => {
    if (!config) return <div className="absolute inset-0 bg-neutral-900" />;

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
        <div className="absolute inset-0 w-full h-full z-0 overflow-hidden bg-neutral-900 pointer-events-none">
            {type === 'video' && filePath && (
                <video 
                    autoPlay 
                    loop 
                    muted 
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
                <ParticleBackground />
            )}

            {type === 'album' && filePath && (
                <AlbumSlideshow key={filePath} albumPath={filePath} />
            )}
            
            {/* Gradient Overlay to ensure text readability */}
            <div className="absolute inset-0 bg-gradient-to-t from-black via-black/50 to-transparent"></div>
            <div className="absolute inset-0 bg-gradient-to-r from-black via-transparent to-black opacity-60"></div>
        </div>
    );
};
