# <img src="assets/logo.png" alt="MakersMCP" width="360">

Free kits for makers, one MCP. https://makersmcp.com

Open source kits for people who make things, from creators to product teams: image, video, sound, design and more. MakersMCP serves every kit to your agent through one MCP server, and they all run on your own machine, with no account or key.

## The kits

Each kit lives in its own repository and works on its own too, as a CLI and an agent skill. makersmcp comes with all of them, so no kit needs installing on its own.

| Field | Kit | Tools |
| --- | --- | --- |
| Design | [easybrandkit](https://github.com/MakersMCP/easybrandkit): a website's logo files, colors, fonts and first screen | `make_brand_kit` |
| Design | [easyfontkit](https://github.com/MakersMCP/easyfontkit): a site's fonts with their licenses and free look-alikes | `make_font_kit` |
| Image | [easyscreenshotkit](https://github.com/MakersMCP/easyscreenshotkit): clean screenshots and a short demo video of a website | `take_screenshots`, `record_demo_video`, `check_pwa_screenshots` |
| Video | [launch-film](https://github.com/MakersMCP/launch-film): a launch film with music, the launch pictures, and a check for any video | `make_launch_film`, `plan_launch_film`, `render_launch_film`, `make_launch_stills`, `check_video`, `launch_film_guide` |
| Video | [reframekit](https://github.com/MakersMCP/reframekit): one finished video in the shape, length and size each place takes, and a check of any file against a place's limits | `reframe_video`, `plan_reframe`, `check_place_limits` |
| Video | [easycaptionkit](https://github.com/MakersMCP/easycaptionkit): captions burned into a video in the brand's fonts, clear of each app's buttons, with the subtitle files | `caption_video`, `make_subtitles`, `list_caption_styles` |
| Sound | [musicfit](https://github.com/MakersMCP/musicfit): a music track cut to fit your video and laid under it | `fit_music`, `analyze_music` |

More kits are on the way.

## Set it up

You need Node 22 or newer and the Chrome, Chromium, Edge or Brave you already have. Demo videos, launch films, music, reframed videos and captions also need ffmpeg, which comes with ffprobe. Every setup runs `npx -y makersmcp@0.2.4`: keep the version in it, since `npx` can otherwise go on using an older copy it cached.

Then ask your agent for what you need, like "make a launch film for linear.app" or "get the brand kit and the fonts of stripe.com".

### Claude Code

```bash
claude mcp add makersmcp -- npx -y makersmcp@0.2.4
```

Check it with `claude mcp get makersmcp`, or `/mcp` inside Claude Code.

### Claude Desktop

Add this to `claude_desktop_config.json`, then quit Claude Desktop fully and open it again:

```json
{
  "mcpServers": {
    "makersmcp": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "makersmcp@0.2.4"]
    }
  }
}
```

Claude Desktop starts servers outside any project, so the files go to `~/makersmcp`, which makersmcp makes with the first job. For another folder, add `"env": { "MAKERSMCP_OUT": "<folder>" }` to the entry, like `"~/Documents/makersmcp"`: a leading `~` is your home folder.

### Cursor

Open the command palette (Cmd+Shift+P, or Ctrl+Shift+P on Windows and Linux), run "Open MCP settings" and add:

```json
{
  "mcpServers": {
    "makersmcp": {
      "command": "npx",
      "args": ["-y", "makersmcp@0.2.4"]
    }
  }
}
```

### VS Code

```bash
code --add-mcp '{"name":"makersmcp","command":"npx","args":["-y","makersmcp@0.2.4"]}'
```

### Codex

```bash
codex mcp add makersmcp -- npx -y makersmcp@0.2.4
```

### Windsurf

Open Settings, then MCP, and add the same entry as for Cursor.

### OpenClaw

Add it under `mcp.servers` in your OpenClaw config:

```json
{
  "mcp": {
    "servers": {
      "makersmcp": {
        "command": "npx",
        "args": ["-y", "makersmcp@0.2.4"]
      }
    }
  }
}
```

Check it with `openclaw mcp doctor makersmcp --probe`.

### Hermes

Add it under `mcp_servers` in `~/.hermes/config.yaml`, then run `/reload-mcp`:

```yaml
mcp_servers:
  makersmcp:
    command: "npx"
    args: ["-y", "makersmcp@0.2.4"]
    timeout: 60
```

### Other clients

Any MCP client that runs stdio servers can start it with `npx -y makersmcp@0.2.4`.

### Run it from source

```bash
git clone https://github.com/MakersMCP/makersmcp.git
cd makersmcp
npm install
npm run build
```

In any setup above, use `node` as the command and the full path of `dist/index.js` as its argument. `node dist/index.js --check` lists the kits it found, the Chrome and the ffmpeg found for them (and ffprobe while a kit that reads videos with it is on), the folder it saves to and MAKERSMCP_REFUSE_ADDRESSES while it is set.

## Pick your kits

Every kit is on unless you say otherwise. To give your agent fewer tools, name the kits you use:

```bash
npx -y makersmcp@0.2.4                                   # every kit
npx -y makersmcp@0.2.4 --kits all                        # every kit, the same
npx -y makersmcp@0.2.4 --kits easybrandkit,launch-film   # only these two
```

In a client's settings, the same goes at the end of `args`, like `["-y", "makersmcp@0.2.4", "--kits", "easybrandkit,launch-film"]`.

## Where the files go

Every tool saves its files in a folder and returns the folder, the files it saved there and the kit's own notes, like BRAND.md. The folders go where makersmcp starts, which is your project for a coding agent, or `~/makersmcp` when it can't write there; a folder that is not there yet is made with the first job. A tool given a video, like `reframe_video` or `caption_video`, saves in a folder next to that video. Every kit puts a run's files in place only once the run has ended well, so a run that fails or is canceled leaves its folder as it was. Choose another place with `--out <dir>` or `MAKERSMCP_OUT`, or give a tool its own `out_dir`. A call with an argument the tool does not take, like `output_dir`, is refused with the one it most likely meant, and starts nothing. A call whose path, a file's or `out_dir`, holds a line break, a control character, a bidi control like U+202E, a tag character or a lone half of a surrogate pair starts nothing either: makersmcp's own lines write such a character of a path as its escape, like `\u202e`, so a path they gave with it would lead to no file. Paths and names that no call gives are written the same way: the folder makersmcp saves in and the folders on its path, wherever its lines name a path in it, the files a kit saved, the programs, the kit folders and the kit versions `check_setup` names and the settings it quotes, and, in a refusal, a setting that names no program, a file a film.json names or a file or a folder in a `brand/` folder. So keep those characters out of such names. A zero width joiner or non joiner and a soft hyphen, which names in some languages hold, are taken and written as they are.

launch-film keeps the brand kit a film uses in a `brand/` folder next to film.json. When it plans from a brand kit you give it, it deletes that folder and makes it again, and from an App Store page it may; from any other site, easybrandkit makes the kit again in it, replacing only a kit's own files. Its tools tell the client they may replace files, and they do not start when makersmcp finds they would lose anything in that `brand/` but a kit's own files: a file you added, a file named like a kit's own in other letters or with a character that does not show, a link the kit would delete files through, or a kit you give that is that same `brand/` folder under another name, holds it, or has its brand.json as a link into it. To use a `brand/` folder where it is, give it as `brand` written the way `out_dir` is, with `/brand` added. makersmcp looks only before the kit starts, and a folder mounted from the same disk, inside `brand/` or as the `out_dir`, can still hide from it where it really is, so keep files you care about outside `brand/`.

A long job, like rendering a film, keeps going after the tool returns. The tool then gives back a `job_id`, and your agent calls `wait_for_job` with it until the job ends. `list_jobs` and `cancel_job` do what they say, and `check_setup` tells what is missing when a kit fails to start. When the client closes makersmcp, or makersmcp ends some other way, its jobs stop too, with the browsers and ffmpeg they started.

## When something fails

- The tools don't appear: check that `node --version` says 22 or newer, then restart the client. `npx -y makersmcp@0.2.4 --check` lists what makersmcp found.
- A kit's tools are missing: `--check` says why. Every kit comes with makersmcp, so look at `--kits` and `--kit-path`, and from source run `npm install` again after a pull.
- A kit can't find Chrome, ffmpeg or ffprobe: set `CHROME_PATH` and `FFMPEG_PATH` in the server's `env`, and `FFPROBE_PATH` for an ffprobe that is not beside that ffmpeg. makersmcp gives them to every kit, to launch-film as `LAUNCH_FILM_CHROME`, `LAUNCH_FILM_FFMPEG` and `LAUNCH_FILM_FFPROBE` too, with the ffprobe beside that ffmpeg when no `FFPROBE_PATH` is set. Without them, it gives each kit the Chrome, the ffmpeg and the ffprobe `--check` shows. A setting names a program by its path, or by a command name on PATH like `ffmpeg`. `--check` also names a setting that leads to no program, and until it is fixed makersmcp starts no tool that reads a program from it.
- A long job meets the client's time limit: no call waits longer than `wait_seconds`, 45 by default, counted from the start of the call. A job still running then comes back with a `job_id` and `next_action: wait_for_job`, and the agent should call that, never the first tool again, which would start a second job. A call the client gave up on is still covered: the same call again within 10 minutes continues its job, and says so, instead of starting another. Where a client lets you set a tool timeout, keep it above 45 seconds.

## Settings

| Option | Environment | What it does |
| --- | --- | --- |
| `--kits <list>` | `MAKERSMCP_KITS` | turns on only these kits, like `easybrandkit,launch-film`; leave it out or give `all` for every kit |
| `--out <dir>` | `MAKERSMCP_OUT` | where the folders go, made with the first job; `~` is your home folder |
| `--kit-path <kit>=<dir>` | `MAKERSMCP_KIT_PATHS` | runs a kit's checkout instead of the package that comes with makersmcp; `~` is your home folder |
| | `MAKERSMCP_REFUSE_ADDRESSES` | IP addresses and CIDR ranges, separated by commas, like `192.0.2.7,198.51.100.0/24`, that easybrandkit, easyscreenshotkit and launch-film each refuse, the address given included, besides their own rule, which away from the address given opens only ports 80 and 443 of the public internet; a value that does not parse, or a range that holds every IPv4 address in an IPv6 form, like `2002::/16`, stops them before any work that opens an address, and `--check` shows the addresses or why it does not parse |
| `--check` | | prints the kits, the Chrome and the ffmpeg found for them (and ffprobe while a kit that reads videos with it is on), the folder and MAKERSMCP_REFUSE_ADDRESSES while it is set, and exits |

## Use it in your own server

```js
import { serveStdio } from 'makersmcp';

await serveStdio({ kits: ['easybrandkit', 'launch-film'], outDir: '/srv/makersmcp' });
```

`serveStdio` serves on stdin and stdout and ends the process when the client goes away. `createMcpServer` takes the same options, `kits`, `outDir`, `kitPaths`, `definitions`, `backend` and `maxToolInputElements`, and works over any MCP transport; close the server when the client is gone, since the stdio transport alone never notices. `maxToolInputElements` is the most array items and object members one tool call may carry, 10,000 unless you give another, and `Infinity` turns that check off: a call with more gets one short error before its arguments are checked, and starts nothing. A kit tool call identical to one whose answer did not reach the client, cancelled or cut off with its connection, or to one that ended in an error after its job started, continues that call's job for 10 minutes, and so does one made at least 10 seconds after an identical call that still waits; `repeatTiming` changes both times, whose defaults the package exports as `REPEAT_TIMING`, and one process keeps at most `MAX_REPEAT_RECORDS`, 1,000, of those calls, the oldest going first. This holds for the calls of one backend `identity` in one process: `LocalBackend` has one of its own, and a hosted backend gives the user its jobs belong to. The backend decides where the jobs run. The default, `LocalBackend`, runs them on this machine and stops them when the server closes or the process ends. A service that runs kits for others can give `LocalBackend` an `env` of its own, so its secrets never reach a kit, and `confine: true`, so no tool call can name a file or folder outside `baseDir`, and no job returns a doc or lists a file a kit left outside it or behind a link. To run its kits as another user, it gives a `launcher`: a command that execs makersmcp's `dist/supervise.js` in place of itself with the kit's script and arguments, like `["sudo", "-n", "-u", "<kit user>", "--", "<wrapper>", "run"]`. No signal reaches another user's processes, so a cancel then closes the supervisor's stdin, and the supervisor stops the kit; a job's `pid` is its process group, the one to keep while it runs when the service sweeps up what kits left behind. A service can also pass its own `KitBackend` ([src/backend.ts](src/backend.ts)) to run them on its machines; the tools then take a file an earlier job saved, as `job:<job_id>/<path>`, or a link where a parameter takes one, instead of paths, and return links to the files. Its `limits` are what the texts say of the service's limits: the longest a call waits, a job's minutes, how many jobs a user may run at once and start in any 24 hours, and `keepSeconds`, how long the user's own files and links are kept, said in its own unit; one it leaves out is told in words that promise nothing. A call that leaves out a parameter with a hosted default reaches such a backend with that value, and a parameter the tools there leave out has it in every call, like `jobs` 1, so a launch film renders one clip at a time there; a service that starts a job another way gets the kit's own default. Where its job view has a value of another type than `JobView` gives, like a file whose path is not text, the result leaves that value out and shows the rest. `loadKitDefinitions`, `validateKitDefinition`, `buildCommand` and `describeSetup` are exported too, and so are `TEXTS_LEAVE_OUT` and `textsLeaveOut`: the sets of a kit's tools a service may hold back while the rest of that kit stays on, as the texts leave those out by themselves; with any other set held back, a service holds back the whole kit. `TEXTS_LEAVE_OUT`'s `set`, `delete` and `clear` throw, and `textsLeaveOut` answers from a copy of its own.

## Add a kit

makersmcp has no code for any kit. Each kit is a JSON file in [kits/](kits) that names its npm package, its tools, and how each tool's parameters become the kit's arguments. A new kit is a new file there and its package in the `dependencies` of `package.json`, which is how it comes with makersmcp; removing a kit is the reverse, and `npm test` fails while the two do not match. [docs/kits.md](docs/kits.md) describes the file.

## Develop

```bash
npm install
npm test
```

To try changes to a kit that are not on npm yet, start makersmcp with `--kit-path <kit>=<folder>`, like `--kit-path musicfit=../musicfit`, and it runs that checkout instead of the package. `npm test` tries the bounds of every number in kits/ with each kit's package; `MAKERSMCP_KIT_PATHS=musicfit=../musicfit npm test` tries the checkout's instead.

[MIT](LICENSE)
