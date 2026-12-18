import './globals.css'

import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'

import { AmbientBackground } from '@/components/AmbientBackground'
import { AppProviders } from '@/components/AppProviders'
import { AppShell } from '@/components/AppShell'
import { ButtonGlow } from '@/components/ButtonGlow'
import { StaticAssetCacheRegistrar } from '@/components/pwa/StaticAssetCacheRegistrar'
import { PRODUCT_DISPLAY_NAME } from '@/constants/brand'
import { LOCALE_HTML_LANG } from '@/lib/i18n'
import { resolveRequestLocale } from '@/lib/i18n/server'
import { HERO_OG_IMAGE, SITE_URL } from '@/lib/seo/landing-metadata'
import { THEME_BOOT_SCRIPT } from '@/lib/theme'
import { resolveRequestTheme } from '@/lib/theme/server'

/** Self-hosted fonts so CI / offline builds do not call fonts.google.com */
const display = localFont({
  src: './fonts/outfit-latin-wght-normal.woff2',
  variable: '--font-display',
  weight: '500 700',
  display: 'swap',
})

const body = localFont({
  src: './fonts/manrope-latin-wght-normal.woff2',
  variable: '--font-body',
  weight: '400 700',
  display: 'swap',
})

const mono = localFont({
  src: './fonts/jetbrains-mono-latin-wght-normal.woff2',
  variable: '--font-mono',
  weight: '400 500',
  display: 'swap',
})

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: PRODUCT_DISPLAY_NAME,
    template: `%s | ${PRODUCT_DISPLAY_NAME}`,
  },
  description: 'Organic World Tree Git graph visualization, repository diagnostics, and local-first AI workbench.',
  openGraph: {
    siteName: PRODUCT_DISPLAY_NAME,
    type: 'website',
    images: [
      {
        url: HERO_OG_IMAGE,
        width: 1672,
        height: 941,
        alt: 'Yggit World Tree Git Visualization',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    images: [HERO_OG_IMAGE],
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
}

const DEV_SW_CACHE_GUARD_SCRIPT = `(function(){if(typeof window==='undefined'||!('caches' in window))return;window.caches.keys().then(function(keys){var stale=keys.filter(function(k){return k.indexOf('yggit-static-')===0;});if(stale.length===0){try{window.sessionStorage.removeItem('yggit.devSwCachePurged');}catch(e){}if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(function(regs){regs.forEach(function(r){r.update().catch(function(){});});}).catch(function(){});}return;}var waitSw=('serviceWorker' in navigator)?navigator.serviceWorker.getRegistrations().then(function(regs){if(!regs||regs.length===0)return;return new Promise(function(resolve){var done=false;var finish=function(){if(!done){done=true;resolve();}};navigator.serviceWorker.addEventListener('controllerchange',finish,{once:true});Promise.all(regs.map(function(r){return r.update().catch(function(){});})).then(function(){setTimeout(finish,350);});});}).catch(function(){}):Promise.resolve();waitSw.then(function(){return window.caches.keys().then(function(nextKeys){return Promise.all(nextKeys.filter(function(k){return k.indexOf('yggit-static-')===0;}).map(function(k){return window.caches.delete(k);}));});}).then(function(){try{if(!window.sessionStorage.getItem('yggit.devSwCachePurged')){window.sessionStorage.setItem('yggit.devSwCachePurged','1');window.location.reload();}}catch(e){window.location.reload();}});}).catch(function(){});})();`

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  const [{ locale, preference }, { theme, preference: themePreference }] = await Promise.all([resolveRequestLocale(), resolveRequestTheme()])
  const bootScript = process.env.NODE_ENV === 'production' ? THEME_BOOT_SCRIPT : `${THEME_BOOT_SCRIPT};${DEV_SW_CACHE_GUARD_SCRIPT}`

  return (
    // Extensions may inject root attributes before hydration; keep suppression scoped to html.
    <html
      suppressHydrationWarning
      lang={LOCALE_HTML_LANG[locale]}
      data-theme={theme}
      style={{ colorScheme: theme }}
      className={`${display.variable} ${body.variable} ${mono.variable} h-full`}
    >
      <body className="h-full overflow-hidden">
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
        <AmbientBackground />
        <ButtonGlow />
        <AppProviders locale={locale} preference={preference} theme={theme} themePreference={themePreference}>
          <AppShell>{children}</AppShell>
        </AppProviders>
        <StaticAssetCacheRegistrar />
        {process.env.VERCEL === '1' ? <Analytics /> : null}
      </body>
    </html>
  )
}
