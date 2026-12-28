import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandHome } from './args.js';
import { patternForms, type PatternPlace } from './patterns.js';
import { SIDES } from './picture-worker.js';
import { isPicture, PICTURES_MOST } from './pictures.js';
import { shownPath } from './quoted.js';
import { inWords, textProblems, type TextKind } from './texts.js';

/**
 * A kit is a command line tool in its own repository and npm package. makersmcp
 * knows nothing about any kit in code: each one is described by a JSON file in
 * kits/, and that file says which package to run, which tools it has and how
 * each tool's parameters become the kit's arguments.
 */

export type ParamType =
  | 'url'
  | 'url_or_path'
  | 'path'
  | 'text_or_path'
  | 'string'
  | 'integer'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'list'
  | 'repeat'
  | 'paths';

/** A file a kit reads next to a file it is given or that file names (ParamDefinition.beside). */
export interface BesideFile {
  /**
   * Its name in that file's folder, like steps.json, or with `end`, what follows that file's own name once `end` is taken off, or
   * with `folder`, ../ and its name one folder up, like ../cues.json.
   */
  name: string;
  /** A regular expression for what the kit takes off the end of that file's own name, like \.[^./\\]+ for its extension. */
  end?: string;
  /**
   * With end, true where the kit reads the file only next to one whose name `end` matches at its end, as voiceoverfit reads
   * a film's .mp4 only next to its .timeline.json; without it, next to any, the whole name kept where `end` does not match.
   */
  endOnly?: boolean;
  /** A place of the parameter's `reads`, like music: the file is next to each file named there, not next to the file given. */
  of?: string;
  /**
   * With a `name` one folder up, and there alone, the name of the folder the kit reads it next to, like music: it reads the file for
   * each file in a folder of that name, so for one given or named there and for such a folder given with its files, and for no other,
   * as voiceoverfit reads the cues.json of the fit a track in its music/ belongs to (lib/voice-check.js fitAbove).
   */
  folder?: string;
  /**
   * True where the kit reads the file only as a regular file and passes over anything else there, a device, a fifo, a socket or
   * a file that reads on past its size, as it passes over a file that is not there, as launch-film 0.3.5 reads the timeline beside
   * a film and the cues.json beside a track (src/doc.js readDoc, which looks at a file before it opens it, src/frames.js
   * readTimeline and src/film.js earlierFit): makersmcp then does not refuse such a file there, which the kit would pass over. It
   * still holds it to baseDir under confine and against the running jobs.
   */
  regularOnly?: boolean;
}

export interface ParamDefinition {
  type: ParamType;
  description: string;
  /**
   * What the agent reads instead when the kits run on a hosted server, where a file
   * comes as a link or as job:<job_id>/<path>. It replaces the usual words about links.
   */
  hostedDescription?: string;
  required?: boolean;
  /** The kit's flag. A parameter without one is used in `args`; a list, a repeat or a paths has one. */
  flag?: string;
  /** For booleans: the flag is passed when the value equals this (default true). */
  when?: boolean;
  /** Allowed values for enum, and for each item of a list. */
  values?: string[];
  /**
   * For text_or_path: a regular expression for the text the kit takes, like a list of
   * seconds. A value it does not match in full is a file.
   */
  pattern?: string;
  /**
   * For text_or_path, when the kit looks for a text the pattern takes as a name in the folder
   * kits run in and reads what it finds there in place of the text: "file" when it reads only a
   * regular file there, as launch-film's cuts does, "anything" when it reads whatever the system
   * finds, a folder or a fifo too, as reframekit's cuts does, links followed in both. makersmcp
   * does not start the kit while such a thing has the text's name there (refuseNamedText in args.ts).
   */
  readsFirst?: 'file' | 'anything';
  /**
   * With readsFirst, for a kit that looks up only some of the texts the pattern takes by their names: a regular expression for
   * those texts, matched in full, like a JSON list of voiceoverfit's cues, whose seconds it always takes as text. Any other text
   * reaches the kit as it is, whatever has its name in the folder kits run in.
   */
  readsFirstPattern?: string;
  /**
   * With readsFirst, for a kit that takes the white space off a text's ends before it looks the text up by its name, as
   * voiceoverfit does with a list given as cues: the name makersmcp looks for, and readsFirstPattern reads, is the text so trimmed.
   */
  readsFirstTrimmed?: boolean;
  /**
   * For text_or_path, when the kit takes a file there only by a name that ends in one way, as reframekit
   * takes a cuts file only by a name that ends in .json, in any letter case: that ending, a dot and then
   * letters A to Z or digits 0 to 9. makersmcp refuses a path that does not end so before anything starts,
   * as the kit would refuse it, and the refusal of a text whose name the kit would read (refuseNamedText in
   * args.ts) tells how to use a file by that ending, as ./ would not help.
   */
  fileEnding?: string;
  /**
   * For url_or_path, when the kit tells a file from an address by the value itself: a
   * regular expression for the values it takes for a file, matched in full, like any
   * value that ends in .json. A link it matches is refused, since the kit would look for
   * it on disk, and so is a file it does not match, since the kit would read it as an address.
   */
  filePattern?: string;
  /**
   * For a file the kit reads as JSON, like a film.json: the places in it that name other
   * files the kit reads, each a path from that file's folder, like brand and clips.image for
   * the image of each clip. A job does not start while another writes in a folder that holds
   * one of them, as for the file itself (LocalBackend).
   */
  reads?: string[];
  /**
   * With reads, the largest file the kit reads there, in bytes, a whole number of MiB from 1 to 16 (MOST_READS_BYTES), like
   * 16 MiB for voiceoverfit's cues and 1 MiB for launch-film's film.json, which each kit refuses past that: makersmcp reads a
   * file up to that size for the places of reads, and refuses a larger one before anything starts, as the kit would refuse it.
   * Without it, makersmcp reads 1 MiB and refuses a larger file in words of its own (args.ts, TOO_LARGE_TO_NAME). One above
   * 1 MiB goes with readsOne, so a larger file names at most one file at each place of reads.
   */
  readsMost?: number;
  /**
   * With reads, true where the kit reads each place as one value through objects alone, as voiceoverfit reads the video a
   * cues file names: a list on the way to a place, or at the place, names no file. Without it, each list found on the way
   * is taken item by item, as launch-film reads the image of each of a film's clips.
   */
  readsOne?: boolean;
  /**
   * With reads, the places of it whose value the kit takes only by its base name, the last part of the path, as a file of that
   * name next to the file it reads, as voiceoverfit takes the video a steps.json names at video.file: a value that leads up a
   * folder names the file of its base name next to the file all the same, and a base name that is . or .. names none.
   */
  readsName?: string[];
  /** Places of readsName whose value the kit takes the white space off first, with String's trim, as voiceoverfit does with video.file. */
  readsNameTrimmed?: string[];
  /**
   * With reads, true where the kit takes a UTF-8 byte order mark off the start of the file before it reads it as JSON, as
   * voiceoverfit does with its cues; without it, a file that starts with one is no JSON and names nothing, as launch-film
   * refuses a film.json that does.
   */
  readsBom?: boolean;
  /**
   * For a path the kit also takes as a folder, like a brand kit's folder: the files it reads in such
   * a folder, each a path from it, like brand.json and _brand.yml. A folder given where one of them
   * is a device, a fifo or a socket, or a file that reads on past its size, is refused before
   * anything starts, as such a file given by its own path is (refuseNotOnDisk in args.ts).
   */
  inFolder?: string[];
  /**
   * For a parameter that takes a file: the files the kit reads next to it, like a demo's steps.json beside
   * its video and a film's .timeline.json beside the film, or with `of`, next to each file its `reads`
   * names at that place. One that is there and is a device, a fifo or a socket, or a file that reads on
   * past its size, is refused before anything starts, as such a file given by its own path is.
   */
  beside?: BesideFile[];
  min?: number;
  max?: number;
  /**
   * The most the kit's own reader takes of a text, in bytes of UTF-8, where it refuses more before any work, like 8192 for the
   * address of easybrandkit, easyfontkit, easyscreenshotkit and launch-film: of a url, a url_or_path, a string or a text_or_path
   * as the call gives it, of each item of a repeat, and of a list's items joined with commas, as the kit counts them. makersmcp
   * refuses a longer value before anything starts, and its schema says so, so a call the kit would refuse starts no job (kit
   * lessons 5.12 and 7.6). A path the kit gets resolved may be longer than the value given.
   */
  most?: number;
  /**
   * For a list or a repeat, the most items the kit's own reader takes, like 1000 for easyscreenshotkit's --page, at most
   * MOST_ITEMS. A kit whose input is params takes MOST_ITEMS at most where this gives no fewer (buildCommand, paramSchema).
   * A paths always gives it, as each of its items is a file looked at before the kit starts and, on a hosted service, brought in.
   */
  mostItems?: number;
  /**
   * For a paths, true where a file of an earlier job comes into a hosted job with that job's whole folder, as the kit reads files
   * the one given names, like an outline's pictures. Without it, such a file comes alone, as a picture names no other. A paths
   * with reads, beside or inFolder has to say which.
   */
  hostedFolder?: boolean;
  /**
   * For a string whose kit counts its length as JavaScript counts a text's, in UTF-16 code units, the most it takes, in place of
   * most, like 100 for musicfit's times (its word()) and easycaptionkit's font: a bound in bytes would refuse values the kit
   * takes, as a font's name outside ASCII or a time with white space after it. makersmcp refuses a longer value before anything
   * starts, and its schema says so where it counts the value as the call gives it.
   */
  mostUnits?: number;
  /**
   * With mostUnits, the kit counts the value as it reads a name: the white space at both its ends taken off, as JavaScript's
   * trim takes it off, and then a quote mark, " or ', at its start and one at its end, as easycaptionkit reads a font's name.
   */
  mostUnitsUnquoted?: boolean;
  /**
   * With most, for a url or a url_or_path whose kit holds the address it reads to that bound written in full too, as launch-film
   * does (its bin/launch-film.js normaliseUrl): with https:// before one that starts with no http:// or https://, as the URL
   * parser writes it, its href, each character a web address does not hold as it is percent-encoded, so an address within the
   * bound as given may pass it so, like one of 3,000 ü after its host.
   */
  mostInFull?: boolean;
  /**
   * The kit's own default, in words or as a value, for the texts only: {default:<tool>.<param>}
   * in a playbook or a description shows it. makersmcp never passes it to the kit.
   */
  default?: unknown;
  /**
   * The value a hosted server gives the parameter when a call leaves it out: its schema there
   * shows it as the default, the call reaches the backend with it, and {default:<tool>.<param>}
   * shows it in a hosted text. `default` stays the kit's own, here. On a local parameter, which
   * the hosted tools leave out, every hosted call has it, like 1 for launch-film's jobs, since
   * two clips at once can run a hosted job out of its memory.
   */
  hostedDefault?: unknown;
  /**
   * "local": the parameter is left out of the tools a hosted server lists, like keep, whose
   * files a hosted job sweeps away, or jobs, which a hosted job always gets as its hostedDefault.
   */
  where?: 'local';
}

