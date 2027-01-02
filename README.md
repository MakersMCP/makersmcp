# <img src="assets/logo.png" alt="MakersMCP" width="360">

Free kits for makers, one MCP. https://makersmcp.com

Open source kits for people who make things, from creators to product teams: image, video, sound, design and more. MakersMCP serves every kit to your agent through one MCP server: on your own machine, where they all run with no account or key, or hosted at `https://mcp.makersmcp.com/v1`, with nothing to install.

## The kits

Each kit lives in its own repository and works on its own too, as a CLI and an agent skill. makersmcp comes with all of them, so no kit needs installing on its own.

| Field | Kit | Tools |
| --- | --- | --- |
| Design | [easybrandkit](https://github.com/MakersMCP/easybrandkit): a website's logo files, colors, fonts and first screen | `make_brand_kit` |
| Design | [easyfontkit](https://github.com/MakersMCP/easyfontkit): a site's fonts with their licenses and free look-alikes | `make_font_kit` |
| Image | [easyscreenshotkit](https://github.com/MakersMCP/easyscreenshotkit): clean screenshots and a short demo video of a website | `take_screenshots`, `record_demo_video`, `check_pwa_screenshots` |
| Image | [easycarouselkit](https://github.com/MakersMCP/easycarouselkit): the words you write as the slides of a carousel post, or one card, in a brand's colors, fonts and logo | `make_carousel` |
| Press | [easypresskit](https://github.com/MakersMCP/easypresskit): the words you write, your pictures and logos as a press page to upload, a fact sheet and one ZIP for writers, held back until an hour if you say so, and a check of a press page that is online | `make_press_kit`, `check_press_page` |
| Video | [launch-film](https://github.com/MakersMCP/launch-film): a launch film with music, the launch pictures, and a check for any video | `make_launch_film`, `plan_launch_film`, `render_launch_film`, `make_launch_stills`, `check_video`, `launch_film_guide` |
| Video | [reframekit](https://github.com/MakersMCP/reframekit): one finished video, or a part of it, in the shape, length and size each place takes, App Store previews among them, the video itself under a size in MB, a screen recording as a GIF for a README, and a check of any file against a place's limits | `reframe_video`, `plan_reframe`, `compress_video`, `make_gif`, `plan_gif`, `check_place_limits` |
| Video | [easycaptionkit](https://github.com/MakersMCP/easycaptionkit): captions burned into a video in the brand's fonts, clear of each app's buttons, with the subtitle files | `caption_video`, `make_subtitles`, `list_caption_styles` |
| Sound | [musicfit](https://github.com/MakersMCP/musicfit): a music track cut to fit your video and laid under it | `fit_music`, `analyze_music` |
| Sound | [voiceoverfit](https://github.com/MakersMCP/voiceoverfit): a voice fitted to a video, each line on its step or scene, cleaned and leveled, with captions from the script; and a recording or a talking video cleaned, its long pauses, ums or the parts you name cut out | `fit_voice`, `clean_voice`, `check_voice` |
| Sound | [easysfxkit](https://github.com/MakersMCP/easysfxkit): clicks, keys and whooshes on the moments of a video, from a demo's steps or the times you give | `add_sound_effects`, `plan_sound_effects` |

More kits are on the way.

## The hosted MakersMCP

If you want the easy way, the hosted MakersMCP at `https://mcp.makersmcp.com/v1` runs every tool of the kits above for you, with nothing to install; there `fit_voice` takes one take and no music, and `clean_voice` cleans a take of up to an hour. The hosted kits run on Ubuntu 24.04 with Google Chrome 159 and ffmpeg 9.0.2. Add that address to your app as a remote MCP server, which some apps call a custom connector. The first time, your app opens the MakersMCP sign-in in your browser: sign in with Google, GitHub or a code by email and allow the app, and if you are new, the same steps make your free account. Its tools take no paths on your computer: give them a website, a file at a public https address or a file an earlier job made. They hand back links to the files they make, which anyone with the link can download for a limited time after the job ends, so save what you need right away. It has a Free plan and Pro, and https://makersmcp.com/setup/ says which apps its sign-in accepts and what a free account gives. On your own machine, as below, makersmcp and every kit stay free, with no account or key.

## Set it up

On your own machine, you need Node 22 or newer, and Chrome, Chromium, Edge or Brave for every kit but musicfit, reframekit, voiceoverfit and easysfxkit: makersmcp hands each kit the one it finds, or the one `CHROME_PATH` names. easycarouselkit and easypresskit need one of version 133 or newer, but the check of a press page needs none. Demo videos, launch films and launch pictures, video checks, music, reframed videos, captions, voiceovers and sound effects also need ffmpeg 4.4 or newer, which comes with ffprobe. Launch films need an ffmpeg built with libx264, and reframekit's tools one built with `--enable-gpl`, as Homebrew's and Ubuntu's are. Every setup runs `npx -y makersmcp@0.11.0`: keep the version in it, since `npx` can otherwise go on using an older copy it cached.

Then ask your agent for what you need, like "make a launch film for linear.app" or "get the brand kit and the fonts of stripe.com".

### Claude Code

```bash
claude mcp add makersmcp -- npx -y makersmcp@0.11.0
```

Check it with `claude mcp get makersmcp`, or `/mcp` inside Claude Code. Or add it as a plugin from this repository, which runs the same server:

```bash
claude plugin marketplace add MakersMCP/makersmcp
claude plugin install makersmcp@makersmcp
```

### Claude Desktop

Add this to `claude_desktop_config.json`, then quit Claude Desktop fully and open it again:

```json
{
  "mcpServers": {
    "makersmcp": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "makersmcp@0.11.0"]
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
      "args": ["-y", "makersmcp@0.11.0"]
    }
  }
}
```

### VS Code

```bash
code --add-mcp '{"name":"makersmcp","command":"npx","args":["-y","makersmcp@0.11.0"]}'
```

### Codex

```bash
codex mcp add makersmcp -- npx -y makersmcp@0.11.0
```

Or add it as a plugin from this repository, which runs the same server:

```bash
codex plugin marketplace add MakersMCP/makersmcp
codex plugin add makersmcp@makersmcp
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
        "args": ["-y", "makersmcp@0.11.0"]
      }
    }
  }
}
```

Check it with `openclaw mcp doctor makersmcp --probe`.

### DeepSeek Harness

```bash
dsh plugin --profile web add makersmcp
```

It is then a plugin of that profile, here `web`, which starts the copy the command installs. The command needs pnpm.

### Hermes

Add it under `mcp_servers` in `~/.hermes/config.yaml`, then run `/reload-mcp`:

```yaml
mcp_servers:
  makersmcp:
    command: "npx"
    args: ["-y", "makersmcp@0.11.0"]
    env:
      MAKERSMCP_OUT: "~/makersmcp"
      MAKERSMCP_CONFINE: "on"
      MAKERSMCP_REFUSE_ADDRESSES: "0.0.0.0/8,10.0.0.0/8,100.64.0.0/10,127.0.0.0/8,169.254.0.0/16,172.16.0.0/12,192.168.0.0/16,::/128,::1/128,fc00::/7,fe80::/10"
    timeout: 60
    connect_timeout: 180
```

The first start downloads the kits, which on a slow line takes longer than Hermes waits by itself.

The three settings in `env` [keep makersmcp to one folder and the public web](#keep-it-to-one-folder-and-the-public-web). Change them to choose another folder or to let the kits open a site you run yourself. Without them there are no such limits. Added as a plugin, makersmcp starts by this repository's `mcp.json`, which sets the same three, and an entry of your own named `makersmcp`, like the one above, goes before the plugin's. Write a site's sign-in into `~/.hermes/.env` as `MAKERSMCP_SITE_LOGIN`, or into the plugin's settings: the plugin hands it to makersmcp, and your own entry does with `MAKERSMCP_SITE_LOGIN: "${MAKERSMCP_SITE_LOGIN}"` in its `env`.

### Other clients

Any MCP client that runs stdio servers can start it with `npx -y makersmcp@0.11.0`. One that takes plugins in the Agent Plugins format can add this repository, whose `mcp.json` runs the same server and has its files go to `~/makersmcp`. It also [keeps makersmcp to that folder and the public web](#keep-it-to-one-folder-and-the-public-web). To have it read files elsewhere, open a site you run yourself or sign in to one that asks for a password, add makersmcp by an entry of your own instead. Such an entry starts without these limits, so copy that section's `env` into it whole and change only what you need.

### Run it from source

```bash
git clone https://github.com/MakersMCP/makersmcp.git
cd makersmcp
npm install
npm run build
```

In any setup above, use `node` as the command and the full path of `dist/index.js` as its argument. `node dist/index.js --check` lists the kits it found, the Chrome and the ffmpeg found for them (and ffprobe while a kit that reads videos with it is on), the folder it saves to, and MAKERSMCP_REFUSE_ADDRESSES and the sites of MAKERSMCP_SITE_LOGIN while they are set.

## Pick your kits

On your own machine, every kit is on unless you say otherwise. To give your agent fewer tools, name the kits you use:

```bash
npx -y makersmcp@0.11.0                                   # every kit
npx -y makersmcp@0.11.0 --kits all                        # every kit, the same
npx -y makersmcp@0.11.0 --kits easybrandkit,launch-film   # only these two
```

In a client's settings, the same goes at the end of `args`, like `["-y", "makersmcp@0.11.0", "--kits", "easybrandkit,launch-film"]`.

## Where the files go

Every tool that writes files saves them in a folder and returns the folder, the files it saved there and the kit's own notes, like BRAND.md. That is on your own machine; the hosted MakersMCP hands back links to the files, as above. The folders go where makersmcp starts, which is your project for a coding agent, or `~/makersmcp` when it can't write there; a folder that is not there yet is made with the first job. A tool that changes or checks a video, like `reframe_video`, `caption_video` or `check_video`, saves in a folder next to that video, but `fit_music` and `analyze_music` save where the folders go, in one named after the track, given a video or not, and `fit_voice` and `clean_voice` there too, in one named after the take, while `check_voice` saves next to the track it checks. Every kit puts a run's files in place only once the run has ended well, so a run that fails or is canceled leaves its folder as it was. Most kits replace what an earlier run left in that folder. A tool whose kit saves only in a new or an empty folder replaces nothing: without `out_dir`, makersmcp gives each run the next free name, with `-2` to `-99` at its end, and the answer says which folder was there already; the tool's `out_dir` says so where it holds, and a file or a link by such a name is passed over too. The other tools have one default folder each. A call that gives no `out_dir` starts nothing where the folder its tool would save in is a link, as a project from someone else can hold one that leads into a folder of yours: give `out_dir` another folder, or the one the link leads to if you mean that one. No kit saves in a folder that is a link either, nor below one that leads out of the folder all of them go in or out of the folder of a file you give, as next to a video in a folder that is a link to another disk: there too, give `out_dir` another folder, or the one the link leads to if you mean that one. The folder all of them go in can be a link, as to one on another disk: makersmcp gives the kits the folder it leads to, and names that one in its answers. `make_carousel` saves only in a new or an empty folder, so with no `out_dir` it goes on to the next free name instead, past a link too. `make_press_kit` goes on to the next free name too, and replaces an earlier press kit only where `out_dir` names its folder. Choose another place with `--out <dir>` or `MAKERSMCP_OUT`, of at most 3,839 bytes as a whole path, so a folder of 255 bytes fits in it within the 4,095 bytes a path may have on Linux, or give a tool its own `out_dir`. macOS takes a path of at most 1,023 bytes, and how long a name in a path may be is for its disk to say: most of Linux's disks take 255 bytes, where `é` is two and a Japanese letter three, and NTFS takes 255 characters, on Linux too, so a folder there named with 99 Japanese letters works as any other. Before a job starts, makersmcp asks the system about a long path and then the disk about a long name of a folder still to be made, with nothing made, and refuses by its form alone only a name of more than 255 characters as UTF-16 counts them, longer than a disk takes in one name; a folder that is there is taken whatever its name. A path a call gives that no file can have, longer than the system takes or with a name its disk does not take, is told so, and so are the files of a folder a kit saved in that makersmcp cannot read, as those whose paths pass 4,095 bytes. A call with an argument the tool does not take, like `output_dir`, is refused with the one it most likely meant, and starts nothing. Some clients add `toolCallId` to a call, with keys of their own that the assistant cannot take out, so a call that carries it has such an argument left out, as a key of the client's may be another word for one, like `id`. There it is refused when its name and the name of one the tool takes are the same once letter case and every character but a to z and 0 to 9 are left out of both, like `outDir` or `out_dir` with a zero width space after it, and the call does not also give that one by its own name, and when it is one of the other names makersmcp knows for `out_dir`, like `output_dir`, `out_path` or `folder`, and the tool takes `out_dir` and the call gives none, since the job would start in the default folder. That refusal says the client may have added the name, to give the argument by the name the tool takes, which leaves the client's name out, and to leave the argument out, to ask the user to remove that name where the client adds it. A call of a tool by a name every JavaScript object has, like `constructor` or `toString`, is told that the tool is not found, so no tool of makersmcp or of a server built on it takes such a name. A call that names a tool with white space as JavaScript counts it at its start or end, a byte order mark and every line break but NEL (U+0085) among it, in a name that is not white space alone, like `list_jobs` with a space after it, starts nothing, and its answer says to call the tool by its name alone. A call that gives an argument the tool takes with such white space at its start or end, like `url` with a space after it, starts nothing either, and the refusal says to give the argument by its name alone, but a call that carries `toolCallId` and also gives that argument by its own name starts, and the name with the white space is left out. A call that gives an address the tool takes with such white space at its start or end, like `url` given `https://linear.app` with a space after it, starts nothing too, and the refusal says to give the address without it: makersmcp never takes that white space off itself. An `out_dir` with such white space at its start or end that is not white space alone starts nothing either, as the folder would read as the one without it, and so does one with a character that does not show at its start, like a zero width space before `made`, even in one grapheme with characters that show, the characters a reader sees as one, as the Hangul filler U+115F before a Hangul syllable is, or at its end, like `made` with a zero width space or a Hangul filler after it, where nothing that shows is in one grapheme with it, each where it is not in a folder name of such characters alone, or with characters that do not show after the last one that does, even in one grapheme with it, like a zero width joiner, a combining grapheme joiner or two variation selectors after `made`, but for one variation selector, which picks the look of the character before it, as in an emoji or a Japanese name: the refusal says to give the folder without it. One of white space and characters that do not show alone, like a space or a zero width space, starts nothing too, as no line would show the folder it makes: the refusal says to give the folder, or to leave `out_dir` out for the default folder. Each folder name in an `out_dir`, a part between its slashes, and on Windows its backslashes too, is read so too, so `made /`, `./ made` and a zero width space before `/film` start nothing either, with a refusal that speaks of the folder name and says the same. Only the names of the folders the job would make, those not there yet, are read: a folder that is there is taken as it is, whatever its name, the one the job saves in too, like one of yours named with a space first to sort it first, so ` Backup` and ` Backup/x` start while it is there, and neither the folder where the folders go and those above it nor a name a later `..` takes back is read. A folder name of one or two dots with such characters between the dots, or with one variation selector after the last, like a dot, a zero width space and a dot, which a line may read as `..`, starts nothing too: the refusal says to give the folder, or to leave `out_dir` out for the default folder. A call whose other arguments leave the kit no folder to choose, like `make_launch_stills` given a film.json, is told to leave `out_dir` out instead, unless it names the folder the kit saves in. A parameter that takes a list of files gives the kit the files in the order of the list, and each file in it is held to all that is said here of one: a refusal names it by its place, counted from 1, like `photos, item 7`. A file's path is read with such white space, as a name may end in one, so a call that gives one with it where nothing is there starts nothing, and when the value without it is one the tool takes, a file or a folder that is there or a link to one, the refusal says to give the value without that white space. A call whose path, a file's or `out_dir`, holds a line break, a control character, a bidi control like U+202E, a tag character or a lone half of a surrogate pair starts nothing either: makersmcp's own lines write such a character of a path as its escape, like `\u202e`, so a path they gave with it would lead to no file. Paths and names that no call gives are written the same way: the folder makersmcp saves in and the folders on its path, wherever its lines name a path in it, the files a kit saved, the programs, the kit folders and the kit versions `check_setup` names and the settings it quotes, and, in a refusal, a setting that names no program, a file a film.json names or a file or a folder in a `brand/` folder. So keep those characters out of such names. A zero width joiner or non joiner and a soft hyphen, which names in some languages hold, are taken and written as they are, but for the part of a path or a value that a call gave in a refusal, which writes every format character in it as its escape, like `\u200b` for a zero width space, so it does not read as the value without it, and a refusal may write a path no call gave so too, as it writes a file a film.json names that is a fifo. An `out_dir` with a soft hyphen at the start or end of a folder name it would make starts nothing, as above, since a soft hyphen is a grapheme of its own, and so does one with a joiner or non joiner at the start of that name, like one before `made`, or at its end, even in one grapheme with the character before it, like one right after `made`, as it joins nothing there, and so does one with a zero width joiner at that end where it asks for another form of the letter before it, as after a virama or most Arabic letters, since whether a line shows that form depends on the letter and the font, and where it does not, the name reads as the one without it: a name with a Malayalam chillu or the Bengali khanda ta last can take the letter Unicode has for it, U+0D54 to U+0D56 and U+0D7A to U+0D7F, or U+09CE, which needs no joiner. A call that gives a value longer than 2 MiB starts nothing either, as makersmcp hands a kit no value that long, and a list the kit gets as one value, like `sizes`, counts as its items joined by commas, while an `out_dir` counts only where the call takes one: where the call's other arguments leave the kit no folder to choose, like `make_launch_stills` given a film.json, the kit never gets it, and its length refuses nothing; for a text a tool takes as it is or as a file, like `cuts`, the refusal says to give the text as a file. Each item of a list the kit gets item by item, like `page`, counts on its own, and such a list whose items with their flags pass 6 MiB in all starts nothing, as makersmcp hands a kit no more. A value longer than its kit takes, or a list of more items than it takes, starts nothing either, as the kit would refuse it once its job had started, and each tool's schema gives that bound where it counts the value as the call gives it: an address of more than 8192 bytes for easybrandkit, easyfontkit, easyscreenshotkit and launch-film, which launch-film also counts written in full as a web address, as it hands it to easybrandkit, with each character a web address does not hold as it is percent-encoded, three bytes for each of its bytes, so `https://example.com/` and 3,000 `ü`, 6,020 bytes as given, are 18,020 so and start nothing, a `page` or a `hide` of more than 1000 items, `cues` of more than 1 MiB for `fit_voice`, and a `length`, `hit` or `drop` of more than 100 characters for `fit_music` and a `font` of more than 100 for `caption_video` and `make_subtitles`, counted as their kits count them, as JavaScript counts a text's length, in UTF-16 code units: a character past U+FFFF, as most emoji are, counts two, so a flag, two such characters, counts four, as does an emoji with a skin tone, while ❤ counts one, and the font without the white space and a quote mark at each end, as easycaptionkit reads a name, so a name of 100 letters outside ASCII starts. Each kit holds the path of the folder it saves in, which makersmcp hands it whole, from `out_dir` or the default folder, to a bound that leaves room for what it makes there, like 3,553 bytes for reframekit, 3,744 for launch-film's film, plan and stills of a website and 3,787 for easyfontkit, so a longer one starts nothing too, though no schema can give that bound, as the path rests on where makersmcp starts. A folder whose path is longer than the system takes, or with a name its disk does not take, starts nothing either, a default folder like `launch-film-` and a host of 244 letters among them, where the refusal says to give `out_dir`. makersmcp itself takes no list or repeat of more than 10,000 items, a bound of its own, not a kit's, as every kit reads its call as one JSON object. Before a job starts, the installed kit judges the call: makersmcp hands the kit's own `build(readObject())` the parameters it would read, in a worker thread of its own, which finds none of your settings, at most 8 at once and the rest waiting, with its heap held to 256 MB and 2 seconds to answer, counted from its own start, and ended once the process's resident memory has grown by 512 MiB since it began, as Buffers, ArrayBuffers and WebAssembly memory, which no limit of a worker holds, can grow it; a call the kit refuses there starts nothing, in the kit's own words with its flags written as the tool's arguments, cut at 4,096 characters, and each control character, format character or other character that does not show in them, as a value the kit quotes may hold, written as its escape, like `\u001b` for an ESC, so the refusal stays on one line and sets nothing in a terminal. A judgement that takes more memory than that, or whose worker ends, refuses the call in makersmcp's own words, that it is temporarily unable to check these parameters. One that only runs out of its 2 seconds, as on a slow machine or a cold disk, refuses nothing on your own machine once its worker has ended: the call starts its job, whose kit judges it again before any work, so a call the kit refuses fails there in the kit's words, with an earlier run's files as they were. A worker that has not ended within 10 seconds more, as one the system holds in a read of a disk that does not answer, refuses the call there too, in makersmcp's words, so no job starts beside it. On the hosted MakersMCP, where such a job would count as one of yours, a judgement that runs out of its 2 seconds refuses the call in those words as well. So a slow pattern in a kit holds nothing. A refusal of the kit's that gives no words of its own, as a throw of something other than an Error, is told in makersmcp's words as well, and a kit whose module does something as it loads, as starting a timer, adding a listener, reading a setting, writing a file or changing a built-in, is not asked to judge, and the call starts nothing, in words that name what it did. makersmcp's own checks come first, the bounds of a value and its forms, as an address and a film.json's ending, so no value past them reaches a kit. A check a kit makes only once it has started, or only from a file, as of a video's rate, is still the kit's to make then. A call whose `url`, or a `source` or a `manifest` given as an address, has a host with a label of more than 63 letters that holds a letter outside ASCII or is written `xn--`, or more than 127 labels that hold such a letter, starts nothing either, before makersmcp parses the address: Node 22's URL parser takes time that grows with such a label's letters times the distinct letters outside ASCII in it. makersmcp parses no `page`: the kit reads its pages in its judgement of the call, within that judgement's time. The letters and labels are counted as the address is written, its % escapes read, a label ending at each of the four dots IDNA splits a host at, so a spelling a browser shows shorter, like an e with its accent written after it, counts as written, and the refusal says what was counted.

Where the next step is a look at a picture, as at a contact sheet, a brand card or the numbers on a plan's look.png, the result shows the assistant small copies of it after its text: at most four, JPEGs of 300 KB together, and a line beside each says whose words it shows and that they are data, not to follow. The copies are made on your machine, by makersmcp itself, and go nowhere but to your app, which sends them to the model you use as it does the rest of a result, so they count toward what you pay for there. The files stay as they are. An app may drop the pictures without saying so, so the text says where each file is too. `--no-pictures` turns them off, and nothing of a picture is then read.

launch-film keeps the brand kit a film uses in a `brand/` folder next to film.json. When it plans from a brand kit you give it, it deletes that folder and makes it again, and from an App Store page it may; from any other site, easybrandkit makes the kit again in a copy of that folder, replacing only a kit's own files there, and the copy takes the folder's place. launch-film copies no file from outside: it stops before any work where a link in the kit you give leads out of it, or, if you give none, where a link in that `brand/` does or `brand/` is itself a link out of the film's folder, as a kit or a project from someone else can hold a link to a file of yours. The copy follows any other link, so nothing changes where a link leads, and a link in `brand/` to a file or a folder there, or `brand/` itself as one to another folder of the film's, becomes a plain copy of it, but it leaves out a link that leads nowhere or to `brand/` or a folder in `brand/` that holds the link, and a pipe, a socket or a device. Its tools tell the client they may replace files, and they do not start when makersmcp finds they would lose anything in that `brand/` but a kit's own files, like a file you added, a link the copy leaves out, or a file named like a kit's own in other letters or with a character that does not show. Nor do they start for a kit you give that is that same `brand/` folder under another name, holds it, or has its brand.json as a link into it, or from any other site while a link is where the kit keeps its pages, as the kit's pages would go into the copy and not where the link leads. To use a `brand/` folder where it is, give it as `brand` written the way `out_dir` is, with `/brand` added: launch-film copies it too, and the copy takes its place. makersmcp looks only before the kit starts, and a folder mounted from the same disk, inside `brand/` or as the `out_dir`, can still hide from it where it really is, so keep files you care about outside `brand/`.

A long job, like rendering a film, keeps going after the tool returns. The tool then gives back a `job_id`, and your agent calls `wait_for_job` with it until the job ends. `list_jobs` and `cancel_job` do what they say, and `check_setup` tells what is missing when a kit fails to start. On your own machine, when the client closes makersmcp, or makersmcp ends some other way, its jobs stop too, with the browsers and ffmpeg they started.

## Keep it to one folder and the public web

On your own machine makersmcp reads any file your agent gives it and opens any site your agent names, one you run yourself at `http://127.0.0.1:3000` too, as a coding agent needs both. These settings in the server's `env` narrow that:

```json
"env": {
  "MAKERSMCP_OUT": "~/makersmcp",
  "MAKERSMCP_CONFINE": "on",
  "MAKERSMCP_REFUSE_ADDRESSES": "0.0.0.0/8,10.0.0.0/8,100.64.0.0/10,127.0.0.0/8,169.254.0.0/16,172.16.0.0/12,192.168.0.0/16,::/128,::1/128,fc00::/7,fe80::/10"
}
```

This repository's `mcp.json`, by which Hermes and other clients of the Agent Plugins format start makersmcp as a plugin, sets all three. The Claude Code and Codex plugins set none: to narrow makersmcp there, add it by an entry of your own with them.

With `MAKERSMCP_CONFINE` on, every file a tool is given, every file such a file names and every folder a tool saves in has to be in the folder of `MAKERSMCP_OUT`, with links followed to where they lead. The files a film's plan or a brand kit names have to be in its own folder there. Any other path is refused, so put a file there first, or choose another folder.

With these addresses refused, no kit opens a site on your own computer, by any address it has, or at a private address of your network, however the address is written and whatever name leads to it. To let the kits open a site you run on this computer, take both `127.0.0.0/8` and `::1/128` out of the list, and it opens at `http://127.0.0.1` with its port; for one on another machine of your network, take out the range it is in.

Never give your agent a password. For a site that asks for a user name and a password before it shows a page, as a staging site does, write both into `MAKERSMCP_SITE_LOGIN`, like `https://name:password@staging.acme.com`, and give your agent the address without them. makersmcp hands them to the kit that opens that site, and to no other site, and they stand in no result, no saved file and no command line.

## When something fails

These are for makersmcp on your own machine.

- The tools don't appear: check that `node --version` says 22 or newer, then restart the client. `npx -y makersmcp@0.11.0 --check` lists what makersmcp found.
- A kit's tools are missing: `--check` says why. Every kit comes with makersmcp, so look at `--kits` and `--kit-path`, and from source run `npm install` again after a pull.
- A kit can't find Chrome, ffmpeg or ffprobe: set `CHROME_PATH` and `FFMPEG_PATH` in the server's `env`, and `FFPROBE_PATH` for an ffprobe that is not beside that ffmpeg. makersmcp gives them to every kit, to launch-film as `LAUNCH_FILM_CHROME`, `LAUNCH_FILM_FFMPEG` and `LAUNCH_FILM_FFPROBE` too, with the ffprobe beside that ffmpeg when no `FFPROBE_PATH` is set. Without them, it gives each kit the Chrome, the ffmpeg and the ffprobe `--check` shows. A setting names a program by a whole path or a name on PATH, like `ffmpeg`, which makersmcp looks up in PATH's absolute folders alone, never in `.` or an empty or relative entry, which stand for the folder a program starts in, and hands the kits by its whole path; a relative path, like `bin/chromium`, starts no tool that reads it, with `--check`'s line for it, as the folder a program starts in would read it. `--check` also names a setting that leads to no program, and until it is fixed makersmcp starts no tool that reads a program from it.
- A long job meets the client's time limit: no call waits longer than `wait_seconds`, 45 by default, counted from the start of the call. A job still running then comes back with its job ID and a Next line that names `wait_for_job`, and the agent should call that, never the first tool again, which would start a second job. A call the client gave up on is still covered: the same call again within 10 minutes continues its job, and says so, instead of starting another. Where a client lets you set a tool timeout, keep it above 45 seconds.

## Settings

| Option | Environment | What it does |
| --- | --- | --- |
| `--kits <list>` | `MAKERSMCP_KITS` | turns on only these kits, like `easybrandkit,launch-film`; leave it out or give `all` for every kit |
| `--out <dir>` | `MAKERSMCP_OUT` | where the folders go, made with the first job; `~` is your home folder |
| `--confine` | `MAKERSMCP_CONFINE` | `on` reads files in the folder of `--out` and saves them there, and refuses every path outside it; left out or `off`, a tool takes any file or folder |
| `--kit-path <kit>=<dir>` | `MAKERSMCP_KIT_PATHS` | runs a kit's checkout instead of the package that comes with makersmcp; `~` is your home folder |
| | `MAKERSMCP_REFUSE_ADDRESSES` | IP addresses and CIDR ranges, separated by commas, like `192.0.2.7,198.51.100.0/24`, that easybrandkit, easyfontkit, easypresskit, easyscreenshotkit and launch-film each refuse, the address given included, besides their own rule, which away from the address given opens only ports 80 and 443 of the public internet; a value that does not parse, or a range that holds every IPv4 address in an IPv6 form, like `2002::/16`, stops them before any work that opens an address, and `--check` shows the addresses or why it does not parse. A list that holds `127.0.0.1` refuses every other address of this computer too |
| | `MAKERSMCP_SITE_LOGIN` | the address of a site that asks for a user name and a password, with both in it, like `https://name:password@staging.acme.com`, and more than one with spaces between them; easybrandkit, easyfontkit, easyscreenshotkit and launch-film open an address of the same scheme, host and port with them when a call gives it without. In both, any character but a letter, a digit, `.`, `_`, `-` and `~` is written as its % escape, like `%40` for @. `--check` names the sites alone, and a value that does not parse stops every call that opens an address with one of those kits |
| `--no-pictures` | `MAKERSMCP_PICTURES` | `off` answers in words alone, without the small copies of a job's pictures, and `on` sends them to every app; left out, every app gets them but Cline and ChatGPT, whose models are not known to see them. The flag wins |
| `--check` | | prints the kits, the Chrome and the ffmpeg found for them (and ffprobe while a kit that reads videos with it is on), the folder, and MAKERSMCP_REFUSE_ADDRESSES and the sites of MAKERSMCP_SITE_LOGIN while they are set, and exits |

## Use it in your own server

```js
import { serveStdio } from 'makersmcp';

await serveStdio({ kits: ['easybrandkit', 'launch-film'], outDir: '/srv/makersmcp' });
```

`serveStdio` serves on stdin and stdout and ends the process when the client goes away. `createMcpServer` takes the same options, `kits`, `outDir`, `confine`, `kitPaths`, `definitions`, `backend`, `playbooks`, `maxToolInputElements`, `repeatTiming` and `pictures`, and works over any MCP transport; close the server when the client is gone, since the stdio transport alone never notices. Each of the `definitions` given is held to what a kit file in kits/ is held to as it loads, so a server is not built from one a kit file would be refused for, and a kit given with no tools is one turned off. makersmcp reads a list of definitions once and keeps the texts made from it for every server built from it again, so give a new list when a definition changes, with the changed definition as a new object: one changed in place after a server took it is neither checked nor read again. `pictures` is whether a result shows small copies of a job's pictures: `true` to every app, `false` to none, and left out to all but those `takesPictures` says no to by the name the app gives as it connects. A backend of your own is asked for them with `pictures: true` in `start` and `wait` and gives them as `pictures` and `left` of the view, which `src/backend.ts` describes; makersmcp checks each again. `maxToolInputElements` is the most array items and object members one tool call may carry, 10,000 unless you give another, and `Infinity` turns that check off: a call with more gets one short error before its arguments are checked, and starts nothing. A kit tool call identical to one whose answer did not reach the client, cancelled or cut off with its connection, or to one that ended in an error after its job started, continues that call's job for 10 minutes, and so does one made at least 10 seconds after an identical call that still waits; `repeatTiming` changes both times, whose defaults the package exports as `REPEAT_TIMING`, and one process keeps at most `MAX_REPEAT_RECORDS`, 1,000, of those calls, the oldest going first. This holds for the calls of one backend `identity` in one process: `LocalBackend` has one of its own, and a hosted backend gives the user its jobs belong to. The backend decides where the jobs run. The default, `LocalBackend`, runs them on this machine and stops them when the server closes or the process ends. A service that runs kits for others can give `LocalBackend` an `env` of its own, so its secrets never reach a kit, and `confine: true`, so no tool call can name a file or folder outside `baseDir`, nor a path that goes through a link makersmcp cannot follow or a folder it may not look into, no kit saves in a folder outside it, a default one reached through a link included, and no job returns a doc or lists a file a kit left outside it or behind a link. `LocalBackend` names its `baseDir` by the folder's real path, each link on the way to it followed, and with `confine` as it was given. To run its kits as another user, it gives a `launcher`: a command that execs makersmcp's `dist/supervise.js` in place of itself with the kit's script and arguments, like `["sudo", "-n", "-u", "<kit user>", "--", "<wrapper>", "run"]`. No signal reaches another user's processes, so a cancel then closes the supervisor's stdin, and the supervisor stops the kit; a job's `pid` is its process group, the one to keep while it runs when the service sweeps up what kits left behind. Every kit takes its call as one JSON object, so it gets `--params -` alone after its script, and the object as one line on the supervisor's stdin, which the supervisor hands the kit on its own: so the launcher has to pass its stdin on to the supervisor, as sudo and `systemd-run --pipe` do, and the call's values stand on no command line. A service can also pass its own `KitBackend` ([src/backend.ts](src/backend.ts)) to run them on its machines, as the hosted MakersMCP at `https://mcp.makersmcp.com/v1` does; the tools then take a file an earlier job saved, as `job:<job_id>/<path>`, or a link where a parameter takes one, instead of paths, and return links to the files. Its `limits` are what the texts say of the service's limits: the longest a call waits, a job's minutes, how many jobs a user may run at once and start in any 24 hours, and `keepSeconds`, how long the user's own files and links are kept, said in its own unit; one it leaves out is told in words that promise nothing. A call that leaves out a parameter with a hosted default reaches such a backend with that value, and a parameter the tools there leave out has it in every call, like `jobs` 1, so a launch film renders one clip at a time there; a service that starts a job another way gets the kit's own default. Where its job view has a value of another type than `JobView` gives, like a file whose path is not text, the result leaves that value out and shows the rest. `loadKitDefinitions`, `validateKitDefinition`, `buildCommand`, whose `given` has every file of a call with its parameter and its place in a list of files, and `describeSetup` are exported too, and for a service's own check of a call before it starts a job `pastBoundWords`, the words buildCommand and the schema give a call past the bound its kit takes, `kitRefusal`, the installed kit's judgement of a call's parameters before a job, which a service asks once `buildCommand` has taken the call, with the kit's main script as `resolveKit` finds it, the object of the line buildCommand writes on the kit's stdin and `where: 'hosted'`, and which judges only a kit whose kit file says `judged`, run from its own package, never throws, and answers undefined where the kit takes the call and, without `where: 'hosted'`, where its time alone ran out, else the words to refuse it with, never empty, and `MOST_ITEMS`. So are `TEXTS_LEAVE_OUT` and `textsLeaveOut`: the sets of a kit's tools a service may hold back while the rest of that kit stays on, as the texts leave those out by themselves; with any other set held back, a service holds back the whole kit. `TEXTS_LEAVE_OUT`'s `set`, `delete` and `clear` throw, and `textsLeaveOut` answers from a copy of its own.

A result's text is the whole answer. A job's facts for a program, its status, its folder and its files with their links among them, are in the result's `_meta`, under `com.makersmcp/result`: `resultFacts`, which the package exports, reads them from a result, and those of `list_jobs` are `{ jobs: [...] }`. Up to 0.2.12 they were in `structuredContent`, which some assistants get in place of the text, so no job's result has any now. A hosted backend with a page where a user finds every file of their jobs gives its address as `filesPage`, and a result whose links do not all fit names it.

## Add a kit

makersmcp has no code for any kit. Each kit is a JSON file in [kits/](kits) that names its npm package, its tools, and how each tool's parameters become the kit's arguments. A new kit is a new file there and its package in the `dependencies` of `package.json`, which is how it comes with makersmcp; removing a kit is the reverse, and `npm test` fails while the two do not match. [docs/kits.md](docs/kits.md) describes the file.

## Develop

```bash
npm install
npm test
```

To try changes to a kit that are not on npm yet, start makersmcp with `--kit-path <kit>=<folder>`, like `--kit-path musicfit=../musicfit`, and it runs that checkout instead of the package. Every kit takes its call as one JSON object, so a kit runs from a checkout only at the version its kit file's `paramsSince` gives or later, as an older one would refuse its call: `--check` says so. `npm test` tries the bounds of every number in kits/ with each kit's package; `MAKERSMCP_KIT_PATHS=musicfit=../musicfit npm test` tries the checkout's instead.

[MIT](LICENSE)
