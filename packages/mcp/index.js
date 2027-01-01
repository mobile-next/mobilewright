#!/usr/bin/env node
// `doctor` is mobilewright's own command, run in this process. Everything else is mobile-mcp's.
if (process.argv[2] === 'doctor') {
  await import('mobilewright/cli');
} else {
  await import('@mobilenext/mobile-mcp/lib/index.js');
}
