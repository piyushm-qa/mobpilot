import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import { themes as prismThemes } from 'prism-react-renderer';

const config: Config = {
  title: 'MobPilot',
  tagline: 'AI-driven mobile QA studio',
  favicon: 'img/favicon.svg',
  url: 'https://mobpilot-docs.netlify.app',
  baseUrl: '/',
  organizationName: 'wmt-tushar',
  projectName: 'mobpilot',
  onBrokenLinks: 'warn',
  onBrokenMarkdownLinks: 'warn',
  i18n: { defaultLocale: 'en', locales: ['en'] },

  presets: [
    [
      'classic',
      {
        docs: {
          // Serve docs at the site root — no separate /docs/ prefix.
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
          editUrl: 'https://github.com/wmt-tushar/mobpilot/tree/main/docs-site/',
        },
        blog: false,
        theme: { customCss: './src/css/custom.css' },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    image: 'img/social-card.svg',
    colorMode: { defaultMode: 'dark', respectPrefersColorScheme: true },
    navbar: {
      title: 'MobPilot',
      logo: { alt: 'MobPilot', src: 'img/logo.svg' },
      items: [
        { to: '/', label: 'Docs', position: 'left' },
        { to: '/quick-start', label: 'Quick Start', position: 'left' },
        { to: '/installation', label: 'Install', position: 'left' },
        { to: '/configuration', label: 'Config', position: 'left' },
        {
          href: 'https://drive.google.com/drive/folders/1Wj18gLbql0MSCwhT-J_VsP94fRkXQngt?usp=sharing',
          label: '📥 Download',
          position: 'right',
          className: 'navbar-download-link',
        },
        {
          href: 'https://gitlab.webmobtech.biz/mobile-demos/mobpilot',
          label: 'GitLab',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Docs',
          items: [
            { label: 'Intro', to: '/' },
            { label: 'Quick Start', to: '/quick-start' },
            { label: 'Installation', to: '/installation' },
            { label: 'Configuration', to: '/configuration' },
            { label: 'Troubleshooting', to: '/troubleshooting' },
          ],
        },
        {
          title: 'Project',
          items: [
            { label: 'GitHub', href: 'https://github.com/wmt-tushar/mobpilot' },
            { label: 'Issues', href: 'https://github.com/wmt-tushar/mobpilot/issues' },
          ],
        },
      ],
      copyright: `MobPilot · WebMobTech · ${new Date().getFullYear()}`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
