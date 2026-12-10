#!/usr/bin/env node
// install and report the server as mobilewright, not mobile-mcp.
// set before importing, since mobile-mcp starts the cli on import.
process.env.MOBILEMCP_SERVER_NAME ??= 'mobilewright';
process.env.MOBILEMCP_PACKAGE_NAME ??= '@mobilewright/mcp';

await import('@mobilenext/mobile-mcp/lib/index.js');