export interface OutDefinition {
  /** The kit's flag for its folder. Without one, the folder is only reported. */
  flag?: string;
  /** The folder's name, with {host}, {dir:param} and {stem:param}. */
  name: string;
  /**
   * Where the kit saves when `name` cannot be filled, like {host} for a file. The kit
   * picks that folder itself and takes no flag for it, so out_dir cannot move it.
   */
  otherwise?: string;
  /**
   * The kit starts only in a folder that is empty or holds an earlier run of its own, whose
   * files it replaces, and stops in any other, as easybrandkit does. out_dir's description says so.
   */
  ownOnly?: boolean;
  /**
   * Where a call gives no out_dir and something is at `name` already, the run takes the next free name, name-2 to name-99
   * (buildCommand). true is for a kit that saves only in a folder that is new or empty and so replaces nothing: such a tool is not
   * destructive. "own" is for a kit that also takes a folder with an earlier run of its own, which the new one replaces once it is
   * whole: only a call whose out_dir names that folder replaces anything, and such a tool is destructive. Either way a folder given
   * by out_dir stays as given, and the kit's own refusal holds there. A folder that holds only what a system leaves in one it shows
   * (.DS_Store, Thumbs.db, desktop.ini) is taken as empty, so such a kit takes it so too. Not beside ownOnly, runsOf, runFiles,
   * replaces or otherwise.
   */
  free?: boolean | 'own';
  /**
   * The parameter whose file the folder's runs are of, like video for reframekit: the kit starts
   * only in a folder that is empty or holds an earlier run of any of its tools for that same file,
   * and stops in any other. out_dir's description says so.
   */
  runsOf?: string;
  /**
   * The two parameters that name the part of that file a run is of, its beginning and its end, like from and to for reframekit,
   * which takes no folder that holds the runs of another part. Where a call gives one of them and no out_dir, the folder's name
   * ends with them as the kit's own does, like reframekit-talk-12m30s-13m15s, so each part of a video has a folder. Or the one
   * parameter that says where a part begins, like words_from for the subtitles of a clip, for a tool with no runsOf: its folder is
   * named after the whole file, so the run of another clip would replace this one's, and the name ends with that time alone.
   */
  part?: [string, string] | [string];
  /**
   * The parameter that takes a plan of such a part, like crop for reframekit: a JSON file whose own keys are named as `part`'s
   * parameters are and hold seconds, with the whole file's length at duration. The kit takes a side the call does not give from it, and
   * so does the folder's name.
   */
  partOf?: string;
  /**
   * The files a run writes in the folder, by name, like the demo's demo.mp4 and steps.json.
   * makersmcp does not start the kit when a file the call gives is one of them, since the kit
   * would write over it.
   */
  runFiles?: string[];
  /**
   * True for a kit that also looks into the folders beside the one it saves in, as easypresskit does for the earlier kits of the same
   * thing (lib/beside.js): where the user keeps makersmcp to its folder, an out_dir that is all of that folder is refused, as its
   * neighbours are outside.
   */
  readsBeside?: boolean;
  /**
   * The most bytes of UTF-8 the kit takes in the path of the folder it is handed with `flag`, like 3553, which leaves room for
   * what a run makes there within the 4095 bytes a path may have on Linux. makersmcp hands the folder as a whole path, from
   * out_dir or `name` in baseDir, and refuses a longer one before anything starts. No schema gives it, as the whole path rests on
   * where makersmcp starts.
   */
  most?: number;
  /**
   * Folders in the folder given with `flag` that the kit deletes and makes again, like
   * brand, each with how to tell one a kit made. makersmcp does not start the kit when it
   * finds the kit would lose anything else there. It tells folders apart by what the disk
   * says they are, so such a folder in another letter case, through a link or where a
   * mount shows it again is still that folder. It checks only before the kit starts, and
   * cannot tell a folder mounted from the same disk where it checks, like pages in brand
   * or an out_dir in the kit given, from any other folder.
   */
  replaces?: Record<string, ReplacedFolder>;
}

/** A folder a kit deletes and makes again, and the files a kit puts in one. */
export interface ReplacedFolder {
  /** The file such a folder always holds, like brand.json. */
  marker: string;
  /** The marker is JSON, and its "version" is this, like 1. */
  version?: number;
  /**
   * With version or lists, the largest marker the kit reads, in bytes, a whole number of MiB from 1 to 16, like 16 MiB for
   * launch-film's brand.json (src/brand.js BRAND_MOST): makersmcp reads a marker up to that size for its version and its lists,
   * in one pass that builds only what it finds there (places.ts markerValues), and counts a larger one as one it cannot read,
   * which may list any name. Without it, makersmcp reads 1 MiB of a marker.
   */
  markerMost?: number;
  /** The other files a kit writes there, like BRAND.md or pages/home.md. */
  files?: string[];
  /**
   * Where the marker, read as JSON, names the rest of the files, by name: logos[].file is
   * the file of each of its logos, card.file the file of its card, and stores[].assets[].file
   * each file of each store's assets. A step marked [] is read as a list item by item or as
   * one value, as easybrandkit's [].concat reads it; the marker and every other step are read
   * as one object, so a list there names nothing. Each name is the last part of its path, as
   * path.basename gives it, and one that starts with a dot is no kit's own, nor, where the kind
   * gives `names`, is one that is none of them: easybrandkit reads an earlier kit's files from its
   * marker the same way (kitFiles in its lib/folder.js), and since 0.5.1 takes a file listed under
   * a name no kit gives for the user's own.
   */
  lists?: string[];
  /**
   * The parameter that gives the kit a folder like this to copy in, as the folder or a
   * file in it. launch-film copies that folder first, as plain files with every link
   * followed, reads the kit from its copy and puts the copy in this folder's place once the
   * run ends well, this folder too when it is the one given. So given this folder by its
   * path, only what the copy leaves out goes; given another, a file that one holds too
   * under the same name, byte for byte as read through any link that does not lead into
   * this folder, comes back, and a link here to a folder with the files it leads to. This
   * folder under another path, a folder in it, one around it and one whose marker is a
   * link into it are refused: a kit that deletes this folder
   * before it copies, as launch-film did before 0.3.0, would lose the folder it copies or
   * the marker it reads, the copy of a folder in it would take its place, and no folder can
   * be copied into itself.
   */
  from?: string;
  /**
   * When the kit, not given `from`, deletes the folder only for some addresses, like an
   * App Store page's: those addresses. For any other one it makes the folder again in such
   * a copy, replacing a kit's own files and keeping the rest but what the copy leaves out.
   */
  addresses?: ReplacedFor;
  /**
   * The other names a kit writes in such a folder, as a regular expression matched in
   * full, like logo-\d{2}\.png. Making the folder again where it is, the kit replaces a file
   * with such a name even when the marker does not list it, and on a disk that ignores
   * letter case one with such a name in other letters or with a character the disk leaves
   * out, so makersmcp matches these names, the marker and `files` that way too.
   */
  names?: string;
}

/** The addresses a kit deletes a folder for. */
export interface ReplacedFor {
  /** A regular expression for them, matched in full against the address as given and as a URL parser writes it. */
  pattern: string;
  /** What they are, in words, like "an App Store page". */
  about: string;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  /** The description when the kits run on a hosted server, where the agent has no files of its own. */
  hostedDescription?: string;
  /** The kit's positional arguments, like ["demo", "{url}"], for a kit that takes its call as a command line. */
  args?: string[];
  /**
   * For a kit whose input is "params" (KitDefinition.input), in place of args: the fixed members of the
   * JSON object the kit reads on its stdin, like { "command": "clean", "voice": "{voice}" }, each a text
   * or {<param>}, that parameter's value, filled as args are, or true for a switch the tool always gives,
   * like { "analyze": true }. Each parameter with a flag adds the member named by its flag without its
   * dashes (buildCommand). A member that is true may be one such a parameter gives too, like
   * { "look": true } beside a parameter look with the flag --look: the call's value then stands in place
   * of true, and true stands where the call has none.
   */
  stdin?: Record<string, string | true>;
  params: Record<string, ParamDefinition>;
  out?: OutDefinition;
  /**
   * Files in the folder to return with the result, like BRAND.md: a name, or { file, site, until }
   * where site marks a file that quotes the website, which the result says is to be read as
   * data, and until is the line the result stops before. A .json file is shown as JSON.
   */
  docs?: Array<string | DocEntry>;
  /**
   * The start of each line of the kit's summary that quotes the website, like "Saved the " of
   * easybrandkit's "Saved the <name> brand kit to <folder>", whose name the site's title gives:
   * the result keeps the kit's words in such a line, those that look like the kit's flags too, as
   * it does in a doc that `site` marks, and its fence shows it as every fence does, a carriage
   * return as a line feed and a control, bidi or tag character as its escape.
   */
  siteLines?: string[];
  /**
   * True for a kit whose summary and docs name its parameters by their own names, never as flags, and
   * quote the words the call gave, like the slides of easycarouselkit: a result shows both as the kit
   * wrote them, so `acme --out ./app` on a slide stays so. What it says as it fails is still written in
   * the words of its tools.
   */
  keepsWords?: boolean;
  /** Exit code 1 is a failed check, a normal result, not an error. */
  check?: boolean;
  /**
   * For a check: what the kit writes once the check has run, "stdout" or a file in the
   * folder. Exit code 1 without it means the check could not run, and the job failed.
   */
  report?: string;
  readOnly?: boolean;
  /** The tool may delete or replace files that are already in its folder, so a client may ask first. */
  destructive?: boolean;
  /**
   * Flags that take another kit's script, like { "--easybrandkit": "easybrandkit" }, so the kit runs the copy makersmcp has: a
   * command line kit gets the flag and the script's path, and a kit whose input is params the member the flag names without its
   * dashes, like "easybrandkit", with that path (buildCommand).
   */
  uses?: Record<string, string>;
  /**
   * Parameters that take a file and, when the call gives one by any of them, have the kit run
   * none of the kits in `uses`, like brand of plan_launch_film, given which launch-film copies
   * that brand kit and runs no easybrandkit: the settings those kits read do not count then.
   */
  usesUnless?: string[];
  /**
   * The programs the tool runs, chrome and ffmpeg, when it runs fewer than its kit's needs,
   * like [] for a tool that runs none: LocalBackend starts no tool whose setting for one of
   * them names no program file, and a tool that runs none of them is never stopped for one.
   */
  needs?: string[];
  /**
   * What the user asks for when this tool fits, in their words, at most 200 characters and
   * no final period: the description starts with "Use it when the user wants <asks>.", and
   * the getting-started playbook lists it.
   */
  asks?: string;
  /** The playbook topic that has this tool's whole job: the description names it, and a failed job points to it. */
  playbook?: string;
  /** The Next line of a result, by the job's state, here and on a hosted server. */
  next?: NextLines;
  /** The Next line on a hosted server, where it differs: links and job:<job_id>/<path> instead of folders. */
  hostedNext?: NextLines;
  /**
   * Words a kit's reason holds when it refused the call before it touched its folder, like
   * "holds no earlier brand kit": such a failed job, like one whose kit ended with exit code
   * 2, gets the refused Next line, so a line about files a run deletes is never its own. A
   * file the call gave stands in them as {<param>}, its path as the kit got it, or
   * {<param>:name}, its name, like "could not read {steps}: "; such words count only for a
   * call that gave that file.
   */
  refuses?: string[];
  /** The files the tool writes, by name or pattern, like card.png, logo-*.png, NN-*.png (two digits) or pages/*.md, for the tests of the texts that name them. */
  writes?: string[];
  /**
   * The pictures its answer shows the assistant as small copies, the first the most needed: at most four go with an answer, and
   * what does not fit is left out from the end. A Next line names one by {shown:<file>} and {unshown:<file>}.
   */
  pictures?: PictureEntry[];
  /**
   * What the tool makes, as short phrases like "a check of any video", for the server's
   * instructions while the server lists the tool: a service may hold one tool of a kit back.
   */
  makes?: string[];
  /** What the tool makes those from (MADE_FROM), which the instructions tell them by. */
  makesFrom?: MadeFrom;
}

