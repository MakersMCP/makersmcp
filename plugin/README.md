# makersmcp as a Claude Code plugin

This folder is the whole plugin: `.mcp.json` starts the [makersmcp](https://github.com/MakersMCP/makersmcp) server with `npx`, and there are no hooks, commands or scripts in it. Claude Code gets the tools of all the kits.

In Claude Code 2.1.275 or later:

```text
/plugin install makersmcp --marketplace MakersMCP/makersmcp
```

It needs Node.js 22 or newer, Google Chrome for the kits that read or draw web pages, and ffmpeg for video and sound. The first start downloads the kits from npm, about 15 MB. Everything runs on your own machine, with no account and no API key.

The kits, their tools and the settings: https://github.com/MakersMCP/makersmcp#readme
