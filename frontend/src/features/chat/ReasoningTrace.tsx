import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, Button, Collapse, keyframes } from '@mui/material';
import { Brain, CaretDown, Check, Copy } from '@phosphor-icons/react';

export interface SearchItem {
  query: string;
  summary: string;
}

interface Props {
  reasoning?: string;
  /** Reasoning is actively streaming in — force the panel open and auto-scroll to the newest text. */
  live?: boolean;
}

const thinkingShimmer = keyframes`
  0% { background-position: 160% 0; }
  100% { background-position: -60% 0; }
`;

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function CollapsibleSection({
  icon,
  label,
  copyText,
  maxHeight = 280,
  live = false,
  children,
}: {
  icon: ReactNode;
  label: string;
  copyText?: string;
  maxHeight?: number;
  live?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(live);
  const [copied, setCopied] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Force-open (and keep open) while live; user can still collapse manually once it settles.
  useEffect(() => {
    if (live) setOpen(true);
  }, [live]);

  useEffect(() => {
    if (live && open && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [live, open, children]);

  const handleCopy = async () => {
    if (!copyText) return;
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be unavailable outside secure context.
    }
  };

  return (
    <Box sx={{ mb: 1.25 }}>
      <Box
        component="button"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          border: '1px solid',
          borderColor: open || live ? 'var(--bt-line)' : 'var(--bt-hairline)',
          borderRadius: '999px',
          bgcolor: open ? 'var(--bt-overlay)' : 'var(--bt-overlay-faint)',
          color: 'text.secondary',
          fontFamily: 'inherit',
          fontSize: '0.78rem',
          fontWeight: 500,
          px: 1.35,
          py: 0.55,
          cursor: 'pointer',
          transition: 'color 150ms ease-out, background-color 150ms ease-out, border-color 150ms ease-out',
          '&:hover': { color: 'text.primary', borderColor: 'var(--bt-line)', bgcolor: 'var(--bt-overlay)' },
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
        }}
      >
        <Box component="span" sx={{ display: 'flex', color: 'primary.light' }}>{icon}</Box>
        <Box
          component="span"
          sx={
            live
              ? {
                  backgroundImage: 'linear-gradient(90deg, var(--bt-ink-2) 0%, var(--bt-ink) 50%, var(--bt-ink-2) 100%)',
                  backgroundSize: '220% 100%',
                  WebkitBackgroundClip: 'text',
                  backgroundClip: 'text',
                  color: 'transparent',
                  animation: `${thinkingShimmer} 2s linear infinite`,
                  '@media (prefers-reduced-motion: reduce)': { animation: 'none', backgroundImage: 'none', color: 'var(--bt-ink-2)' },
                }
              : undefined
          }
        >
          {label}
        </Box>
        {live && (
          <Box
            sx={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              bgcolor: 'primary.light',
              animation: 'ds-reasoning-pulse 1.2s ease-in-out infinite',
              '@keyframes ds-reasoning-pulse': {
                '0%, 100%': { opacity: 0.3 },
                '50%': { opacity: 1 },
              },
              '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
            }}
          />
        )}
        <CaretDown size={13} weight="bold" style={{ transition: 'transform 0.2s', transform: open ? 'rotate(180deg)' : 'none' }} />
      </Box>
      <Collapse in={open}>
        <Box
          sx={{
            mt: 1,
            borderRadius: '14px',
            bgcolor: 'var(--bt-panel)',
            border: '1px solid var(--bt-hairline)',
            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.06)',
            overflow: 'hidden',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              px: 1.5,
              py: 0.6,
              borderBottom: '1px solid var(--bt-hairline)',
              bgcolor: 'var(--bt-overlay-faint)',
            }}
          >
            <Box sx={{ fontSize: '0.72rem', fontWeight: 600, letterSpacing: '0.03em', color: 'text.muted' }}>
              Ход рассуждений
            </Box>
            {copyText && (
              <Button
                size="small"
                onClick={() => void handleCopy()}
                startIcon={copied ? <Check size={13} weight="bold" /> : <Copy size={13} />}
                sx={{
                  minWidth: 0,
                  minHeight: 26,
                  px: 0.9,
                  py: 0.15,
                  borderRadius: '7px',
                  fontSize: '0.72rem',
                  fontWeight: 500,
                  textTransform: 'none',
                  color: copied ? 'var(--bt-success)' : 'text.secondary',
                }}
              >
                {copied ? 'Скопировано' : 'Копировать'}
              </Button>
            )}
          </Box>
          <Box
            ref={bodyRef}
            sx={{
              p: 1.5,
              fontSize: '0.8125rem',
              color: 'text.secondary',
              lineHeight: 1.62,
              whiteSpace: 'pre-wrap',
              maxHeight,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              scrollbarWidth: 'thin',
            }}
          >
            {children}
          </Box>
        </Box>
      </Collapse>
    </Box>
  );
}

export function ReasoningTrace({ reasoning, live }: Props) {
  if (!reasoning) return null;
  const words = wordCount(reasoning);
  return (
    <Box sx={{ mb: 1.5 }}>
      <CollapsibleSection
        icon={<Brain size={15} weight="duotone" />}
        label={live ? 'Размышляет…' : `Размышления · ${words} слов`}
        copyText={reasoning}
        live={live}
      >
        {reasoning}
      </CollapsibleSection>
    </Box>
  );
}