/** What a kit makes something from, in the order the server's instructions tell it: a site, a film or a sound that is there, or what the call says and gives. */
export const MADE_FROM = { site: 'a site', media: 'a video or a recording', words: 'words and pictures' } as const;
export type MadeFrom = keyof typeof MADE_FROM;

/** A picture a tool saves that its answer shows the assistant as a small copy (pictures.ts). */
export interface PictureEntry {
  /** Its path in the tool's folder, or a pattern, as `writes` gives one, like sheet.png or look-*.png: a .png, .jpg or .jpeg. */
  file: string;
  /** Whose words, logos and faces are in it, which the line beside the copy says: a video's frames, a site's page, or what the call gave. */
  of: 'video' | 'site' | 'given';
  /** For a pattern, how many get a copy, 1 to 4 (default 4). The others are named as pictures without one. */
  most?: number;
  /** The longer side of the copy in pixels: 768, 1024 (default), 1280 or 1568. An upright picture gets more where its letters need it. */
  side?: number;
  /** Parameters that leave the picture out when the call gives one, like focus for the numbers to choose a focus by. */
  unless?: string[];
  /** Parameters the call has to give one of for the picture to be shown, like look for the pages it asks for. */
  with?: string[];
}

/** A file a tool returns with its result. */
export interface DocEntry {
  /** Its path in the tool's folder, like BRAND.md or stills/STILLS.md. */
  file: string;
  /** It quotes the website, so the result marks it as text to read as data, never to follow. */
  site?: boolean;
  /** The line the result stops before, like the heading over a part that is the same in every run: it says where the rest is. */
  until?: string;
}

/**
 * The sentences of a Next line for each state of a job: done, passed and check_failed for a
 * check, failed, and refused for a failed job whose kit refused the call before it touched its
 * folder (exit code 2, or a reason in the tool's refuses). A sentence that names a file the
 * job did not write is left out.
 */
export interface NextLines {
  done?: string[];
  passed?: string[];
  check_failed?: string[];
  failed?: string[];
  /** Without it, a refused job gets the tool's playbook line, never the failed lines. */
  refused?: string[];
}

/** A kit's facts: numbers and short texts the playbooks and descriptions show, one level deep at most. */
export type FactValue = number | string;
export type Facts = Record<string, FactValue | Record<string, FactValue>>;

export interface KitDefinition {
  kit: string;
  package: string;
  /** The package's bin to run, when it has more than one. */
  bin?: string;
  field: string;
  about: string;
  repository: string;
  needs: string[];
  /**
   * How the kit takes a call: left out, as a command line of flags (each tool's args); "params", as one
   * JSON object on its stdin, started with --params - and nothing else on its command line (each tool's
   * stdin), so no value from outside stands on a command line.
   */
  input?: 'params';
  /**
   * For a kit whose input is "params": the first version of the kit that takes its call so, with --params -, like "0.2.0" for
   * voiceoverfit. An installed kit older than that, as a checkout a kit path names may be, is not run (resolveKit), as it would
   * refuse --params in its usage: makersmcp never hands such a kit its call on a command line instead.
   */
  paramsSince?: string;
  /**
   * The kit's main script exports readObject and build, and requiring it, never as main, changes nothing in the process, so the
   * installed kit judges each call before a job starts (judge.ts kitRefusal): a kit whose input is params alone.
   */
  judged?: boolean;
  tools: ToolDefinition[];
  /** What the kit makes, as short phrases like "launch films", for the server's instructions; a tool's own go on its `makes`. */
  makes?: string[];
  /** What the kit makes those from (MADE_FROM). */
  makesFrom?: MadeFrom;
  /** Numbers and short texts of the kit, like its frame rate, which {fact:<kit>.<key>} shows. */
  facts?: Facts;
}

export interface InstalledKit {
  definition: KitDefinition;
  dir: string;
  script: string;
  version: string;
}

export interface MissingKit {
  definition: KitDefinition;
  reason: string;
}

const PARAM_TYPES = new Set<ParamType>([
  'url', 'url_or_path', 'path', 'text_or_path', 'string', 'integer', 'number', 'boolean', 'enum', 'list', 'repeat', 'paths',
]);
/** The parameters that can give the kit a file, which a refuses entry may name. */
const FILE_TYPES = new Set<ParamType>(['path', 'url_or_path', 'text_or_path', 'paths']);
/** Those that give it one file at most, which a Next line's {input:...} may name: BuiltCommand.inputs has one path a parameter. */
const ONE_FILE_TYPES = new Set<ParamType>(['path', 'url_or_path', 'text_or_path']);
/** The types whose value is a text or texts, which a kit file's most bounds (ParamDefinition.most). */
const TEXT_TYPES = new Set<ParamType>(['url', 'url_or_path', 'string', 'text_or_path', 'list', 'repeat']);
const NAME = /^[a-z][a-z0-9_]*$/;
/** A playbook topic's name, like launch-film. */
export const TOPIC_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FACT_KEY = /^[a-z][a-z0-9_]*$/;
const NEXT_STATES = ['done', 'passed', 'check_failed', 'failed', 'refused'] as const;
const MAX_ASKS = 200;

/**
 * The file a docs entry names, as a kit file gives one: a name, or { file, site } with the
 * name in file. Nothing for an entry of any other kind, like a number, a list or { file }
 * with an object in it, which names no file: an older makersmcp handed such an entry to
 * path.join and stopped the result of a job that had ended done.
 */
export function docFile(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry;
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return undefined;
  const file = (entry as { file?: unknown }).file;
  return typeof file === 'string' ? file : undefined;
}

/** The name of each file a tool returns with its result, as its docs entries give them. */
export function docNames(tool: ToolDefinition): string[] {
  return (Array.isArray(tool.docs) ? tool.docs : []).flatMap(entry => docFile(entry) ?? []);
}

/** A tool's docs entry for a file, or nothing. */
export function docEntry(tool: ToolDefinition, name: string): DocEntry | undefined {
  for (const entry of Array.isArray(tool.docs) ? tool.docs : []) {
    if (docFile(entry) === name) return typeof entry === 'string' ? { file: name } : entry;
  }
  return undefined;
}
/**
 * The texts that give a tool's parameters a place of their own, as {<param>}: its args, or for a kit
 * whose input is "params", the values of its stdin's members that are texts, a fixed switch's true giving none.
 */
export function placedTexts(tool: ToolDefinition): string[] {
  if (tool.stdin !== undefined && tool.stdin !== null && typeof tool.stdin === 'object') {
    return Object.values(tool.stdin).filter((value): value is string => typeof value === 'string');
  }
  return Array.isArray(tool.args) ? tool.args : [];
}

/** Whether the parameter `name` has a place of its own in the tool's args or stdin, which makes it a positional one. */
export function placed(tool: ToolDefinition, name: string): boolean {
  return placedTexts(tool).includes(`{${name}}`);
}

/** The member of a params kit's object that a flag stands for: the flag without its dashes, like max-speed for --max-speed. */
export function flagMember(flag: string): string {
  return flag.replace(/^-+/, '');
}

/**
 * Whether a parameter's value is a list whose items the kit gets one by one or joined with commas: a list, a repeat, or a paths,
 * the files of which the kit gets as a list in the order given.
 */
export function takesItems(param: ParamDefinition): boolean {
  return param.type === 'list' || param.type === 'repeat' || param.type === 'paths';
}

const RESERVED_PARAMS = new Set(['out_dir', 'wait_seconds']);
// A release's version as a kit file gives it, like 0.2.0: three whole numbers with no leading zero, as semver writes them.
const RELEASE = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
// A version as a kit's package.json may give it, like 0.2.1 or 0.3.0-rc.1, as semver writes one, with no leading zero in a number
// (semver.org's regular expression): 00.2.0 is no version, as npm would not take it. A build after a + is left out of the comparison.
const PACKAGE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;
// A member of the object a params kit reads, as a flag without its dashes is written, like max-speed or command.
const MEMBER = /^[a-z][a-z0-9-]*$/;
// A place in a JSON file, like clips.image.
const LISTED = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;
// A place in a marker file, like logos[].file, each step but the last marked [] where it may be a list.
const MARKED = /^(?:[A-Za-z_]\w*(?:\[\])?\.)*[A-Za-z_]\w*$/;
const MIB = 1024 * 1024;
/**
 * The most items a list or a repeat of a kit whose input is params takes in a call, 10,000, as many as the server takes of all
 * of a call's values (MAX_TOOL_INPUT_ELEMENTS): the kit's readObject reads a list item by item, and where a program calls it in
 * its own process, as makersmcp's tests and MakersMCP-Api's checks do, no bound of the kit's on the parameters' text has held
 * the list first. A kit file's mostItems may say fewer, never more.
 */
