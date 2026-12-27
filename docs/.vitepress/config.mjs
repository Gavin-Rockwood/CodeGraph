import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'CodeGraph',
  description: 'Design a codebase as a graph, generate code from it, and keep the two in sync.',
  base: '/CodeGraph/',

  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/CodeGraph/favicon.svg' }]
  ],

  themeConfig: {
    nav: [
      { text: 'Demo', link: '/demo/index.html', target: '_self' },
      { text: 'Guide', link: '/guide' },
      { text: 'CLI', link: '/cli-reference' },
      { text: 'Graph concepts', link: '/graph-concepts' },
      { text: 'MCP / AI', link: '/mcp-integration' },
      {
        text: 'GitHub',
        link: 'https://github.com/Gavin-Rockwood/CodeGraph',
        target: '_blank'
      }
    ],

    sidebar: [
      {
        text: 'Getting started',
        items: [
          { text: 'Introduction', link: '/guide' },
        ]
      },
      {
        text: 'Reference',
        items: [
          { text: 'CLI reference', link: '/cli-reference' },
          { text: 'Graph concepts', link: '/graph-concepts' },
          { text: 'MCP / AI integration', link: '/mcp-integration' },
        ]
      }
    ],

    socialLinks: [
      { icon: 'github', link: 'https://github.com/Gavin-Rockwood/CodeGraph' }
    ],

    footer: {
      message: 'CodeGraph'
    },

    search: {
      provider: 'local'
    }
  }
})
