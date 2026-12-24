# Security and privacy

## Reporting a problem

Use GitHub's [private reporting form](https://github.com/shifatrHtH/openchamber-usage-forecast/security/advisories/new). Include the extension and desktop versions, operating system, and a description using sample data. Please keep sensitive details out of public issues. Do not attach provider credentials, chat logs, settings files, local history or service tokens.

## Permissions and data

OpenChamber's **Run a local service** permission starts a program with the same OS access as your user account. Review `service/` before allowing it. The extension does not need provider keys, shell commands or a separate account. Its service binds to `127.0.0.1` and uses OpenChamber's service authorization for health and snapshot requests.

The service reads `desktopLocalPort` from the local OpenChamber settings file. It uses fixed local endpoints for the extension catalog, current quotas and aggregate session statistics. OpenChamber itself may contact your providers. The extension has no external analytics or model calls.

Device history contains times, percentages and an account scope when supplied. It is local application data, not an encrypted vault. Up to three completed cycles plus the current cycle are kept for each meter. Without an account scope, persistence is opt-in and can combine accounts. Use **Clear history → Clear all** before changing accounts. This removes the extension's local quota records and resets that choice. Close other Usage Forecast views first so they don't start recording again.

## Releases

Use the current tagged release. Compare the ZIP's SHA-256 digest with the accompanying `.sha256` file to check that the download matches. This is an integrity check, not a signature. If a release misbehaves, disable it in **Settings → Extensions** and report the version.