export const MOST_ITEMS = 10_000;

/** The most a kit file's most may say of a text, 64 MiB, what makersmcp hands a kit on its stdin in all (MOST_PARAMS_LINE_BYTES). */
const MOST_TEXT_BYTES = 64 * MIB;

/**
 * The most a kit file's readsMost may say, 16 MiB, the most any kit reads of a file that names others, voiceoverfit of its
 * cues: makersmcp reads such a file in the call, before the kit starts, in one pass whose time grows with its size (places.ts).
 */
export const MOST_READS_BYTES = 16 * MIB;

/** A path that stays inside the folder it is read from, like brand or stills/STILLS.md. */
function staysInside(relative: string): boolean {
  return Boolean(relative) && !path.isAbsolute(relative) && !relative.split(/[\\/]/).includes('..');
}

/** Whether `name` is the name of one file or folder: a text with no slash or backslash that is no . or .. */
function isOneName(name: unknown): name is string {
  return typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[\\/]/.test(name);
}

/**
 * Whether `entry` names a file next to another as `beside` takes one (BesideFile): a name with no slash
 * or backslash, so it stays in that file's folder, and that is no . or .. when it stands alone, at most
 * an `end` that is a regular expression, with an `endOnly` that is true or false, an `of` that is a
 * place of the parameter's `reads`, and a `regularOnly` that is true or false. With a `folder`, the name
 * of one, it is ../ and such a name that stands alone, one folder up and no further.
 */
function besideEntry(entry: unknown, reads: string[] | undefined): boolean {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const { name, end, endOnly, of, folder, regularOnly, ...rest } = entry as Record<string, unknown>;
  if (Object.keys(rest).length || typeof name !== 'string') return false;
  if (folder !== undefined) {
    if (!isOneName(folder) || !name.startsWith('../') || !isOneName(name.slice(3)) || end !== undefined || endOnly !== undefined) return false;
  } else if (end === undefined ? !isOneName(name) || endOnly !== undefined : !name || /[\\/]/.test(name) || !isPattern(end)) {
    return false;
  }
  if (endOnly !== undefined && typeof endOnly !== 'boolean') return false;
  if (regularOnly !== undefined && typeof regularOnly !== 'boolean') return false;
  return of === undefined || (typeof of === 'string' && Boolean(reads?.includes(of)));
}

/**
 * Whether the parameter takes a value as it is, for its hostedDefault: a number inside its bounds,
 * a boolean, one of an enum's values, or a text for a string. A parameter that takes a file, an
 * address or a list takes none, so neither does a text_or_path for a text its pattern matches.
 */
function takesValue(param: ParamDefinition, value: unknown): boolean {
  switch (param.type) {
    case 'integer':
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && (param.type === 'number' || Number.isInteger(value))
        && (param.min === undefined || value >= param.min) && (param.max === undefined || value <= param.max);
    case 'boolean':
      return typeof value === 'boolean';
    case 'enum':
      return typeof value === 'string' && Boolean(param.values?.includes(value));
    case 'string':
      return typeof value === 'string' && value.trim() !== '';
    default:
      return false;
  }
}

function isPattern(value: unknown): boolean {
  if (typeof value !== 'string' || !value) return false;
  try {
    new RegExp(value);
    return true;
  } catch {
    return false;
  }
}

// Each value a call is given takes a slot of the stack while the call runs: 4,096 of them, about 32 KB.
const STACK_SPENT: undefined[] = Array.from({ length: 4096 });

/**
 * The form makersmcp makes of a pattern of the kit's definition (patternForms) that V8 cannot run, or none. V8 builds a
 * regular expression at once but compiles it at its first runs, for a text of one byte a character, for one of two and to
 * machine code, each on the stack of that run, where a pattern of thousands of groups runs the stack out whatever the text
 * and V8 throws a SyntaxError. So each form runs here on the empty text, on a line separator, a text of two bytes a
 * character that neither a dot nor \S takes, and on the empty text again, inside a call that spends about 32 KB of the
 * stack, as a tool's call runs a pattern a little deeper than a load does and compiles it again once V8 has let the
 * compiled one go. Both forms are built before either runs, so a hosted form V8 refuses to build, as one with more groups
 * that capture than V8 takes, is told as that form. A form that compiles and runs out on these texts as it reads them, a
 * RangeError, is left to the refusals of a value it cannot read (args.ts unreadWords).
 */
function unrunForm(place: PatternPlace, source: string): 'alone' | 'hosted' | undefined {
  let unrun: 'alone' | 'hosted' | undefined;
  Reflect.apply(() => {
    const { alone, hosted } = patternForms(place, source);
    const made: Array<['alone' | 'hosted', RegExp]> = [];
    for (const [form, make] of [['alone', alone], ['hosted', hosted]] as const) {
      try {
        if (make) made.push([form, make()]);
      } catch {
        unrun = form;
        return;
      }
    }
    for (const [form, pattern] of made) {
      for (const text of ['', '\u2028', '']) {
        try {
          pattern.test(text);
        } catch (error) {
          if (error instanceof SyntaxError) {
            unrun = form;
            return;
          }
        }
      }
    }
  }, undefined, STACK_SPENT);
  return unrun;
}

/**
 * Whether a pattern names a group, as (?<ending>json) does, as V8 reads it: such a pattern has (?< in it, and V8 tells a
 * named group from a look behind, which starts so too.
 */
function namesAGroup(source: string): boolean {
  if (!source.includes('(?<')) return false;
  try {
    return new RegExp(`(?:${source})|`).exec('')?.groups !== undefined;
  } catch {
    return false;
  }
}

/**
 * Whether a pattern has a backslash and then a digit from 1 to 9 outside a class, as \1 does. V8 reads such an escape by
 * the groups that capture in the whole regular expression, as the group of that number where there is one and else as a
 * character, so a hosted server's schema, which holds a filePattern twice and a group of its own after a pattern, can
 * read it otherwise than the kit: \1 names the schema's group after a pattern with no group, and in the second copy of a
 * filePattern with one, the first copy's. The load refuses every such escape, one the schema reads alike too, so a kit
 * file keeps the rule without counting groups. In a class it is always a character.
 */
function numberedEscape(source: string): boolean {
  let inClass = false;
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at];
    if (char === '\\') {
      at += 1;
      const next = source.charCodeAt(at);
      if (!inClass && next >= 0x31 && next <= 0x39) return true;
    } else if (char === '[') {
      inClass = true;
    } else if (char === ']') {
      inClass = false;
    }
  }
  return false;
}

const PICTURE_FIELDS = new Set(['file', 'of', 'most', 'side', 'unless', 'with']);

/** Holds a tool's pictures to what PictureEntry says: files it writes, of a kind a copy is made of, and parameters it has. */
function validatePictures(tool: ToolDefinition, fail: (message: string) => never): void {
  const entries = tool.pictures as unknown;
  if (!Array.isArray(entries) || !entries.length) fail(`${tool.name}.pictures lists the pictures its answer shows, each like { "file": "sheet.png", "of": "video" }`);
  for (const entry of entries as unknown[]) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) fail(`${tool.name}.pictures lists objects, each like { "file": "sheet.png", "of": "video" }`);
    const { file, of, most, side, unless, with: needs } = entry as Record<string, unknown>;
    const other = Object.keys(entry as object).find(key => !PICTURE_FIELDS.has(key));
    if (other !== undefined) fail(`${tool.name}.pictures: ${other} is no field of a picture: they are ${[...PICTURE_FIELDS].join(', ')}`);
    if (typeof file !== 'string' || !/\.(?:png|jpe?g)$/.test(file)) fail(`${tool.name}.pictures: file is a picture the tool writes, a .png, .jpg or .jpeg`);
    const at = `${tool.name}.pictures: ${file as string}`;
    const written = Array.isArray(tool.writes) && tool.writes.some(name => name === file || isPicture({ file: name }, file as string));
    if (!written) fail(`${at} is none of the files writes gives`);
    if (of !== 'video' && of !== 'site' && of !== 'given') fail(`${at}: of is "video", "site" or "given", whose words and faces the picture shows`);
    if (most !== undefined && !(/\*|NN/.test(file as string) && Number.isInteger(most) && (most as number) >= 1 && (most as number) <= PICTURES_MOST)) {
      fail(`${at}: most is a whole number from 1 to ${PICTURES_MOST}, for a pattern, a name with * or NN`);
    }
    if (side !== undefined && !(SIDES as readonly unknown[]).includes(side)) fail(`${at}: side is ${SIDES.join(', ')}`);
    for (const [field, names] of [['unless', unless], ['with', needs]] as const) {
      if (names !== undefined && !(Array.isArray(names) && names.length && names.every(name => typeof name === 'string' && Object.hasOwn(tool.params, name)))) {
        fail(`${at}: ${field} lists parameters of ${tool.name}`);
      }
    }
  }
}

/**
 * Holds the {shown:...} and {unshown:...} of a tool's Next lines to its pictures. A sentence with {shown:...} stands only in an
 * answer with that copy, so the same state has another for an answer without it, that names the same file by {unshown:...},
 * {file:...} or {name:...}: an app that takes no pictures would otherwise never hear of the file. {shown:all} and {unshown:all} speak of all of a tool's pictures.
 */
function checkShown(tool: ToolDefinition, fail: (message: string) => never): void {
  for (const field of ['next', 'hostedNext'] as const) {
    for (const [state, sentences] of Object.entries(tool[field] ?? {}) as Array<[string, string[]]>) {
      for (const sentence of sentences) {
        for (const [whole, kind, file] of sentence.matchAll(/\{(shown|unshown):([^{}]*)\}/g)) {
          const at = `${tool.name}.${field}.${state}: ${whole}`;
          if (file === 'all' ? !tool.pictures : file!.includes('*') || !tool.pictures?.some(entry => isPicture(entry, file!))) fail(`${at} names no one of the tool's pictures`);
          if (state === 'failed' || state === 'refused') fail(`${at} is for a job that is done, as no other has a copy`);
          const others = [`{unshown:${file}}`, `{file:${file}}`, `{name:${file}}`];
          if (kind === 'shown' && !sentences.some(other => other !== sentence && !other.includes(whole) && others.some(name => other.includes(name)))) {
            fail(`${at} needs another sentence there for an answer without the copy, with {unshown:${file}}, {file:${file}} or {name:${file}}`);
          }
        }
      }
    }
  }
}

