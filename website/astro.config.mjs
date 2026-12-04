// @ts-check
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';

export default defineConfig({
  site: 'https://huexolotl.crate-works.org',
  integrations: [
    starlight({
      title: 'huexolotl',
      description: 'A ready-to-run repository for RO-Crates, part of CrateWorks.',
      logo: { light: './src/assets/logo-light.svg', dark: './src/assets/logo-dark.svg' },
      favicon: '/favicon.svg',
      head: [{ tag: 'link', attrs: { rel: 'icon', href: '/favicon.ico', sizes: '32x32' } }],
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/crate-works/huexolotl' }],
      editLink: { baseUrl: 'https://github.com/crate-works/huexolotl/edit/main/website/' },
      customCss: ['./src/styles/global.css'],
      components: {
        Footer: './src/components/Footer.astro',
        SocialIcons: './src/components/SocialIcons.astro',
      },
      plugins: [starlightLinksValidator()],
      sidebar: [
        { label: 'Introduction', items: [{ autogenerate: { directory: 'introduction' } }] },
        { label: 'Install', items: [{ autogenerate: { directory: 'install' } }] },
        { label: 'Configure', items: [{ autogenerate: { directory: 'configure' } }] },
        { label: 'Operate', items: [{ autogenerate: { directory: 'operate' } }] },
        { label: 'Reference', items: [{ autogenerate: { directory: 'reference' } }] },
      ],
    }),
  ],
});
