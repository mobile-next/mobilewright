/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
const sidebars = {
  docs: [
    {
      type: 'category',
      label: 'Getting Started',
      collapsed: false,
      items: [
        'getting-started/intro',
        'getting-started/writing-tests',
        'getting-started/running-tests',
        'getting-started/ci',
        'getting-started/windows',
        'getting-started/real-iphone',
      ],
    },
    {
      type: 'category',
      label: 'Mobilewright Test',
      collapsed: false,
      items: [
        'test/configuration',
        'test/cli',
        'test/fixtures',
        'test/parallelism',
        'test/projects',
        'test/retries',
        'test/sharding',
        'test/timeouts',
      ],
    },
    {
      type: 'category',
      label: 'Guides',
      collapsed: false,
      items: [
        'guides/actions',
        'guides/assertions',
        'guides/auto-waiting',
        'guides/best-practices',
        'guides/codegen',
        'guides/coding-agents',
        'guides/deep-links',
        'guides/dialogs',
        'guides/docker',
        'guides/geolocation',
        'guides/inspector',
        'guides/launch-arguments',
        'guides/locators',
        'guides/mcp-to-ci',
        'guides/migrate-from-appium',
        'guides/migrate-from-maestro',
        'guides/network-interception',
        'guides/screenshots',
        'guides/troubleshooting',
        'guides/webviews',
      ],
    },
    {
      type: 'category',
      label: 'Frameworks',
      collapsed: false,
      items: [
        'frameworks/flutter',
        'frameworks/kotlin-multiplatform',
      ],
    },
    {
      type: 'category',
      label: 'Agent CLI',
      collapsed: false,
      items: [
        'agent-cli/introduction',
      ],
    },
    {
      type: 'category',
      label: 'Cloud Providers',
      collapsed: false,
      items: [
        'cloud-providers/index',
        'cloud-providers/mobile-next-cloud',
        'cloud-providers/browserstack',
        'cloud-providers/testingbot',
        'cloud-providers/saucelabs',
        'cloud-providers/testmu',
      ],
    },
    {
      type: 'category',
      label: 'Integrations',
      collapsed: false,
      items: [
        'integrations/datadog',
        'integrations/checkly',
        'integrations/allure',
      ],
    },
    'changelog',
    {
      type: 'link',
      label: 'Community (Slack)',
      href: 'https://mobilenext.ai/join-slack',
    },
  ],
};

export default sidebars;
