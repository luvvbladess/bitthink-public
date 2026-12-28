import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Box, Typography } from '@mui/material';
import { ArrowLeft } from '@phosphor-icons/react';
import { motion, useReducedMotion } from 'framer-motion';
import { CHAT_COL } from '@/features/chat/chatColumn';
import { HOVER_FINE } from '@/theme/effects';

export interface AccountNavItem {
  id: string;
  label: string;
  icon?: ReactNode;
}

export const accountPanelSx = {
  p: { xs: 2, sm: 2.25 },
  borderRadius: '16px',
  bgcolor: 'var(--bt-panel)',
  border: '1px solid var(--bt-hairline)',
} as const;

export function AccountPageShell({
  title,
  lede,
  nav,
  children,
}: {
  title: string;
  lede?: string;
  nav?: AccountNavItem[];
  children: ReactNode;
}) {
  const reduce = useReducedMotion();
  const location = useLocation();
  const chatId = (location.state as { chatId?: unknown } | null)?.chatId;
  const backTo = typeof chatId === 'string' && chatId ? `/chat?c=${encodeURIComponent(chatId)}` : '/chat';
  const [activeId, setActiveId] = useState<string>(nav?.[0]?.id || '');

  useEffect(() => {
    if (!nav?.length) return;
    setActiveId(nav[0].id);
    if (typeof IntersectionObserver === 'undefined') return;
    const elements = nav
      .map((item) => document.getElementById(item.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (!elements.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) setActiveId(visible[0].target.id);
      },
      { rootMargin: '-88px 0px -65% 0px', threshold: 0 },
    );
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [nav]);

  const jumpTo = (id: string) => {
    setActiveId(id);
    const target = document.getElementById(id);
    target?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };

  const hasNav = Boolean(nav?.length);

  return (
    <Box sx={{ pt: { xs: 9, md: 10 }, pb: { xs: 10, md: 8 } }}>
      <Box sx={{ ...CHAT_COL, maxWidth: hasNav ? 960 : 720 }}>
        <motion.div
          initial={reduce ? false : { opacity: 0, transform: 'translateY(8px)' }}
          animate={{ opacity: 1, transform: 'translateY(0px)' }}
          transition={{ duration: reduce ? 0 : 0.2, ease: [0.23, 1, 0.32, 1] }}
        >
          <Box
            component={Link}
            to={backTo}
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.75,
              mb: 1.75,
              px: 1.25,
              py: 0.6,
              borderRadius: '999px',
              border: '1px solid var(--bt-hairline)',
              bgcolor: 'var(--bt-panel)',
              color: 'text.secondary',
              textDecoration: 'none',
              fontSize: '0.8125rem',
              fontWeight: 500,
              transition: 'color 150ms ease-out, border-color 150ms ease-out, background-color 150ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
              [HOVER_FINE]: {
                '&:hover': { color: 'text.primary', borderColor: 'var(--bt-line)', bgcolor: 'var(--bt-overlay-faint)' },
              },
              '&:active': { transform: 'scale(0.97)' },
              '&:focus-visible': { outline: '2px solid var(--bt-accent)', outlineOffset: 2 },
            }}
          >
            <ArrowLeft size={14} weight="bold" aria-hidden />
            В чат
          </Box>
          <Typography
            component="h1"
            sx={{
              mb: lede ? 0.75 : 3,
              fontSize: { xs: '1.5rem', md: '1.75rem' },
              fontWeight: 600,
              letterSpacing: '-0.03em',
              lineHeight: 1.2,
              textWrap: 'balance',
            }}
          >
            {title}
          </Typography>
          {lede ? (
            <Typography
              sx={{
                color: 'text.secondary',
                mb: 3,
                maxWidth: '46ch',
                fontSize: '0.9375rem',
                lineHeight: 1.5,
              }}
            >
              {lede}
            </Typography>
          ) : null}
        </motion.div>

        {hasNav ? (
          <Box sx={{ display: { xs: 'block', lg: 'flex' }, gap: 3.5, alignItems: 'flex-start' }}>
            <Box
              component="nav"
              aria-label="Разделы настроек"
              sx={{
                display: { xs: 'flex', lg: 'none' },
                gap: 0.75,
                mb: 2,
                pb: 0.5,
                overflowX: 'auto',
                scrollbarWidth: 'none',
                '&::-webkit-scrollbar': { display: 'none' },
              }}
            >
              {nav!.map((item) => {
                const active = activeId === item.id;
                return (
                  <Box
                    key={item.id}
                    component="a"
                    href={`#${item.id}`}
                    onClick={(e) => { e.preventDefault(); jumpTo(item.id); }}
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 0.65,
                      flexShrink: 0,
                      px: 1.35,
                      py: 0.75,
                      minHeight: 36,
                      borderRadius: '999px',
                      border: '1px solid',
                      borderColor: active ? 'var(--bt-line)' : 'var(--bt-hairline)',
                      bgcolor: active ? 'var(--bt-glow)' : 'var(--bt-panel)',
                      color: active ? 'primary.light' : 'text.secondary',
                      textDecoration: 'none',
                      fontSize: '0.8125rem',
                      fontWeight: active ? 600 : 500,
                      whiteSpace: 'nowrap',
                      transition: 'color 150ms ease-out, background-color 150ms ease-out, border-color 150ms ease-out',
                    }}
                  >
                    {item.icon}
                    {item.label}
                  </Box>
                );
              })}
            </Box>

            <Box
              component="nav"
              aria-label="Разделы настроек"
              sx={{
                display: { xs: 'none', lg: 'flex' },
                flexDirection: 'column',
                gap: 0.35,
                width: 200,
                flexShrink: 0,
                position: 'sticky',
                top: 84,
                alignSelf: 'flex-start',
              }}
            >
              {nav!.map((item) => {
                const active = activeId === item.id;
                return (
                  <Box
                    key={item.id}
                    component="a"
                    href={`#${item.id}`}
                    onClick={(e) => { e.preventDefault(); jumpTo(item.id); }}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1,
                      px: 1.25,
                      py: 0.85,
                      borderRadius: '10px',
                      border: '1px solid',
                      borderColor: active ? 'var(--bt-line)' : 'transparent',
                      bgcolor: active ? 'var(--bt-glow)' : 'transparent',
                      color: active ? 'primary.light' : 'text.secondary',
                      textDecoration: 'none',
                      fontSize: '0.875rem',
                      fontWeight: active ? 600 : 500,
                      transition: 'color 150ms ease-out, background-color 150ms ease-out, border-color 150ms ease-out',
                      [HOVER_FINE]: {
                        '&:hover': {
                          color: active ? 'primary.light' : 'text.primary',
                          bgcolor: active ? 'var(--bt-glow)' : 'var(--bt-overlay-faint)',
                        },
                      },
                      '&:focus-visible': { outline: '2px solid var(--bt-accent)', outlineOffset: 2 },
                    }}
                  >
                    <Box component="span" sx={{ display: 'grid', placeItems: 'center', opacity: active ? 1 : 0.78 }}>
                      {item.icon}
                    </Box>
                    {item.label}
                  </Box>
                );
              })}
            </Box>

            <Box sx={{ flex: 1, minWidth: 0, maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {children}
            </Box>
          </Box>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>{children}</Box>
        )}
      </Box>
    </Box>
  );
}

