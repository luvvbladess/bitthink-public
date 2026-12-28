import { Box, Button, CircularProgress, IconButton, Tooltip, useTheme } from '@mui/material';
import { ArrowsIn, MagnifyingGlassMinus, MagnifyingGlassPlus, WarningCircle } from '@phosphor-icons/react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

type Props = {
  code: string;
  compact?: boolean;
  onSvgReady?: (svg: string) => void;
  onOpenFull?: () => void;
};

let mermaidModulePromise: Promise<typeof import('mermaid')> | null = null;
let configuredTheme: string | null = null;

async function getMermaid(isDark: boolean) {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid');
  }
  const mod = await mermaidModulePromise;
  const mermaid = mod.default;
  const targetTheme = isDark ? 'dark' : 'default';
  if (configuredTheme !== targetTheme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: targetTheme,
      fontFamily: 'Inter Variable, Inter, system-ui, sans-serif',
      flowchart: { useMaxWidth: true },
    });
    configuredTheme = targetTheme;
  }
  return mermaid;
}

export function MermaidView({ code, compact = false, onSvgReady, onOpenFull }: Props) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const rawId = useId();
  const safeId = useMemo(() => `bt-mmd-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`, [rawId]);
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(1);
  const renderCountRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const renderId = `${safeId}-${++renderCountRef.current}-${isDark ? 'd' : 'l'}`;
    setLoading(true);
    setError('');

    const run = async () => {
      try {
        const trimmed = code.trim();
        if (!trimmed) {
          if (!cancelled) {
            setSvg('');
            setLoading(false);
          }
          return;
        }
        const mermaid = await getMermaid(isDark);
        const result = await mermaid.render(renderId, trimmed);
        if (!cancelled) {
          setSvg(result.svg);
          setError('');
          setLoading(false);
          onSvgReady?.(result.svg);
        }
      } catch (err) {
        // Clean up any leftover error element Mermaid may inject into body
        const stray = document.getElementById(`d${renderId}`) || document.getElementById(renderId);
        stray?.remove();
        if (!cancelled) {
          setSvg('');
          setError(err instanceof Error ? err.message : 'Не удалось построить диаграмму');
          setLoading(false);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [code, isDark, safeId, onSvgReady]);

  if (loading) {
    return (
      <Box
        role="status"
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 1.25,
          minHeight: compact ? 120 : 280,
          color: 'text.secondary',
          fontSize: '0.875rem',
        }}
      >
        <CircularProgress size={18} thickness={5} />
        Строим схему…
      </Box>
    );
  }

  if (error) {
    return (
      <Box
        role="alert"
        sx={{
          p: 2,
          borderRadius: '14px',
          bgcolor: 'var(--bt-danger-soft)',
          border: '1px solid var(--bt-line)',
          color: 'text.primary',
          maxWidth: compact ? '100%' : 680,
          mx: 'auto',
          my: compact ? 0 : 3,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, fontWeight: 600, fontSize: '0.875rem', color: 'var(--bt-danger)', mb: 0.75 }}>
          <WarningCircle size={18} weight="duotone" />
          Синтаксис Mermaid не распознан
        </Box>
        <Box sx={{ fontSize: '0.8125rem', color: 'text.secondary', mb: 1.25, overflowWrap: 'anywhere' }}>
          {error.slice(0, 260)}
        </Box>
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 1.25,
            borderRadius: '10px',
            bgcolor: 'var(--bt-panel)',
            border: '1px solid var(--bt-hairline)',
            fontSize: '0.75rem',
            overflow: 'auto',
            maxHeight: 220,
          }}
        >
          {code}
        </Box>
      </Box>
    );
  }

  if (compact) {
    return (
      <Box
        onClick={onOpenFull}
        sx={{
          position: 'relative',
          overflowX: 'auto',
          overflowY: 'hidden',
          p: 2,
          cursor: onOpenFull ? 'pointer' : 'default',
          display: 'flex',
          justifyContent: 'center',
          '& svg': {
            maxWidth: '100%',
            height: 'auto',
          },
        }}
        // mermaid renders with securityLevel: 'strict' (sanitized SVG)
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }

  return (
    <Box sx={{ position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          p: { xs: 2, md: 4 },
        }}
      >
        <Box
          sx={{
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
            transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            maxWidth: zoom <= 1 ? '100%' : 'none',
            p: 2.5,
            borderRadius: '18px',
            bgcolor: 'var(--bt-paper)',
            border: '1px solid var(--bt-hairline)',
            boxShadow: 'var(--bt-shadow)',
            '& svg': {
              maxWidth: zoom <= 1 ? '100%' : 'none',
              height: 'auto',
              display: 'block',
            },
          }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </Box>
      <Box
        sx={{
          position: 'absolute',
          top: 12,
          right: 12,
          display: 'flex',
          alignItems: 'center',
          gap: 0.25,
          p: 0.35,
          borderRadius: '999px',
          bgcolor: 'var(--bt-elevated)',
          border: '1px solid var(--bt-line)',
          boxShadow: 'var(--bt-shadow)',
          zIndex: 2,
        }}
      >
        <Tooltip title="Уменьшить">
          <span>
            <IconButton
              size="small"
              aria-label="Уменьшить схему"
              disabled={zoom <= 0.5}
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              sx={{ width: 30, height: 30 }}
            >
              <MagnifyingGlassMinus size={15} />
            </IconButton>
          </span>
        </Tooltip>
        <Button
          size="small"
          onClick={() => setZoom(1)}
          aria-label="Сбросить масштаб"
          sx={{
            minWidth: 48,
            minHeight: 28,
            px: 0.75,
            fontSize: '0.75rem',
            fontVariantNumeric: 'tabular-nums',
            color: 'text.secondary',
          }}
        >
          {Math.round(zoom * 100)}%
        </Button>
        <Tooltip title="Увеличить">
          <span>
            <IconButton
              size="small"
              aria-label="Увеличить схему"
              disabled={zoom >= 2.5}
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
              sx={{ width: 30, height: 30 }}
            >
              <MagnifyingGlassPlus size={15} />
            </IconButton>
          </span>
        </Tooltip>
        {zoom !== 1 && (
          <Tooltip title="По размеру">
            <IconButton
              size="small"
              aria-label="Сбросить к 100%"
              onClick={() => setZoom(1)}
              sx={{ width: 30, height: 30 }}
            >
              <ArrowsIn size={14} />
            </IconButton>
          </Tooltip>
        )}
      </Box>
    </Box>
  );
}
