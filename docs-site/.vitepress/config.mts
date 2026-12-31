import { defineConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'

const source = 'https://github.com/Kairose-master/mobile-web3'
const base = `/${(process.env.DOCS_BASE || '/mobile-web3/').replace(/^\/+|\/+$/g, '')}`
const pages = [
  ['', 'Overview', '개요'],
  ['architecture', 'Architecture', '아키텍처'],
  ['tutorial', 'Integration tutorial', '연동 튜토리얼'],
  ['security', 'Security model', '보안 모델'],
  ['mcp', 'MCP server', 'MCP 서버'],
  ['a2a', 'A2A binding', 'A2A 바인딩'],
  ['meshkit', 'MeshKit adapter', 'MeshKit 어댑터'],
  ['maroo-testnet', 'Maroo testnet', 'Maroo 테스트넷'],
]

function navigation(ko: boolean) {
  const prefix = ko ? '/ko/' : '/'
  const guides = pages.map(([path, en, kr]) => ({ text: ko ? kr : en, link: prefix + path }))
  const api = { text: ko ? 'API 레퍼런스 (영어)' : 'API reference', link: '/api/' }
  // The book is static HTML, not a VitePress route.
  const book = { text: ko ? '웹북' : 'Book (Korean)', link: '/book/', target: '_self' }
  return {
    nav: [guides[0], guides[2], api, book],
    sidebar: [
      { text: ko ? '시작하기' : 'Get started', items: guides.slice(0, 4) },
      { text: ko ? '연동 가이드' : 'Integration guides', items: guides.slice(4) },
      { text: ko ? '레퍼런스' : 'Reference', items: [api] },
    ],
    outlineTitle: ko ? '이 페이지에서' : 'On this page',
    docFooter: ko ? { prev: '이전 페이지', next: '다음 페이지' } : undefined,
  }
}

export default withMermaid(defineConfig({
  title: 'mobile-web3',
  description: 'Owner-approved App2App conversions between in-app points and OKRW.',
  srcDir: 'site',
  base: base === '/' ? base : `${base}/`,
  ignoreDeadLinks: false,
  themeConfig: {
    // Both locales share the English-only API; switching languages opens the locale home.
    i18nRouting: false,
    socialLinks: [{ icon: 'github', link: source }],
    search: { provider: 'local' },
    footer: { copyright: 'Apache-2.0 · Independent prototype' },
  },
  locales: {
    root: { label: 'English', lang: 'en', themeConfig: navigation(false) },
    ko: {
      label: '한국어', lang: 'ko',
      description: '소유자 승인으로 앱 포인트와 OKRW를 전환하는 App2App SDK.',
      themeConfig: navigation(true),
    },
  },
  mermaid: {
    securityLevel: 'strict',
    sequence: { useMaxWidth: true, diagramMarginX: 8, actorMargin: 22, wrap: true },
  },
  mermaidPlugin: {},
}))
