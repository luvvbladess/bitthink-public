import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useColorMode, type ResolvedMode } from './ColorMode';

export interface LiquidLensOptions {
  radius: number;
  bezel?: number;
  scale?: number;
  blur?: number;
}

export interface LiquidLensResult {
  filterNode: ReactNode;
  lensStyle: CSSProperties | undefined;
  pointerProps: {
    onPointerMove?: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerLeave?: (event: ReactPointerEvent<HTMLElement>) => void;
  };
}

function roundedRectSdf(px: number, py: number, halfW: number, halfH: number, radius: number): number {
  const bx = Math.max(1, halfW - radius);
  const by = Math.max(1, halfH - radius);
  const qx = Math.abs(px) - bx;
  const qy = Math.abs(py) - by;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

const _mapCache = new Map<string, string>();

/**
 * Generates a compact 96px-wide algebraic SDF optical displacement PNG (<0.4ms).
 * Curved bezel refracts background inward while center stays neutral (128, 128) for razor-sharp text.
 */
function getOrBuildDisplacementMap(width: number, height: number, radius: number, bezel: number): string {
  const ratioKey = Math.max(1, Math.min(20, Math.round((width / Math.max(1, height)) * 4)));
  const key = `${ratioKey}:${Math.round(radius)}:${Math.round(bezel)}`;
  const cached = _mapCache.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined' || width < 16 || height < 16) return '';

  const cw = 96;
  const ch = Math.max(20, Math.min(96, Math.round((96 * height) / Math.max(1, width))));
  const scaleFactor = cw / Math.max(1, width);
  const r = Math.max(3, Math.min(Math.min(cw, ch) * 0.48, radius * scaleFactor));
  const bz = Math.max(3, Math.min(Math.min(cw, ch) * 0.42, bezel * scaleFactor));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(cw, ch);
  const data = img.data;
  const cx = cw / 2;
  const cy = ch / 2;
  const halfW = cw / 2 - 0.5;
  const halfH = ch / 2 - 0.5;
  const eps = 1.0;

  for (let y = 0; y < ch; y += 1) {
    const py = y - cy;
    for (let x = 0; x < cw; x += 1) {
      const px = x - cx;
      const idx = (y * cw + x) * 4;
      const sdf = roundedRectSdf(px, py, halfW, halfH, r);

      if (sdf >= -bz && sdf <= 0) {
        const t = Math.max(0, Math.min(1, -sdf / bz));
        // Algebraic Snell-like convex deflection: steep at outer rim, smooth 0 at interior
        const invT = 1 - t;
        const bend = invT * invT * (1.2 - 0.2 * t);
        const gx = roundedRectSdf(px + eps, py, halfW, halfH, r) - roundedRectSdf(px - eps, py, halfW, halfH, r);
        const gy = roundedRectSdf(px, py + eps, halfW, halfH, r) - roundedRectSdf(px, py - eps, halfW, halfH, r);
        const gLen = Math.hypot(gx, gy) || 1;
        data[idx] = Math.round(128 + (-gx / gLen) * bend * 116);
        data[idx + 1] = Math.round(128 + (-gy / gLen) * bend * 116);
      } else {
        data[idx] = 128;
        data[idx + 1] = 128;
      }
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  if (_mapCache.size > 32) _mapCache.clear();
  _mapCache.set(key, url);
  return url;
}

export function supportsSvgBackdropFilter(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isDesktopChromium =
    'chrome' in window &&
    !/Firefox/i.test(ua) &&
    window.innerWidth >= 900 &&
    window.matchMedia('(pointer: fine)').matches;
  return isDesktopChromium && typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', 'url(#bt-liquid-lens)');
}

/**
 * Lightweight 2-primitive optical Liquid Glass lens for desktop Chromium.
 * Mobile and non-Chromium browsers automatically use fast hardware frosted crystal blur.
 * Zero work when any palette other than `liquid` is active.
 */
export function useLiquidGlassLens(
  ref: RefObject<HTMLElement | null>,
  options: LiquidLensOptions,
): LiquidLensResult {
  const { palette, mode } = useColorMode();
  const active = palette === 'liquid';
  const svgSupported = useMemo(() => (active ? supportsSvgBackdropFilter() : false), [active]);
  const rawId = useId();
  const filterId = `bt-lg-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const glintRafRef = useRef(0);

  const radius = options.radius;
  const bezel = options.bezel ?? 18;
  const scale = options.scale ?? 32;
  const blur = options.blur ?? 2.0;

  useEffect(() => {
    if (!active || !svgSupported) {
      setSize({ w: 0, h: 0 });
      return;
    }
    const el = ref.current;
    if (!el) return;

    let rafId = 0;
    let timerId = 0;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(0, Math.round(rect.width / 8) * 8);
      const h = Math.max(0, Math.round(rect.height / 8) * 8);
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };

    // Defer initial measurement off the first paint / flushSync frame
    rafId = window.requestAnimationFrame(measure);
    if (typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(rafId);
    }

    const ro = new ResizeObserver(() => {
      window.clearTimeout(timerId);
      timerId = window.setTimeout(measure, 160);
    });
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      ro.disconnect();
    };
  }, [active, svgSupported, ref]);

  const dispHref = useMemo(() => {
    if (!active || !svgSupported || size.w < 24 || size.h < 24) return '';
    return getOrBuildDisplacementMap(size.w, size.h, radius, bezel);
  }, [active, svgSupported, size.w, size.h, radius, bezel]);

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!active || event.pointerType !== 'mouse') return;
      const target = event.currentTarget;
      const clientX = event.clientX;
      const clientY = event.clientY;
      window.cancelAnimationFrame(glintRafRef.current);
      glintRafRef.current = window.requestAnimationFrame(() => {
        const rect = target.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const mx = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
        const my = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100));
        target.style.setProperty('--lg-mx', `${mx.toFixed(1)}%`);
        target.style.setProperty('--lg-my', `${my.toFixed(1)}%`);
      });
    },
    [active],
  );

  const onPointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!active) return;
      window.cancelAnimationFrame(glintRafRef.current);
      event.currentTarget.style.setProperty('--lg-mx', '22%');
      event.currentTarget.style.setProperty('--lg-my', '0%');
    },
    [active],
  );

  useEffect(() => () => window.cancelAnimationFrame(glintRafRef.current), []);

  if (!active) {
    return { filterNode: null, lensStyle: undefined, pointerProps: {} };
  }

  const pointerProps = { onPointerMove, onPointerLeave };

  if (!svgSupported || !dispHref || size.w < 24 || size.h < 24) {
    return { filterNode: null, lensStyle: undefined, pointerProps };
  }

  const filterNode = (
    <svg
      aria-hidden="true"
      width="0"
      height="0"
      style={{ position: 'fixed', width: 0, height: 0, pointerEvents: 'none', overflow: 'hidden' }}
    >
      <defs>
        <filter
          id={filterId}
          filterUnits="userSpaceOnUse"
          x="0"
          y="0"
          width={size.w}
          height={size.h}
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={dispHref}
            x="0"
            y="0"
            width={size.w}
            height={size.h}
            preserveAspectRatio="none"
            result="dispMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="dispMap"
            scale={scale}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );

  const brightness = mode === 'dark' ? '1.12' : '1.05';
  const lensStyle: CSSProperties = {
    backdropFilter: `blur(${blur}px) url(#${filterId}) saturate(195%) brightness(${brightness})`,
  };

  return { filterNode, lensStyle, pointerProps };
}

export function LiquidGlassFilters({ mode: _mode }: { mode: ResolvedMode }) {
  useEffect(() => {
    if (supportsSvgBackdropFilter()) {
      document.documentElement.dataset.liquidSvg = '1';
    } else {
      delete document.documentElement.dataset.liquidSvg;
    }
    return () => {
      delete document.documentElement.dataset.liquidSvg;
    };
  }, []);

  return null;
}