export function AccountSection({
  id,
  title,
  hint,
  icon,
  action,
  children,
  featured = false,
}: {
  id?: string;
  title?: string;
  hint?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  featured?: boolean;
}) {
  return (
    <Box
      id={id}
      sx={{
        ...accountPanelSx,
        scrollMarginTop: { xs: 120, lg: 84 },
        ...(featured && {
          borderColor: 'var(--bt-line)',
          bgcolor: 'var(--bt-panel)',
          backgroundImage: 'linear-gradient(180deg, var(--bt-glow) 0%, transparent 64%)',
        }),
      }}
    >
      {(title || action) && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 1.5,
            mb: children ? 2 : 0,
          }}
        >
          <Box sx={{ minWidth: 0, display: 'flex', alignItems: 'flex-start', gap: 1.25 }}>
            {icon && (
              <Box
                aria-hidden
                sx={{
                  width: 30,
                  height: 30,
                  flexShrink: 0,
                  display: 'grid',
                  placeItems: 'center',
                  borderRadius: '9px',
                  bgcolor: 'var(--bt-overlay-faint)',
                  border: '1px solid var(--bt-hairline)',
                  color: 'primary.light',
                  mt: 0.1,
                }}
              >
                {icon}
              </Box>
            )}
            <Box sx={{ minWidth: 0 }}>
              {title ? (
                <Typography sx={{ fontWeight: 600, fontSize: '0.9375rem', letterSpacing: '-0.02em' }}>
                  {title}
                </Typography>
              ) : null}
              {hint ? (
                <Typography sx={{ color: 'text.secondary', mt: 0.4, fontSize: '0.8125rem', lineHeight: 1.45, maxWidth: '48ch' }}>
                  {hint}
                </Typography>
              ) : null}
            </Box>
          </Box>
          {action}
        </Box>
      )}
      {children}
    </Box>
  );
}
