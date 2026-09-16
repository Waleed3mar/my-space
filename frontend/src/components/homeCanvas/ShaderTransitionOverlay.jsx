import { useEffect, useRef } from 'react';

const VERTEX_SHADER = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
    v_uv = (a_position + 1.0) * 0.5;
    gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
varying vec2 v_uv;
uniform vec2 u_resolution;
uniform float u_progress;
uniform float u_mode;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
        f.y
    );
}

void main() {
    vec2 uv = v_uv;
    float aspect = max(0.25, u_resolution.x / max(1.0, u_resolution.y));
    vec4 color = vec4(0.0);

    if (u_mode < 0.5) {
        float field = uv.x + noise(uv * vec2(9.0 * aspect, 8.0)) * 0.19 + noise(uv * 23.0) * 0.07;
        float threshold = mix(-0.18, 1.30, u_progress);
        float distanceToEdge = abs(field - threshold);
        float hot = 1.0 - smoothstep(0.0, 0.055, distanceToEdge);
        float glow = 1.0 - smoothstep(0.02, 0.135, distanceToEdge);
        float fade = sin(3.14159265 * clamp(u_progress, 0.0, 1.0));
        vec3 ember = mix(vec3(1.0, 0.18, 0.02), vec3(1.0, 0.82, 0.22), hot);
        color = vec4(ember * (0.55 + hot * 0.9), (hot * 0.78 + glow * 0.22) * fade);
    } else {
        vec2 centered = uv - 0.5;
        centered.x *= aspect;
        float radius = length(centered);
        float ripple = sin((radius * 34.0) - (u_progress * 18.0) + noise(uv * 11.0) * 2.2);
        float band = pow(abs(ripple), 8.0);
        float envelope = sin(3.14159265 * clamp(u_progress, 0.0, 1.0));
        float centerGlow = 1.0 - smoothstep(0.0, 0.72, radius);
        vec3 cyan = vec3(0.08, 0.72, 1.0);
        vec3 violet = vec3(0.72, 0.22, 1.0);
        vec3 tint = mix(cyan, violet, clamp(radius * 1.8 + noise(uv * 7.0) * 0.25, 0.0, 1.0));
        color = vec4(tint * (0.35 + band * 0.8), envelope * (0.08 + band * 0.28 + centerGlow * 0.08));
    }

    gl_FragColor = color;
}
`;

const EFFECT_MODE = Object.freeze({ burn: 0, morph: 1 });

const compileShader = (gl, type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
    }
    return shader;
};

export function ShaderTransitionOverlay({ effect, step = 0, enabled = true }) {
    const canvasRef = useRef(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !enabled || step <= 0 || !(effect in EFFECT_MODE)) return undefined;
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;

        const gl = canvas.getContext('webgl', {
            alpha: true,
            antialias: false,
            depth: false,
            premultipliedAlpha: false,
            preserveDrawingBuffer: false,
        });
        if (!gl) return undefined;

        const vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
        const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
        if (!vertexShader || !fragmentShader) {
            if (vertexShader) gl.deleteShader(vertexShader);
            if (fragmentShader) gl.deleteShader(fragmentShader);
            return undefined;
        }

        const program = gl.createProgram();
        gl.attachShader(program, vertexShader);
        gl.attachShader(program, fragmentShader);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            gl.deleteProgram(program);
            gl.deleteShader(vertexShader);
            gl.deleteShader(fragmentShader);
            return undefined;
        }

        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
            -1, -1, 1, -1, -1, 1,
            -1, 1, 1, -1, 1, 1,
        ]), gl.STATIC_DRAW);

        gl.useProgram(program);
        const positionLocation = gl.getAttribLocation(program, 'a_position');
        gl.enableVertexAttribArray(positionLocation);
        gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
        const resolutionLocation = gl.getUniformLocation(program, 'u_resolution');
        const progressLocation = gl.getUniformLocation(program, 'u_progress');
        const modeLocation = gl.getUniformLocation(program, 'u_mode');
        gl.uniform1f(modeLocation, EFFECT_MODE[effect]);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

        let frame = 0;
        let disposed = false;
        const startedAt = performance.now();
        const durationMs = effect === 'burn' ? 780 : 900;

        const render = (now) => {
            if (disposed) return;
            const rect = canvas.getBoundingClientRect();
            const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
            const width = Math.max(1, Math.round(rect.width * pixelRatio));
            const height = Math.max(1, Math.round(rect.height * pixelRatio));
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }
            gl.viewport(0, 0, width, height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.uniform2f(resolutionLocation, width, height);
            const progress = Math.min(1, Math.max(0, (now - startedAt) / durationMs));
            gl.uniform1f(progressLocation, progress);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            if (progress < 1) frame = window.requestAnimationFrame(render);
            else gl.clear(gl.COLOR_BUFFER_BIT);
        };

        frame = window.requestAnimationFrame(render);
        return () => {
            disposed = true;
            window.cancelAnimationFrame(frame);
            gl.deleteBuffer(buffer);
            gl.deleteProgram(program);
            gl.deleteShader(vertexShader);
            gl.deleteShader(fragmentShader);
        };
    }, [effect, enabled, step]);

    if (!enabled || step <= 0 || !(effect in EFFECT_MODE)) return null;
    return <canvas ref={canvasRef} className="home-canvas-shader-transition" aria-hidden="true" />;
}