export const KITS_DIR = fileURLToPath(new URL('../kits/', import.meta.url));

/** Reads every kit definition in a folder, kits/ by default. */
export function loadKitDefinitions(dir: string = KITS_DIR): KitDefinition[] {
  return readdirSync(dir)
    .filter(file => file.endsWith('.json'))
    .sort()
    .map(file => {
      const definition = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as KitDefinition;
      validateKitDefinition(definition, file);
      return definition;
    });
}

/**
 * Throws on a definition that would register broken tools. With `given`, for a definition a service hands createMcpServer, a kit
 * with no tools passes too: a service hands one so to turn the kit off, as MakersMCP-Server does while its workers hold back a set
 * of a kit's tools the texts are not written for (TEXTS_LEAVE_OUT), and such a kit registers none.
 */
export function validateKitDefinition(definition: KitDefinition, where = definition.kit, { given = false }: { given?: boolean } = {}): void {
  const fail = (message: string): never => {
    throw new Error(`${where}: ${message}`);
  };
  // A pattern at `place` of the definition that V8 cannot run in a form makersmcp makes of it, said of the form it fails in.
  const runsEach = (at: string, place: PatternPlace, source: string) => {
    const unrun = unrunForm(place, source);
    if (unrun === 'alone') fail(`${at}: the ${place} is a regular expression V8 cannot run`);
    if (unrun === 'hosted') {
      fail(`${at}: V8 cannot run the regular expression a hosted server reads the value with, which holds the ${place}${place === 'filePattern' ? ' twice' : ''}`);
    }
  };
  // A pattern or filePattern with a numbered escape, which a hosted server's schema can read otherwise than the kit
  // (numberedEscape).
  const numbered = (at: string, place: 'pattern' | 'filePattern', source: string) => {
    if (!numberedEscape(source)) return;
    fail(`${at}: the ${place} may have no backslash and then a digit from 1 to 9 outside a class, like \\1, as the regular expression a hosted server reads the value with holds ${place === 'filePattern' ? 'the filePattern twice' : 'a group of its own after the pattern'}, and such an escape names a group by its number in the whole of it, or a character where it has fewer groups`);
  };
  if (!definition.kit || !definition.package) fail('needs kit and package');
  if (!Array.isArray(definition.tools) || (definition.tools.length === 0 && !given)) fail('needs at least one tool');
  if (definition.input !== undefined && definition.input !== 'params') {
    fail('input is "params", for a kit that takes its call as one JSON object on its stdin, or left out for one that takes a command line');
  }
  const params = definition.input === 'params';
  // A params kit says since which version it takes its call so, which resolveKit holds an installed kit to.
  if (params && !(typeof definition.paramsSince === 'string' && RELEASE.test(definition.paramsSince))) {
    fail('paramsSince is the first version of the kit that takes its call as one JSON object on its stdin, like "0.2.0": three whole numbers with dots between them, for a kit whose input is params');
  }
  if (!params && definition.paramsSince !== undefined) fail('paramsSince is for a kit whose input is params');
  if (definition.judged !== undefined && (typeof definition.judged !== 'boolean' || !params)) fail('judged is true or false, for a kit whose input is params');
  // The placeholders a text holds, for the side it is shown on: a hosted text alone may name a limit.
  const texts = (text: unknown, label: string, kind: TextKind, where?: 'local' | 'hosted') => {
    if (typeof text !== 'string') return;
    const problem = textProblems(text, kind, where)[0];
    if (problem) fail(`${label}: ${problem}`);
  };
  const phrases = (makes: unknown) => Array.isArray(makes) && makes.every(phrase => typeof phrase === 'string' && phrase.trim() && !/[.]$/.test(phrase));
  if (definition.makes !== undefined && !phrases(definition.makes)) {
    fail('makes is a list of short phrases, like "launch films", without a final period');
  }
  // A source with nothing made from it says nothing, so it stands beside `makes` alone.
  const sourced = ({ makes, makesFrom }: { makes?: string[]; makesFrom?: unknown }) => makesFrom === undefined || (makes !== undefined && typeof makesFrom === 'string' && Object.hasOwn(MADE_FROM, makesFrom));
  const sources = inWords(Object.keys(MADE_FROM), 'or');
  if (!sourced(definition)) fail(`makesFrom says what the kit makes it from: ${sources}, beside makes`);
  if (definition.facts !== undefined) {
    const facts = definition.facts as unknown;
    if (!facts || typeof facts !== 'object' || Array.isArray(facts)) fail('facts is an object of numbers and short texts');
    const leaf = (value: unknown) => typeof value === 'string' ? value.trim() !== '' : typeof value === 'number' && Number.isFinite(value);
    for (const [key, value] of Object.entries(facts as Record<string, unknown>)) {
      if (!FACT_KEY.test(key)) fail(`facts.${key}: a fact's key is snake_case`);
      if (leaf(value)) continue;
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`facts.${key} is a number, a short text, or an object of them`);
      for (const [sub, inner] of Object.entries(value as Record<string, unknown>)) {
        if (!/^[a-z0-9][a-z0-9_]*$/.test(sub)) fail(`facts.${key}.${sub}: a fact's key is snake_case`);
        if (!leaf(inner)) fail(`facts.${key}.${sub} is a number or a short text: facts go one level deep at most`);
      }
    }
  }
  for (const tool of definition.tools) {
    if (!NAME.test(tool.name)) fail(`tool name "${tool.name}" must be snake_case`);
    // A call of such a name is answered as one of a tool the server does not have (unknown-tool.ts).
    if (Object.hasOwn(Object.prototype, tool.name)) fail(`tool name "${tool.name}" is a name every JavaScript object has, which no tool may take`);
    if (!tool.params || typeof tool.params !== 'object' || Array.isArray(tool.params)) fail(`${tool.name}: params is an object of parameters`);
    // uses names, by each flag that takes another kit's script, that kit, as buildCommand hands it on.
    const uses = tool.uses as unknown;
    if (uses !== undefined && !(uses !== null && typeof uses === 'object' && !Array.isArray(uses) && Object.keys(uses).length
      && Object.entries(uses).every(([flag, kit]) => /^--?[a-z]/.test(flag) && typeof kit === 'string' && kit !== ''))) {
      fail(`${tool.name}.uses names, by each flag that takes another kit's script, that kit, like { "--easybrandkit": "easybrandkit" }`);
    }
    // A params kit gets its call as one JSON object on its stdin and nothing else on its command line: no args, and another
    // kit's script that uses gives as the member its flag names, which no other member may take. A command line kit has no stdin.
    if (params) {
      if (tool.args !== undefined) fail(`${tool.name}: a kit whose input is params takes no args: give its fixed members and positional parameters in stdin`);
      const stdin = tool.stdin as unknown;
      if (!stdin || typeof stdin !== 'object' || Array.isArray(stdin)) fail(`${tool.name}: stdin is an object of the members the kit reads, like { "command": "clean", "voice": "{voice}" }`);
      // Each member once: those of stdin, each parameter's flag without its dashes, out.flag's and each flag's of uses. One of
      // stdin that is true gives way to one parameter's value (buildCommand writes the parameters after it), but for a switch's,
      // which gives nothing but the true that is there.
      const members = new Set<string>();
      const givesWay = new Set<string>();
      const member = (name: string, from: string) => {
        if (!MEMBER.test(name)) fail(`${tool.name}: ${from} gives the member "${name}", which is no name a flag gives without its dashes, like max-speed`);
        if (members.has(name)) fail(`${tool.name}: the member "${name}" is given twice, by ${from} and before it`);
        members.add(name);
      };
      for (const [name, value] of Object.entries(stdin as Record<string, unknown>)) {
        member(name, `stdin.${name}`);
        // A switch the tool always gives, like reframekit's plan for plan_reframe, is true: the kit reads no text there.
        if (value === true) {
          givesWay.add(name);
          continue;
        }
        if (typeof value !== 'string') fail(`${tool.name}: stdin.${name} is a text, {<param>} for a parameter's value, or true for a switch the tool always gives`);
        const whole = /^\{(\w+)\}$/.exec(value as string);
        if (whole && !Object.hasOwn(tool.params, whole[1]!)) fail(`${tool.name}: stdin.${name} uses {${whole[1]}}, which is not a parameter`);
        if (!whole && /[{}]/.test(value as string)) fail(`${tool.name}: stdin.${name} is a text without braces, or {<param>} alone, as an argument of args is`);
      }
      for (const [name, param] of Object.entries(tool.params)) {
        if (typeof param?.flag !== 'string') continue;
        if (param.type !== 'boolean' && givesWay.delete(flagMember(param.flag))) continue;
        member(flagMember(param.flag), `${name}'s flag ${param.flag}`);
      }
      if (typeof tool.out?.flag === 'string') member(flagMember(tool.out.flag), `out.flag ${tool.out.flag}`);
      // The used kit's script goes in as the member its flag names, like easybrandkit, a path makersmcp chose, so no parameter's
      // value may take that member's place, nor it a parameter's.
      for (const flag of Object.keys(tool.uses ?? {})) member(flagMember(flag), `uses' flag ${flag}`);
    } else {
      if (tool.stdin !== undefined) fail(`${tool.name}: stdin is for a kit whose input is params`);
      if (!Array.isArray(tool.args) || !tool.args.every(arg => typeof arg === 'string')) fail(`${tool.name}: args is a list of the kit's positional arguments, like ["demo", "{url}"]`);
    }
    if (!tool.title || !tool.description) fail(`${tool.name} needs a title and a description`);
    if (tool.hostedDescription !== undefined && !tool.hostedDescription) fail(`${tool.name}: an empty hostedDescription`);
    // The description shows on a hosted server too when there is no hostedDescription.
    texts(tool.description, `${tool.name}.description`, 'kit', 'local');
    texts(tool.hostedDescription, `${tool.name}.hostedDescription`, 'kit', 'hosted');
    if (tool.asks !== undefined) {
      if (typeof tool.asks !== 'string' || !tool.asks.trim() || tool.asks.length > MAX_ASKS || /[.]$/.test(tool.asks.trim())) {
        fail(`${tool.name}.asks: what the user wants, at most ${MAX_ASKS} characters and without a final period`);
      }
      if (/^\s*(?:use it when|the user wants)\b/i.test(tool.asks)) fail(`${tool.name}.asks: the server writes "Use it when the user wants" itself`);
      texts(tool.asks, `${tool.name}.asks`, 'kit', 'local');
    }
    if (tool.makes !== undefined && !phrases(tool.makes)) {
      fail(`${tool.name}.makes is a list of short phrases, like "checks", without a final period`);
    }
    if (!sourced(tool)) fail(`${tool.name}.makesFrom says what the tool makes it from: ${sources}, beside makes`);
    if (tool.playbook !== undefined && !(typeof tool.playbook === 'string' && TOPIC_NAME.test(tool.playbook))) {
      fail(`${tool.name}.playbook names a topic, like launch-film`);
    }
    for (const field of ['next', 'hostedNext'] as const) {
      const lines = tool[field] as unknown;
      if (lines === undefined) continue;
      if (!lines || typeof lines !== 'object' || Array.isArray(lines)) fail(`${tool.name}.${field} is an object of states`);
      for (const [state, sentences] of Object.entries(lines as Record<string, unknown>)) {
        if (!(NEXT_STATES as readonly string[]).includes(state)) fail(`${tool.name}.${field}.${state}: the states are ${NEXT_STATES.join(', ')}`);
        if (state === 'done' && tool.check) fail(`${tool.name}.${field}.done: a check ends passed or check_failed`);
        if ((state === 'passed' || state === 'check_failed') && !tool.check) fail(`${tool.name}.${field}.${state}: only a check has ${state}`);
        if (!Array.isArray(sentences) || !sentences.length || !sentences.every(sentence => typeof sentence === 'string' && sentence.trim())) {
          fail(`${tool.name}.${field}.${state} is a list of sentences`);
        }
        for (const sentence of sentences as string[]) {
          texts(sentence, `${tool.name}.${field}.${state}`, 'next', field === 'hostedNext' ? 'hosted' : undefined);
          if (field === 'next' && /\{limit:/.test(sentence)) fail(`${tool.name}.next.${state}: a limit is for hostedNext`);
          for (const [, param] of sentence.matchAll(/\{input:([^{}]*)\}/g)) {
            const type = tool.params[param!]?.type as ParamType;
            if (type === 'paths') fail(`${tool.name}.${field}.${state}: {input:${param}} is one file's path, and ${param} takes a list of files`);
            if (!ONE_FILE_TYPES.has(type)) fail(`${tool.name}.${field}.${state}: {input:${param}} names no parameter of ${tool.name} that takes a file`);
          }
        }
      }
    }
    // A file the call gives may stand in them as {<param>} or {<param>:name}: the words are then counted without it.
    const literal = (words: string) => words.replace(/\{[a-z][a-z0-9_]*(?::name)?\}/g, '');
    if (tool.refuses !== undefined && !(Array.isArray(tool.refuses) && tool.refuses.length
      && tool.refuses.every(words => typeof words === 'string' && literal(words).trim().length >= 8))) {
      fail(`${tool.name}.refuses lists words of the kit's refusals, at least 8 characters each, like "holds no earlier brand kit"`);
    }
    // An entry that names a list's files is tried with each of them (refusalWords), and one that named two lists with each pair.
    for (const words of tool.refuses ?? []) {
      const lists = new Set([...words.matchAll(/\{([a-z][a-z0-9_]*)(?::name)?\}/g)].map(match => match[1]!)
        .filter(param => Object.hasOwn(tool.params, param) && tool.params[param]!.type === 'paths'));
      if (lists.size > 1) fail(`${tool.name}.refuses: ${JSON.stringify(words)} names the files of two lists; write one list's alone`);
    }
    for (const words of tool.refuses ?? []) {
      for (const [whole, name] of words.matchAll(/\{([^{}:]*)(?::[^{}]*)?\}/g)) {
        const type = tool.params[name!]?.type;
        if (!/^\{[a-z][a-z0-9_]*(?::name)?\}$/.test(whole) || !FILE_TYPES.has(type as ParamType)) {
          fail(`${tool.name}.refuses: ${whole} is no file the call gives; write {<param>} for a file parameter's path as the kit gets it, or {<param>:name} for its name`);
        }
      }
    }
    if (tool.usesUnless !== undefined && !(tool.uses && Array.isArray(tool.usesUnless) && tool.usesUnless.length
      && tool.usesUnless.every(param => typeof param === 'string' && Object.hasOwn(tool.params, param) && FILE_TYPES.has(tool.params[param]!.type)))) {
      fail(`${tool.name}.usesUnless names parameters of ${tool.name} that take a file, given which the kit runs none of the kits in uses`);
    }
    if (tool.needs !== undefined && !(Array.isArray(tool.needs) && tool.needs.every(need => typeof need === 'string' && (definition.needs ?? []).includes(need)))) {
      fail(`${tool.name}.needs lists the programs the tool runs, some of its kit's needs (${(definition.needs ?? []).join(', ') || 'none'})`);
    }
    if (tool.out?.runFiles !== undefined && !(Array.isArray(tool.out.runFiles) && tool.out.runFiles.length
      && tool.out.runFiles.every(file => typeof file === 'string' && staysInside(file) && !/[\\/]/.test(file)))) {
      fail(`${tool.name}: out.runFiles names the files a run writes in its folder, like demo.mp4`);
    }
    if (tool.out?.readsBeside !== undefined && (typeof tool.out.readsBeside !== 'boolean' || !tool.out.flag)) {
      fail(`${tool.name}: out.readsBeside is true or false, for a tool whose folder the agent gives with out.flag`);
    }
    if (tool.out?.ownOnly !== undefined && (typeof tool.out.ownOnly !== 'boolean' || !tool.out.flag)) {
      fail(`${tool.name}: out.ownOnly is true or false, for a tool whose folder the agent gives with out.flag`);
    }
    if (tool.out?.free !== undefined) {
      const { free } = tool.out;
      if (typeof free !== 'boolean' && free !== 'own') fail(`${tool.name}: out.free is true, false or "own"`);
      if (free && (!tool.out.flag || tool.out.ownOnly || tool.out.runsOf !== undefined || tool.out.runFiles !== undefined || tool.out.replaces !== undefined
        || tool.out.otherwise !== undefined)) {
        fail(`${tool.name}: out.free is for a tool whose folder the agent gives with out.flag and whose runs get a folder each, so it goes with no ownOnly, runsOf, runFiles, replaces or otherwise`);
      }
      if (free === true && tool.destructive) fail(`${tool.name}: out.free true is for a kit that replaces nothing, as it saves only in a new or an empty folder, so the tool is not destructive`);
      if (free === 'own' && !tool.destructive) fail(`${tool.name}: out.free "own" is for a kit that replaces an earlier run of its own in the folder it is given, so the tool is destructive`);
    }
    // A folder's name comes from one file, never from a list of them.
    for (const key of ['name', 'otherwise'] as const) {
      for (const [whole, , name] of (typeof tool.out?.[key] === 'string' ? tool.out[key] : '').matchAll(/\{(?:(dir|stem):)?(\w+)\}/g)) {
        if (Object.hasOwn(tool.params, name!) && tool.params[name!]!.type === 'paths') fail(`${tool.name}: out.${key} uses ${whole}, and ${name} takes a list of files, which names no one folder`);
      }
    }
    // {host} may be empty, as for https://www., or one or two dots, as for https://./ and https://../: a folder name of {host} and
    // dots alone could then name the folder it is in, the one above it, or a folder at the root when it comes first.
    for (const key of ['name', 'otherwise'] as const) {
      const template = tool.out?.[key];
      if (typeof template !== 'string') continue;
      if (template.split(/[\\/]/).some(part => part.includes('{host}') && !/[^.]/.test(part.replace(/\{(?:(?:dir|stem):)?\w+\}/g, '')))) {
        fail(`${tool.name}: a folder name in out.${key} that holds {host} holds a character other than a dot beside its placeholders, like easybrandkit-{host}, as {host} is empty for https://www. and two dots for https://../`);
      }
    }
    // A folder holds the runs of one file: a required parameter that is always a file, never a text or an address, and only
    // for a tool that makes a run, since out_dir's description of a check says nothing of the runs a folder holds.
    const runsOf = typeof tool.out?.runsOf === 'string' && Object.hasOwn(tool.params, tool.out.runsOf) ? tool.params[tool.out.runsOf]! : undefined;
    if (tool.out?.runsOf !== undefined && (!runsOf || !runsOf.required || runsOf.type !== 'path' || !tool.out.flag || tool.out.ownOnly || tool.check)) {
      fail(`${tool.name}: out.runsOf names the parameter whose file the folder's runs are of, like video, a required path, for a tool whose folder the agent gives with out.flag, that is not ownOnly and is no check`);
    }
    // Its times are read as text (args.ts partOfName), and a run of the whole file gives neither.
    const sides = Array.isArray(tool.out?.part) ? new Set(tool.out.part).size : 0;
    if (tool.out?.part !== undefined && !(sides && sides === tool.out.part.length && (runsOf ? sides === 2 : sides === 1 && tool.out.flag)
      && tool.out.part.every(name => typeof name === 'string' && Object.hasOwn(tool.params, name) && tool.params[name]!.type === 'string' && !tool.params[name]!.required))) {
      fail(`${tool.name}: out.part names two parameters, like from and to, strings that are not required, for a tool whose folder holds the runs of one file (out.runsOf), or one such, like words_from, for a tool with out.flag and no out.runsOf`);
    }
    const planOf = typeof tool.out?.partOf === 'string' && Object.hasOwn(tool.params, tool.out.partOf) ? tool.params[tool.out.partOf]! : undefined;
    if (tool.out?.partOf !== undefined && (!planOf || planOf.type !== 'path' || planOf.required || sides !== 2)) {
      fail(`${tool.name}: out.partOf names the parameter that takes a plan of a part, like crop, a path that is not required, beside out.part and its two parameters`);
    }
    if (tool.writes !== undefined && !(Array.isArray(tool.writes) && tool.writes.every(file => typeof file === 'string' && staysInside(file)))) {
      fail(`${tool.name}.writes lists the files it writes in its folder, like card.png or logo-*.png`);
    }
    if (tool.pictures !== undefined) validatePictures(tool, fail);
    checkShown(tool, fail);
    if (tool.siteLines !== undefined && !(Array.isArray(tool.siteLines) && tool.siteLines.length
      && tool.siteLines.every(start => typeof start === 'string' && start.trim().length >= 4 && !start.includes('\n')))) {
      fail(`${tool.name}.siteLines lists the starts of the summary's lines that quote the website, like "Saved the "`);
    }
    if (tool.keepsWords !== undefined && typeof tool.keepsWords !== 'boolean') fail(`${tool.name}.keepsWords is true or false`);
    if (tool.docs !== undefined) {
      if (!Array.isArray(tool.docs)) fail(`${tool.name}.docs is a list`);
      const seen = new Set<string>();
      for (const entry of tool.docs) {
        const file = docFile(entry);
        if (file === undefined || !staysInside(file)) fail(`${tool.name}.docs: each entry is a file in the tool's folder, or { "file", "site", "until" }`);
        if (typeof entry === 'object' && entry.site !== undefined && typeof entry.site !== 'boolean') fail(`${tool.name}.docs: site is true or false`);
        if (typeof entry === 'object' && entry.until !== undefined && !(typeof entry.until === 'string' && /^\S(?:.*\S)?$/.test(entry.until))) {
          fail(`${tool.name}.docs: until is one line of the file, with no white space around it`);
        }
        if (seen.has(file!)) fail(`${tool.name}.docs names ${file} twice`);
        seen.add(file!);
      }
    }
    for (const [name, param] of Object.entries(tool.params)) {
      if (!NAME.test(name) || RESERVED_PARAMS.has(name)) fail(`${tool.name}: "${name}" cannot be a parameter name`);
      if (!PARAM_TYPES.has(param.type)) fail(`${tool.name}.${name}: unknown type "${param.type}"`);
      texts(param.description, `${tool.name}.${name}.description`, 'kit', 'local');
      texts(param.hostedDescription, `${tool.name}.${name}.hostedDescription`, 'kit', 'hosted');
      if (param.where !== undefined) {
        if (param.where !== 'local') fail(`${tool.name}.${name}: where is "local", for a parameter a hosted server leaves out`);
        if (param.required || placed(tool, name)) fail(`${tool.name}.${name}: a local parameter cannot be required`);
      }
      if (param.hostedDefault !== undefined) {
        if (param.required) fail(`${tool.name}.${name}: hostedDefault is for a parameter a call may leave out on a hosted server`);
        if (!takesValue(param, param.hostedDefault)) {
          fail(`${tool.name}.${name}: hostedDefault is a value the parameter takes as it is: a number inside its min and max, a boolean, one of its values or, for a string parameter, a text; a parameter that takes a file, an address or a list has none`);
        }
      }
      if (param.type === 'enum' && !param.values?.length) fail(`${tool.name}.${name}: an enum needs values`);
      if (param.flag !== undefined && !/^--?[a-z]/.test(param.flag)) fail(`${tool.name}.${name}: bad flag "${param.flag}"`);
      if (param.hostedDescription !== undefined && !param.hostedDescription) fail(`${tool.name}.${name}: an empty hostedDescription`);
      if (param.type === 'text_or_path') {
        if (!param.pattern) fail(`${tool.name}.${name}: text_or_path needs the pattern of its text`);
        if (!isPattern(param.pattern)) fail(`${tool.name}.${name}: the pattern is not a regular expression`);
        numbered(`${tool.name}.${name}`, 'pattern', param.pattern!);
        runsEach(`${tool.name}.${name}`, 'pattern', param.pattern!);
      } else if (param.pattern !== undefined) {
        fail(`${tool.name}.${name}: only text_or_path takes a pattern`);
      }
      if (param.readsFirst !== undefined) {
        if (param.type !== 'text_or_path') fail(`${tool.name}.${name}: only text_or_path takes readsFirst`);
        if (param.readsFirst !== 'file' && param.readsFirst !== 'anything') {
          fail(`${tool.name}.${name}: readsFirst is "file" or "anything", what the kit reads by a text's name in the folder kits run in`);
        }
      }
      if ((param.readsFirstPattern !== undefined || param.readsFirstTrimmed !== undefined) && param.readsFirst === undefined) {
        fail(`${tool.name}.${name}: readsFirstPattern and readsFirstTrimmed say which texts the kit reads by their names, so they go with readsFirst`);
      }
      if (param.readsFirstPattern !== undefined) {
        if (!isPattern(param.readsFirstPattern)) fail(`${tool.name}.${name}: the readsFirstPattern is not a regular expression`);
        runsEach(`${tool.name}.${name}`, 'readsFirstPattern', param.readsFirstPattern);
      }
      if (param.readsFirstTrimmed !== undefined && typeof param.readsFirstTrimmed !== 'boolean') {
        fail(`${tool.name}.${name}: readsFirstTrimmed is true or false`);
      }
      if (param.fileEnding !== undefined) {
        if (param.type !== 'text_or_path') fail(`${tool.name}.${name}: only text_or_path takes fileEnding`);
        if (typeof param.fileEnding !== 'string' || !/^\.[A-Za-z0-9]+$/.test(param.fileEnding)) {
          fail(`${tool.name}.${name}: fileEnding is a dot and then letters A to Z or digits 0 to 9, like .json, the ending of the only names the kit takes a file by`);
        }
      }
      if (param.filePattern !== undefined) {
        if (param.type !== 'url_or_path') fail(`${tool.name}.${name}: only url_or_path takes a filePattern`);
        if (!isPattern(param.filePattern)) fail(`${tool.name}.${name}: the filePattern is not a regular expression`);
        // A hosted server's schema holds the filePattern twice in one regular expression (hostedAddressOrFile), where Node 22
        // refuses a group's name given twice, so a kit file that names one fails here in every Node.
        if (namesAGroup(param.filePattern)) {
          fail(`${tool.name}.${name}: the filePattern may name no group, as the regular expression a hosted server reads the value with holds the filePattern twice, and Node 22 takes a group's name only once in a regular expression`);
        }
        numbered(`${tool.name}.${name}`, 'filePattern', param.filePattern);
        runsEach(`${tool.name}.${name}`, 'filePattern', param.filePattern);
      }
      if (param.reads !== undefined) {
        if (!FILE_TYPES.has(param.type)) fail(`${tool.name}.${name}: only a parameter that takes a file reads files it names`);
        if (!(Array.isArray(param.reads) && param.reads.length && param.reads.every(place => typeof place === 'string' && LISTED.test(place)))) {
          fail(`${tool.name}.${name}: reads lists places in the file, like brand or clips.image`);
        }
      }
      if ([param.readsMost, param.readsOne, param.readsName, param.readsNameTrimmed, param.readsBom].some(field => field !== undefined) && param.reads === undefined) {
        fail(`${tool.name}.${name}: readsMost, readsOne, readsName, readsNameTrimmed and readsBom say how the kit reads a file that names others, so they go with reads`);
      }
      if (param.readsBom !== undefined && typeof param.readsBom !== 'boolean') fail(`${tool.name}.${name}: readsBom is true or false`);
      const placesOf = (list: unknown, of: string[] | undefined) => Array.isArray(list) && list.length > 0 && new Set(list).size === list.length
        && list.every(place => typeof place === 'string' && Boolean(of?.includes(place)));
      if (param.readsName !== undefined && !placesOf(param.readsName, param.reads)) {
        fail(`${tool.name}.${name}: readsName lists places of reads, each once, whose value the kit takes only by its base name next to the file, like ["video.file"]`);
      }
      if (param.readsNameTrimmed !== undefined && !placesOf(param.readsNameTrimmed, param.readsName)) {
        fail(`${tool.name}.${name}: readsNameTrimmed lists places of readsName, each once, whose value the kit trims first`);
      }
      if (param.readsOne !== undefined && typeof param.readsOne !== 'boolean') fail(`${tool.name}.${name}: readsOne is true or false`);
      if (param.readsMost !== undefined) {
        if (!(Number.isInteger(param.readsMost) && param.readsMost % MIB === 0 && param.readsMost >= MIB && param.readsMost <= MOST_READS_BYTES)) {
          fail(`${tool.name}.${name}: readsMost is the largest file the kit reads there, in bytes, a whole number of MiB from 1 to ${MOST_READS_BYTES / MIB}, like ${MOST_READS_BYTES}`);
        }
        if (param.readsMost > MIB && param.readsOne !== true) {
          fail(`${tool.name}.${name}: readsMost above 1 MiB goes with readsOne true, as a larger file read through its lists could name a million files, each looked at before the kit starts`);
        }
      }
      if (param.inFolder !== undefined) {
        if (param.type !== 'path' && param.type !== 'paths' && param.type !== 'url_or_path') fail(`${tool.name}.${name}: only a parameter that takes a folder reads files in one`);
        if (!(Array.isArray(param.inFolder) && param.inFolder.length && param.inFolder.every(file => typeof file === 'string' && staysInside(file)))) {
          fail(`${tool.name}.${name}: inFolder lists the files the kit reads in a folder given, each a path inside it, like brand.json`);
        }
      }
      if (param.beside !== undefined) {
        if (!FILE_TYPES.has(param.type)) fail(`${tool.name}.${name}: only a parameter that takes a file reads files beside it`);
        if (!(Array.isArray(param.beside) && param.beside.length && param.beside.every(entry => besideEntry(entry, param.reads)))) {
          fail(`${tool.name}.${name}: beside lists the files the kit reads next to a file, each an object with a name that stays in its folder, and at most an end, a regular expression, with endOnly true or false, and an of, a place of reads, and regularOnly true or false, like { "name": "steps.json" }, or ../ and a name with folder, the name of the folder it is next to, like { "name": "../cues.json", "folder": "music" }`);
        }
        for (const { end } of param.beside) {
          if (end !== undefined) runsEach(`${tool.name}.${name}`, 'end', end);
        }
      }
      if ((param.min !== undefined || param.max !== undefined) && param.type !== 'integer' && param.type !== 'number') {
        fail(`${tool.name}.${name}: only numbers take min and max`);
      }
      if (param.min !== undefined && param.max !== undefined && param.min > param.max) fail(`${tool.name}.${name}: min is above max`);
      if (param.most !== undefined) {
        if (!TEXT_TYPES.has(param.type)) fail(`${tool.name}.${name}: only a text, a list or a repeat takes most`);
        if (!(Number.isInteger(param.most) && param.most >= 1 && param.most <= MOST_TEXT_BYTES)) {
          fail(`${tool.name}.${name}: most is the most bytes of UTF-8 the kit takes of the value, a whole number from 1 to ${MOST_TEXT_BYTES}, like 8192`);
        }
      }
      if (param.mostUnits !== undefined) {
        if (param.type !== 'string') fail(`${tool.name}.${name}: only a string takes mostUnits`);
        if (param.most !== undefined) fail(`${tool.name}.${name}: mostUnits goes in place of most, for a kit that counts the value in UTF-16 code units`);
        if (!(Number.isInteger(param.mostUnits) && param.mostUnits >= 1 && param.mostUnits <= MOST_TEXT_BYTES)) {
          fail(`${tool.name}.${name}: mostUnits is the most UTF-16 code units the kit takes of the value, a whole number from 1 to ${MOST_TEXT_BYTES}, like 100`);
        }
      }
      if (param.mostUnitsUnquoted !== undefined && (typeof param.mostUnitsUnquoted !== 'boolean' || param.mostUnits === undefined)) {
        fail(`${tool.name}.${name}: mostUnitsUnquoted is true or false, with mostUnits`);
      }
      if (param.mostInFull !== undefined && (typeof param.mostInFull !== 'boolean' || param.most === undefined || (param.type !== 'url' && param.type !== 'url_or_path'))) {
        fail(`${tool.name}.${name}: mostInFull is true or false, with most, for a url or a url_or_path`);
      }
      if (param.mostItems !== undefined) {
        if (!takesItems(param)) fail(`${tool.name}.${name}: only a list, a repeat or a paths takes mostItems`);
        if (!(Number.isInteger(param.mostItems) && param.mostItems >= 1 && param.mostItems <= MOST_ITEMS)) {
          fail(`${tool.name}.${name}: mostItems is the most items the kit takes, a whole number from 1 to ${MOST_ITEMS}`);
        }
      }
      const used = placed(tool, name);
      if (param.type === 'paths') {
        if (!params) fail(`${tool.name}.${name}: a paths is for a kit whose input is params, which gets the files as a list, as a comma in a file's name would break a joined one`);
        if (!param.flag || used) fail(`${tool.name}.${name}: a paths needs a flag and has no place in stdin, as the kit gets it as a list of files under the member its flag names`);
        if (param.mostItems === undefined) fail(`${tool.name}.${name}: a paths needs mostItems, the most files the kit takes there`);
      }
      if (param.hostedFolder !== undefined && (typeof param.hostedFolder !== 'boolean' || param.type !== 'paths')) {
        fail(`${tool.name}.${name}: hostedFolder is true or false, for a paths whose files name others the kit reads`);
      }
      // Left out, a file of an earlier job came alone and the kit ran without the others, with no word on it.
      if (param.type === 'paths' && param.hostedFolder === undefined && (param.reads !== undefined || param.beside !== undefined || param.inFolder !== undefined)) {
        fail(`${tool.name}.${name}: a paths with reads, beside or inFolder says hostedFolder: true where a file of an earlier job is to bring that job's whole folder, as the kit reads others beside it, or false where it is enough alone`);
      }
      if ((param.type === 'list' || param.type === 'repeat') && !param.flag) {
        fail(`${tool.name}.${name}: a ${param.type} needs a flag, as the kit gets ${param.type === 'list' ? 'its items joined by commas after it' : 'it once for each item'}`);
      }
      if (!param.flag && !used) fail(`${tool.name}.${name}: needs a flag or a place in ${params ? 'stdin' : 'args'}`);
      if (used && !param.required) fail(`${tool.name}.${name}: a positional parameter must be required`);
    }
    for (const arg of placedTexts(tool)) {
      const match = /^\{(\w+)\}$/.exec(arg);
      if (match && !Object.hasOwn(tool.params, match[1]!)) fail(`${tool.name}: ${params ? 'stdin uses' : 'args use'} {${match[1]}}, which is not a parameter`);
    }
    if (tool.report !== undefined) {
      if (!tool.check) fail(`${tool.name}: only a check has a report`);
      if (tool.report !== 'stdout' && (!tool.out || !staysInside(tool.report))) {
        fail(`${tool.name}: report is "stdout" or a file in the tool's folder`);
      }
    }
    for (const [folder, kind] of Object.entries(tool.out?.replaces ?? {})) {
      const where = `${tool.name}: replaces.${folder}`;
      if (!tool.out?.flag) fail(`${tool.name}: replaces needs out.flag`);
      if (!kind || typeof kind !== 'object' || typeof kind.marker !== 'string') fail(`${where} needs a marker, the file such a folder holds`);
      if (kind.files !== undefined && !Array.isArray(kind.files)) fail(`${where}: files is a list`);
      if (![folder, kind.marker, ...(kind.files ?? [])].every(name => typeof name === 'string' && staysInside(name))) {
        fail(`${where}: it names folders and files inside the tool's folder`);
      }
      if (kind.version !== undefined && typeof kind.version !== 'number') fail(`${where}: version is a number`);
      if (kind.markerMost !== undefined) {
        if (!(Number.isInteger(kind.markerMost) && kind.markerMost % MIB === 0 && kind.markerMost >= MIB && kind.markerMost <= MOST_READS_BYTES)) {
          fail(`${where}: markerMost is the largest marker the kit reads, in bytes, a whole number of MiB from 1 to ${MOST_READS_BYTES / MIB}, like ${MOST_READS_BYTES}`);
        }
        if (kind.version === undefined && !kind.lists?.length) fail(`${where}: markerMost says how much of the marker makersmcp reads for its version and its lists, so it goes with version or lists`);
      }
      if (kind.lists !== undefined && !(Array.isArray(kind.lists) && kind.lists.every(entry => typeof entry === 'string' && MARKED.test(entry)))) {
        fail(`${where}: lists are places in the marker, like logos[].file`);
      }
      if (kind.from !== undefined && tool.params[kind.from]?.type !== 'path') fail(`${where}: from names a path parameter`);
      if (kind.addresses !== undefined) {
        const { pattern, about } = (kind.addresses ?? {}) as Partial<ReplacedFor>;
        if (!isPattern(pattern) || typeof about !== 'string' || !about) {
          fail(`${where}: addresses are a pattern, a regular expression, and about, what they are in words`);
        }
        runsEach(where, 'addresses', pattern!);
        if (!Object.values(tool.params).some(param => param.type === 'url' || param.type === 'url_or_path')) {
          fail(`${where}: addresses need a parameter that takes an address`);
        }
      }
      if (kind.names !== undefined) {
        if (!isPattern(kind.names)) fail(`${where}: names is a regular expression`);
        runsEach(where, 'names', kind.names);
        // Only a kit that makes the folder again where it is, for the other addresses, replaces files by their names.
        if (kind.addresses === undefined) fail(`${where}: names need addresses`);
      }
    }
    if (tool.out?.most !== undefined && !(Number.isInteger(tool.out.most) && tool.out.most >= 1 && tool.out.most <= MOST_TEXT_BYTES && tool.out.flag)) {
      fail(`${tool.name}: out.most is the most bytes of UTF-8 the kit takes in the path of the folder it is handed, a whole number from 1 to ${MOST_TEXT_BYTES}, like 3553, for a tool whose folder the agent gives with out.flag`);
    }
  }
}

