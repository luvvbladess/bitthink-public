import { useEffect } from 'react';
import { Box } from '@mui/material';
import { Brain, GoogleLogo, Palette, SlidersHorizontal, SquaresFour, User } from '@phosphor-icons/react';
import { AccountPageShell, AccountSection } from '@/features/account/AccountChrome';
import { MemorySection } from '@/features/settings/MemorySection';
import { SkillsSection } from '@/features/settings/SkillsSection';
import { GoogleSection } from '@/features/settings/GoogleSection';
import { AppearancePanel, InstructionsPanel, ProfilePanel } from '@/features/settings/SettingsPanels';
import { BRAND_NAME } from '@/brand';
import { applyPageMeta } from '@/seo';

export default function SettingsPage() {
  useEffect(() => {
    applyPageMeta({
      title: `Настройки – ${BRAND_NAME}`,
      canonicalPath: '/settings',
      noindex: true,
    });
  }, []);

  const settingsNav = [
    { id: 'profile', label: 'Профиль', icon: <User size={16} /> },
    { id: 'appearance', label: 'Оформление', icon: <Palette size={16} /> },
    { id: 'memory', label: 'Память', icon: <Brain size={16} /> },
    { id: 'skills', label: 'Скилы', icon: <SquaresFour size={16} /> },
    { id: 'google', label: 'Google', icon: <GoogleLogo size={16} /> },
    { id: 'instructions', label: 'Как отвечать', icon: <SlidersHorizontal size={16} /> },
  ];

  return (
    <AccountPageShell title="Настройки" lede="Имя, тема, память, скилы и правила для ответов." nav={settingsNav}>
      <Box id="profile" sx={{ scrollMarginTop: { xs: 120, lg: 84 } }}>
        <ProfilePanel />
      </Box>

      <AccountSection id="appearance" icon={<Palette size={16} weight="bold" />} title="Оформление" hint="В режиме «Система» яркость меняется вместе с темой устройства. Палитра сохраняется.">
        <AppearancePanel />
      </AccountSection>

      <AccountSection
        id="memory"
        icon={<Brain size={16} weight="bold" />}
        title="Память"
        hint="Сюда попадают устойчивые предпочтения: тон, формат, язык. Не текущие задачи и не прошлые файлы. Можно выключить, поправить или стереть."
      >
        <MemorySection />
      </AccountSection>

      <AccountSection
        id="skills"
        icon={<SquaresFour size={16} weight="bold" />}
        title="Скилы"
        hint="Свои действуют в любом чате. Из общих: часть везде, остальные только в Оркестраторе."
      >
        <SkillsSection />
      </AccountSection>

      <AccountSection
        id="google"
        icon={<GoogleLogo size={16} weight="bold" />}
        title="Google"
        hint="Оркестратор читает вашу почту Gmail и файлы Диска, смотрит календарь и по вашей просьбе добавляет в него встречи. Письма не отправляет, файлы не меняет."
      >
        <GoogleSection />
      </AccountSection>

      <AccountSection
        id="instructions"
        icon={<SlidersHorizontal size={16} weight="bold" />}
        title="Как отвечать"
        hint="Эти правила добавляются ко всем новым ответам. Модель и глубину размышлений выбираете в чате."
      >
        <InstructionsPanel />
      </AccountSection>
    </AccountPageShell>
  );
}
