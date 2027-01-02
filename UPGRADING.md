# Upgrading Mobilewright

Mobilewright keeps backward compatibility, so most upgrades need no changes to your tests. Sometimes a bug fix changes a behavior that a test relied on.

1. Upgrade, then run your tests. If they pass, you are done.
2. If a test breaks, look in the [changelog](CHANGELOG.md) for lines that start with `BREAK`, in every version after the one you had.
3. If the test uses a function named there, or in the fix with the same PR number, adapt the test to the new behavior.

If a test breaks and no `BREAK` line explains it, please [open an issue](https://github.com/mobile-next/mobilewright/issues).