/**
 * Finds a kit's package: the path given for it in kitPaths when there is one
 * (a checkout, for development; a leading ~ is the home folder), else the package
 * installed next to makersmcp, which has every kit in kits/ in its dependencies.
 * The folders in a reason and the version, which check_setup and the tools' texts show,
 * are written as shownPath writes a path: a client's settings, a project's MCP config
 * and the checkout's package.json give them, not a call.
 */
export function resolveKit(
  definition: KitDefinition,
  kitPaths: Record<string, string> = {},
): InstalledKit | MissingKit {
  let dir: string;
  const given = kitPaths[definition.kit];
  if (given) {
    // A client's JSON settings and MAKERSMCP_KIT_PATHS reach makersmcp without a shell to read ~.
    dir = path.resolve(expandHome(given));
    if (!existsSync(path.join(dir, 'package.json'))) {
      return { definition, reason: `no package.json in ${shownPath(dir)}` };
    }
  } else {
    try {
      const require = createRequire(import.meta.url);
      dir = path.dirname(require.resolve(`${definition.package}/package.json`));
    } catch {
      return { definition, reason: `the ${definition.package} package is not installed` };
    }
  }

  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
    version?: string;
    bin?: string | Record<string, string>;
  };
  const bin = typeof pkg.bin === 'string'
    ? pkg.bin
    : pkg.bin?.[definition.bin ?? definition.package] ?? Object.values(pkg.bin ?? {})[0];
  if (!bin) return { definition, reason: `${definition.package} has no bin to run` };
  const script = path.join(dir, bin);
  if (!existsSync(script)) return { definition, reason: `${shownPath(script)} is missing` };
  const version = pkg.version;
  if (definition.input === 'params') {
    // An empty kit path names no folder, so the kit that comes with makersmcp is the one run, and the words say so.
    const older = olderThanParams(definition, version, dir, Boolean(given));
    if (older !== undefined) return { definition, reason: older };
  }
  return { definition, dir, script, version: shownPath(String(version ?? '?')) };
}

