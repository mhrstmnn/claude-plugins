# playwright-headless

A [Claude Code](https://code.claude.com) plugin that gives Claude a headless browser, so it can review a web page itself: open it, read its accessibility snapshot, click and type through it, take screenshots, and read its console and network requests. It runs Microsoft's [Playwright MCP](https://github.com/microsoft/playwright-mcp) server.

## Why not the official playwright plugin

The official marketplace's `playwright` plugin runs the same server, but in a way that gets in the way of unattended reviews:

- It runs `npx @playwright/mcp@latest`, so every new release reaches you unannounced. This plugin pins the version, and an update of the plugin moves it.
- It opens a visible browser window, which takes focus. This plugin runs headless.
- It uses Google Chrome. This plugin uses Playwright's own Chromium, so it doesn't need Chrome installed and doesn't touch your Chrome.
- It keeps its browser profile on disk, in Playwright MCP's cache directory (`ms-playwright-mcp`), so two Claude sessions in one project can't use the browser at once, and cookies and logins carry over from one review to the next. This plugin starts each session with a fresh profile in memory.
- It saves screenshots and snapshots into `.playwright-mcp/` in your project. This plugin saves them in its data directory instead. Claude still gets screenshots and snapshots in the tool results.

Install one or the other, not both: they offer the same tools.

## Install

```sh
claude plugin marketplace add mhrstmnn/claude-plugins
claude plugin install playwright-headless@mhrstmnn
```

Or in a session: `/plugin marketplace add mhrstmnn/claude-plugins`, then `/plugin install playwright-headless@mhrstmnn`. Restart Claude Code afterwards.

Requirements:

- Node.js as `node` on `PATH`, which runs the server.
- [pnpm](https://pnpm.io) on `PATH`. `pnpm dlx` downloads the pinned server on first start and reuses it afterwards.
- The Chromium build the pinned Playwright expects. Install it once, and again after a plugin update that changes the version, with the command from the server's `args` in `.claude-plugin/plugin.json`:

  ```sh
  pnpm dlx @playwright/mcp@0.0.86 install-browser chromium --no-shell
  ```

  Without it, the browser tools fail and name the command to run. On Linux, add `--with-deps` to install the libraries Chromium needs.

## How it works

The server starts with:

- `--headless --browser chromium`: Playwright's Chromium (Chrome for Testing), without a window.
- `--isolated`: a new in-memory profile for each session. Nothing carries over between sessions, so a review that needs a login has to log in.
- `--output-dir ${CLAUDE_PLUGIN_DATA}/output`: screenshots and snapshot files go to `~/.claude/plugins/data/playwright-headless-mhrstmnn/output/`, capped at 100 MB, after which the oldest files go.

The tools are Playwright MCP's, named `mcp__plugin_playwright-headless_playwright__<tool>` in Claude Code, such as `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_take_screenshot` and `browser_console_messages`. Allow them in your permission settings to review pages without prompts.

## Limitations

- Pages on `localhost` work. Files on disk (`file://` URLs) are allowed only inside the project, which is Playwright MCP's default.
- Tested on macOS. Linux should work with the browser installed `--with-deps` and runs in CI; Windows is untested.

## Development

The repository's [README](../../README.md#development) has the commands. `claude --plugin-dir plugins/playwright-headless` tries the plugin in a session without installing it.

## License

MIT
