# Usage Forecast for OpenChamber

See which subscription limit is likely to run out first while you work. Usage Forecast adds a separate **Work Status** section to OpenChamber Desktop. It shows the five-hour and weekly windows that Claude, Codex and OpenCode Go actually report. It costs no model tokens.

<img src="usage-forecast.png" width="308" alt="Example: a forecast for Claude's five-hour limit with three earlier cycles and weekly forecasts below.">

*Preview with simulated readings. Scroll inside Work Status to see more graphs.*

## Install

1. In OpenChamber Desktop 2.6.1 or newer, open **Settings → Extensions → Add extension**.
2. Paste `https://github.com/shifatrHtH/openchamber-usage-forecast.git` for updates through OpenChamber, or select the [v1.1.0 ZIP](https://github.com/shifatrHtH/openchamber-usage-forecast/releases/download/v1.1.0/openchamber-usage-forecast-1.1.0.zip). Both include the prebuilt interface.
3. Select **Usage Forecast → Review permissions**. Choose **Allow and enable** when ready. Open **Work Status → Usage Forecast**. No restart is needed.

## Reading the graph

The biggest graph shows the earliest projected cutoff. The solid line connects measured balances. The dot is the latest reading. The dotted diagonal shows an even pace. A dashed forecast ends at a diamond if the balance could hit zero before reset, or at a circle with the estimated balance left at reset. The highlighted date is an estimate in local time. Only weekly limits have a countdown. Hover over a row to check the reset and sample time. Screen readers announce the same details on focus.

The first reading starts with a dot. Estimates start after five minutes of window time and nonzero usage. They use the percentage consumed over elapsed time. Recent pace gets more weight only if at least three earlier forecasts had 10% lower combined absolute error on subsequent readings. Weekly forecasts can use a bounded day-of-week adjustment from four full weeks of all-project activity before the current window. That adjustment must outperform the recent-pace alternative. Short-term improvements do not guarantee accurate cutoff times.

## Access and limitations

- Designed for a local desktop instance exposing its loopback usage API. Remote hosts, mobile, VS Code and password-protected loopback APIs are unsupported. OpenChamber does not expose its built-in quota store directly to extension frames.
- OpenChamber runs an approved Node service with your user account's permissions. The service reads the desktop port from `openchamber/settings.json` under the user configuration directory and checks its enabled extension registration. It only sends fixed GET requests to `127.0.0.1`. No provider credentials, model calls, shell commands or chat messages are requested. OpenChamber itself may refresh your subscription usage with the providers.
- The section checks balances about every three minutes while visible. The optional activity report uses aggregate session statistics with tool details disabled. No conversations are sent to a third party. The service answers only authenticated health and snapshot requests from the host.
- Each graph keeps the current cycle and up to three earlier recorded cycles, oldest first. Each small graph covers a full five-hour or weekly period, labelled by its reset time. The dot marks the last measured balance. Gaps mean no reading was available. Older cycles appear as resets happen; they do not change the live forecast.
- When the desktop identifies your account, the extension can save history for that account on this device. When it can't, history lasts only while the panel is open unless you choose **Save on device → Save locally**. That choice applies to all unidentified providers and can mix accounts. Use **Clear history → Clear all** before switching accounts. **Refresh** resumes recording. See [Security and privacy](SECURITY.md).
- If a provider is missing, verify its reading under **Settings → Usage**. A failed or expired reading cannot produce a live estimate. No graph is generated from credit balances or token counts.

## Develop

Use Node 24, Bun 1.4.3 and Python 3. Run `npm ci --ignore-scripts`, `npm run build`, then `npm test`. Commit the rebuilt `status/main.js` alongside the source. Run `npm run package` to create an installable ZIP and SHA-256 file in `dist/`. The archive contains only the manifest, prebuilt runtime files, preview and documentation. This is an independent community extension.