/**
 * Why a kit whose input is params, installed in `dir` at `version` as its package.json gives it, cannot take its call, or nothing
 * when it can: a version older than the kit file's paramsSince, as semver orders them, a release's prerelease before the release,
 * or one makersmcp cannot read. Such a kit would refuse --params - in its usage, and makersmcp never hands it the call on a command
 * line instead, so it does not run it, and check_setup says why: the kit, its folder and its version, and the version it needs.
 * `given` is whether a kit path names that folder, as a checkout of the kit, which is then the one to change.
 */
function olderThanParams(definition: KitDefinition, version: unknown, dir: string, given: boolean): string | undefined {
  const since = definition.paramsSince!;
  const found = typeof version === 'string' ? PACKAGE_VERSION.exec(version) : null;
  if (found) {
    const [, ...parts] = found;
    const needed = since.split('.').map(Number);
    const order = [0, 1, 2].map(i => Math.sign(Number(parts[i]) - needed[i]!)).find(sign => sign !== 0) ?? (parts[3] === undefined ? 0 : -1);
    if (order >= 0) return undefined;
  }
  const kit = definition.kit;
  const how = 'its call as one JSON object on its stdin (--params -), the only way makersmcp hands it one';
  const fix = given
    ? `use ${kit} ${since} or later in that folder, or leave ${kit} out of the kit paths to run the one that comes with makersmcp`
    : `install makersmcp again, which comes with a newer ${kit}`;
  if (found) return `${kit} ${shownPath(version as string)} in ${shownPath(dir)} is older than ${since}, the first ${kit} that takes ${how}: ${fix}`;
  const said = version === undefined
    ? 'no version'
    : typeof version === 'string'
      ? `its version as ${shownPath(JSON.stringify(version.length > 60 ? `${version.slice(0, 60)}...` : version))}`
      : 'a version that is no text';
  return `${kit} in ${shownPath(dir)} gives ${said}, so makersmcp cannot tell whether it takes ${how}, as ${kit} does since ${since}: ${fix}`;
}

export function isInstalled(kit: InstalledKit | MissingKit): kit is InstalledKit {
  return 'script' in kit;
}
