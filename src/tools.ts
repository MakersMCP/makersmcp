import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { ADDRESS_WANTED, ArgumentError, blankOutDir, longerThanMost, MOST_VALUE_BYTES, outDirFolders, paddedOutDir, pastBoundWords, pastInFull, textPattern, tooLongValue, unitsOf, unprintablePath, unreadAddress } from './args.js';
import { NotStartedError, type AvailableKit, type JobView, type KitBackend } from './backend.js';
import { BOUND_ISSUE, strictInput } from './input.js';
import { ADDRESS, HOSTED_FILE_SOURCE, hostedAddressOrFile, hostedText } from './patterns.js';
import { MOST_ITEMS, takesItems, type ParamDefinition, type ToolDefinition } from './kits.js';
import { LOGIN_KITS, LOGIN_SETTING } from './logins.js';
import { PLAYBOOK_TOOL, textKey } from './playbooks.js';
import { codeSpan, shownPath, spanText } from './quoted.js';
import { callKey, type CallOutcome, type RepeatTiming, type StartLedger, type StartOutcome, type StartRecord } from './repeats.js';
import { checkNextLines, continuedResult, errorResult, jobResult, jobsResult, stateOf, type ResultContext } from './results.js';
import { BASE_DIR_IN_WORDS, fillText, flagWords, inWords, templateInWords, TextError, WAIT_SECONDS, withoutUnlisted, type TextContext } from './texts.js';

/** A kit tool this server lists, with the kit it is of. */
export interface RegisteredKitTool {
  kit: AvailableKit;
  tool: ToolDefinition;
}

export interface ToolContext {
  version: string;
  backend: KitBackend;
  /** A local backend's folder, for the out_dir description. */
  baseDir?: string;
  /** The kits this server turned on. */
  enabled: Set<string>;
  /** What the placeholders in the kits' texts are filled from. */
  text: TextContext;
  /** The playbook topics this server offers, which the descriptions and the Next lines may point to. */
  topics: Set<string>;
  /** The kit tools registered so far, by name, for the results of wait_for_job and cancel_job. */
  tools: Map<string, RegisteredKitTool>;
  /** The starts of kit tool calls an identical call may continue, and for how long. */
  ledger: StartLedger;
  repeatTiming: RepeatTiming;
  /** Whether an answer shows pictures now (MakersMcpOptions.pictures): the app's name is known once it has connected. */
  pictures: () => boolean;
}

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;

function waitSeconds(context: ToolContext): z.ZodType {
  const limit = context.text.limits?.maxWaitSeconds;
  const words = context.backend.where === 'local'
    ? 'Some clients end a call after 60 or 240 seconds; 45 is safe in all of them.'
    : limit !== undefined
      ? `Each call waits at most ${limit} seconds here, whatever this asks.`
      : 'A call here may come back sooner, with the job_id to wait on.';
  return z.number().int().min(WAIT_SECONDS.min).max(WAIT_SECONDS.max).default(WAIT_SECONDS.default)
    .describe(`How long to wait for the result, counted from the start of the call, before returning a job_id to wait on. ${words}`);
}

/** The parameter types that take a link to a file on a hosted server. */
const LINKED = new Set(['path', 'url_or_path', 'text_or_path']);
/** A value that is a file on a hosted server as a whole (HOSTED_FILE_SOURCE), its scheme in any letter case. */
const HOSTED_FILE = new RegExp(`^${HOSTED_FILE_SOURCE}$`);
const HOSTED_FILE_HELP = ' Give an https link to the file, or job:<job_id>/<path> for a file an earlier job saved, until the time its result gave.';
const HOSTED_FILES_HELP = ' Give each file as an https link to it, or as job:<job_id>/<path> for one an earlier job saved, until the time its result gave.';
const HOSTED_TEXT_OR_FILE_HELP = ' For a file, give an https link to it, or job:<job_id>/<path> for a file an earlier job saved, until the time its result gave.';
const HOSTED_ADDRESS_OR_FILE_HELP = ' A link is read as the address, so give a file as job:<job_id>/<path>, for one an earlier job saved, until the time its result gave.';

/**
 * Hosted, a string a kit's pattern reads in zod, before the handler's tooLongValue: a value of more than MOST_VALUE_BYTES
 * bytes of UTF-8 ends the check before the pattern reads it, as the cuts pattern ran V8's stack out on a text of about 3
 * million characters in Node 22.22.1 and 24.22.1, and strictInput tells it in tooLongWords' words. The max, which zod
 * counts in code points, gives the bound in the listed schema; the refine counts bytes as tooLongValue does, so a text of
 * fewer code points that holds more bytes ends it too.
 */
function cappedString(): z.ZodString {
  return z.string().max(MOST_VALUE_BYTES, { abort: true }).refine(value => !longerThanMost(value), { abort: true });
}

/**
 * Whether a parameter the kit reads as text also takes a number, written as text before the
 * job starts: a string, a text_or_path whose text can be a number (cuts), and an enum whose
 * values are all digits (meter). So length 29.333 and meter 4 work, and the kit and a hosted
 * service still see the text they check.
 */
export function takesNumber(param: ParamDefinition): boolean {
  if (param.type === 'string') return true;
  if (param.type === 'text_or_path') return ['1', '1.5'].some(text => textPattern(param).test(text));
  if (param.type === 'enum') return Boolean(param.values?.length) && param.values!.every(value => /^\d+$/.test(value));
  return false;
}

/**
 * A kit text with its placeholders filled and without the sentences that name a tool the
 * server does not list, or an error that names where it is.
 */
function kitText(text: string, context: ToolContext, where: string): string {
  try {
    return withoutUnlisted(fillText(text, context.text, { kind: 'kit' }), context.text);
  } catch (error) {
    if (error instanceof TextError) throw new Error(`${where}: ${error.message}`);
    throw error;
  }
}

/**
 * A text held to the most bytes of UTF-8 the kit takes of it (ParamDefinition.most), so the schema says the kit's bound and a call
 * past it starts no job the kit would refuse: the max, which zod counts in code units, gives the bound in the listed schema, and
 * the refine counts bytes, as the kit does. Each ends the check, so no pattern after it reads a longer text.
 */
function inBound(text: z.ZodString, most: number | undefined): z.ZodString {
  if (most === undefined) return text;
  return text.max(most, { message: BOUND_ISSUE, abort: true }).refine(value => Buffer.byteLength(value, 'utf8') <= most, { message: BOUND_ISSUE, abort: true });
}

/**
 * A text held to the bounds of its parameter: its bytes (inBound), the address written in full where the kit holds that too
 * (mostInFull, pastInFull), and its UTF-16 code units where the kit counts those (mostUnits): as the call gives it, a max the
 * listed schema gives, and as the kit reads a name (mostUnitsUnquoted), a refine alone, as no schema says that count.
 */
function heldText(text: z.ZodString, param: ParamDefinition): z.ZodString {
  let schema = inBound(text, param.most);
  if (param.mostInFull && param.most !== undefined) {
    const most = param.most;
    schema = schema.refine(value => pastInFull(value, most) === undefined, { message: BOUND_ISSUE, abort: true });
  }
  if (param.mostUnits !== undefined) {
    const most = param.mostUnits;
    schema = param.mostUnitsUnquoted
      ? schema.refine(value => unitsOf(param, value) <= most, { message: BOUND_ISSUE, abort: true })
      : schema.max(most, { message: BOUND_ISSUE, abort: true });
  }
  return schema;
}

/** The most items a list, a repeat or a paths takes: its kit file's mostItems, or MOST_ITEMS for a kit whose input is params. */
function mostItemsOf(tool: ToolDefinition, param: ParamDefinition): number | undefined {
  return param.mostItems ?? (tool.stdin !== undefined ? MOST_ITEMS : undefined);
}

/** What an address on this machine says of a site's sign-in, before a call: a kit that opens one gets it from the user's setting (logins.ts). */
const LOGIN_HELP = ` The address of a site that asks for a user name and a password goes without them: the kit gets both from ${LOGIN_SETTING}, which the user sets in this server's entry.`;

/** `login` ends the description of a parameter that takes an address, where the kit opens it (LOGIN_HELP). */
function paramSchema(tool: ToolDefinition, name: string, param: ParamDefinition, context: ToolContext, login: string): z.ZodType {
  const hosted = context.backend.where === 'hosted';
  let schema: z.ZodType;
  // A hosted text of its own replaces the usual words about links.
  let description = kitText(hosted && param.hostedDescription ? param.hostedDescription : param.description, context, `${tool.name}.${name}`);
  const linkHelp = (help: string) => {
    if (!param.hostedDescription) description += help;
  };
  if (param.type === 'url' || param.type === 'url_or_path') description += login;
  const number = takesNumber(param);
  switch (param.type) {
    case 'url':
      schema = heldText(z.string(), param).regex(ADDRESS, ADDRESS_WANTED);
      break;
    case 'path':
    case 'url_or_path':
      if (hosted && param.type === 'url_or_path' && param.filePattern !== undefined) {
        schema = heldText(cappedString(), param).regex(
          hostedAddressOrFile(param.filePattern),
          'an https address, or job:<job_id>/<path> for a file an earlier job saved',
        );
        linkHelp(HOSTED_ADDRESS_OR_FILE_HELP);
      } else if (hosted) {
        schema = inBound(z.string(), param.most).regex(HOSTED_FILE, 'an https link, or job:<job_id>/<path>');
        linkHelp(HOSTED_FILE_HELP);
      } else {
        schema = heldText(z.string().min(1), param);
      }
      break;
    case 'text_or_path': {
      const message = hosted ? 'the text itself, an https link, or job:<job_id>/<path>' : 'the text itself, or a file';
      // The text as the kit takes it, or a file the service brings in. Never a path on its disk. A text of more than
      // MOST_VALUE_BYTES bytes of UTF-8 ends the check before the pattern reads it (cappedString), and strictInput tells one
      // on which the pattern runs V8's stack out in unreadWords' words.
      const text = hosted
        ? inBound(cappedString(), param.most).regex(hostedText(param.pattern!), message)
        : inBound(z.string().min(1), param.most);
      if (hosted) linkHelp(HOSTED_TEXT_OR_FILE_HELP);
      schema = number
        ? z.union([text, z.number().refine(value => textPattern(param).test(String(value)), message)], { error: message })
        : text;
      break;
    }
    case 'integer':
    case 'number': {
      let value = param.type === 'integer' ? z.number().int() : z.number();
      if (param.min !== undefined) value = value.min(param.min);
      if (param.max !== undefined) value = value.max(param.max);
      schema = value;
      break;
    }
    case 'boolean':
      schema = z.boolean();
      break;
    case 'enum': {
      const values = param.values as [string, ...string[]];
      schema = number
        ? z.union([z.enum(values), z.literal(values.map(Number))], { error: `one of ${values.map(value => `"${value}"`).join('|')}, or that number` })
        : z.enum(values);
      break;
    }
    case 'list': {
      const items = mostItemsOf(tool, param);
      const list = z.array(param.values ? z.enum(param.values as [string, ...string[]]) : z.string().min(1)).min(1);
      const counted = items === undefined ? list : list.max(items);
      const most = param.most;
      // As the kit counts a list: its items joined with commas.
      schema = most === undefined ? counted : counted.refine(value => value.reduce((sum, item) => sum + Buffer.byteLength(item, 'utf8') + 1, -1) <= most, BOUND_ISSUE);
      break;
    }
    case 'repeat': {
      const items = mostItemsOf(tool, param);
      const list = z.array(inBound(z.string().min(1), param.most)).min(1);
      schema = items === undefined ? list : list.max(items);
      break;
    }
    case 'paths': {
      // Each file as a path takes one, in the order given, and a file twice where the kit is to have it twice.
      const items = mostItemsOf(tool, param);
      const item = hosted ? z.string().regex(HOSTED_FILE, 'an https link, or job:<job_id>/<path>') : z.string().min(1);
      if (hosted) linkHelp(HOSTED_FILES_HELP);
      const list = z.array(item).min(1);
      schema = items === undefined ? list : list.max(items);
      break;
    }
    default:
      schema = number ? z.union([heldText(z.string().min(1), param), z.number()], { error: 'text, or a number' }) : heldText(z.string().min(1), param);
  }
  if (param.required) return schema.describe(description);
  // A hosted server gives the parameter its hosted default when a call leaves it out, and its
  // schema shows it, as wait_seconds' shows its own.
  if (hosted && param.hostedDefault !== undefined) return schema.default(param.hostedDefault).describe(description);
  return schema.describe(description).optional();
}

/**
 * Waits for a job, sending its progress lines when the client asked for progress: each as a code
 * span holds it, without the backticks (spanText), so white space a kit printed reaches the client
 * folded to one space, and each other control, format or tag character as its escape.
 */
function waitFor(context: ToolContext, id: string, seconds: number, extra: Extra): Promise<JobView | undefined> {
  const progressToken = extra._meta?.progressToken;
  const startedAt = Date.now();
  let sentAt = 0;
  const onLine = progressToken === undefined ? undefined : (line: string) => {
    if (Date.now() - sentAt < 1000) return;
    sentAt = Date.now();
    extra.sendNotification({
      method: 'notifications/progress',
      params: { progressToken, progress: (Date.now() - startedAt) / 1000, message: spanText(line) },
    }).catch(() => {
      // Progress is best effort and never stops the job.
    });
  };
  return context.backend.wait(id, seconds, { signal: extra.signal, onLine, ...(context.pictures() ? { pictures: true } : {}) });
}

/** A folder name template in words, like "the folder of source" for {dir:source}. */
function inPlainWords(template: string): string {
  return template
    .replace(/\{dir:(\w+)\}/g, 'the folder of $1')
    .replace(/\{stem:(\w+)\}/g, "$1's name")
    .replace(/\{host\}/g, "the site's host");
}

/**
 * out_dir's description: the plain case first (the folder it saves in by default, and that
 * a run replaces what an earlier one left there), then the rules for the folders a kit
 * makes again in it, like launch-film's brand/.
 */
function outDirHelp(tool: ToolDefinition, baseDir: string | undefined): string {
  const out = tool.out!;
  const parts: string[] = [];
  if (out.name.includes('{host}')) {
    parts.push("<host> is the site's host as a URL parser writes it, without www or the port and with a hyphen for each character other than a to z, 0 to 9, a dot or a hyphen");
  }
  for (const [, name] of out.name.matchAll(/\{stem:(\w+)\}/g)) parts.push(`<${name}-name> is the name of ${name} without its extension`);
  for (const [, name] of out.name.matchAll(/\{dir:(\w+)\}/g)) parts.push(`<${name}-folder> is the folder ${name} is in`);
  // makersmcp gives a run of such a kit the next free name (out.free), so without out_dir it replaces nothing.
  const next = out.free ? `, or ${templateInWords(out.name)}-2 and on where that is there` : '';
  let help = `Folder to save into, absolute or relative to ${baseDir === undefined ? BASE_DIR_IN_WORDS : shownPath(baseDir)}. Default: ${templateInWords(out.name)}${next}${parts.length ? `, where ${inWords(parts)}` : ''}.`;
  // A part of a video gets a folder of its own, named for it (out.part).
  if (out.part?.length === 1) help += ` With ${out.part[0]} that time follows, as in -12m30s.`;
  else if (out.part) help += ` With ${inWords(out.part, 'or')}${out.partOf ? `, or a ${out.partOf} planned for a part` : ''}, the part's times follow, as in -12m30s-13m15s.`;
  // The screenshot kit tells its screenshots and its demos apart, so the earlier run is this tool's.
  if (out.free === 'own') {
    help += ' A folder given must be new, empty or an earlier run of this tool, which the new one replaces once it has ended well.';
  } else if (out.free) {
    help += ' A folder given must be new or empty.';
  } else if (out.ownOnly) {
    // These kits put a run's files in place of the earlier run's once it has ended well, and take no other folder.
    help += ' A run replaces what an earlier run of this tool left there once it has ended well, and one that fails or is canceled leaves it as it was: give each version its own out_dir.'
      + ' The folder must be empty or hold an earlier run of this tool: any other folder stops it.';
  } else if (!tool.check) {
    // A check writes only its report; the other kits replace their earlier files once they have new ones.
    help += ' A run replaces the files an earlier run of this kit left there, so give each version its own out_dir.';
    // A kit whose folder holds the runs of one input, of any of its tools, like reframekit's of one video, takes no other folder.
    if (out.runsOf) {
      const of = [out.runsOf, ...(out.part ?? [])];
      help += ` The folder must be empty or hold an earlier run of this kit for the same ${inWords(of)}: any other folder stops it.`;
    }
  }
  if (out.otherwise) help += ` Given a file instead of an address, the kit saves in ${inPlainWords(out.otherwise)} and takes no other out_dir.`;
  for (const [name, kind] of Object.entries(out.replaces ?? {})) {
    // A kit that deletes the folder for some addresses only makes it again where it is for the others.
    const when = kind.addresses
      ? ` ${[kind.from ? `when given ${kind.from}` : '', `for ${kind.addresses.about}`].filter(Boolean).join(', or ')}`
      : '';
    help += ` The kit deletes the ${name}/ folder in it and makes it again${when}, so it does not start${when ? ' then' : ''} while that folder holds a file other than a kit's own that would be lost.`;
    if (kind.addresses && kind.names !== undefined) {
      help += ` Otherwise it makes the kit in ${name}/ again where it is, so it does not start while ${name}/ holds a file named like a kit's own, in any letter case, that its ${kind.marker} does not list.`;
    }
    if (kind.from) help += ` To use that ${name}/ folder where it is, give ${kind.from} as out_dir with /${name} added, written the same way.`;
  }
  return help;
}

/** The topic that says which request each tool the server lists fits, which every server offers. */
const STARTED_TOPIC = 'getting-started';

/**
 * A kit tool's description as the client gets it: when to use it in the user's words
 * (asks), what it makes (the kit file's description, or hostedDescription on a hosted
 * server), the topic that has the whole job, and last the kit, its version and where it runs.
 * A tool whose own topic the server does not offer, like analyze_music while fit_music is
 * held back, points to getting-started, which lists what it fits then.
 */
export function kitToolDescription(context: ToolContext, kit: AvailableKit, tool: ToolDefinition): string {
  const hosted = context.backend.where === 'hosted';
  const place = context.text.place;
  const parts: string[] = [];
  if (tool.asks) parts.push(`Use it when the user wants ${kitText(tool.asks, context, `${tool.name}.asks`)}.`);
  parts.push(kitText(hosted && tool.hostedDescription ? tool.hostedDescription : tool.description, context, tool.name));
  if (tool.playbook && context.topics.has(tool.playbook)) parts.push(`The ${tool.playbook} playbook (${PLAYBOOK_TOOL}) has the whole job.`);
  else if (tool.playbook && context.topics.has(STARTED_TOPIC)) parts.push(`The ${STARTED_TOPIC} playbook (${PLAYBOOK_TOOL}) says which requests it fits here.`);
  parts.push(`(${kit.definition.kit} ${kit.version}, ${place}.)`);
  return parts.join(' ');
}

/**
 * The tool with each parameter's description filled as the kits' texts are, or as it is where one
 * cannot be, for a refusal that quotes it (args.ts, buildCommand and unprintablePath). Filled
 * before a refusal puts a value beside it, so a value is never filled: a link or a path that
 * holds a placeholder's shape, like {place}, is quoted as the call gave it, and so is every word
 * of a service's own refusal, which no filling touches.
 */
function withFilledDescriptions(tool: ToolDefinition, context: ToolContext): ToolDefinition {
  const filled = (text: string) => {
    try {
      return fillText(text, context.text, { kind: 'kit', keepUnknown: true });
    } catch {
      return text;
    }
  };
  return { ...tool, params: Object.fromEntries(Object.entries(tool.params).map(([name, param]) => [name, { ...param, description: filled(param.description) }])) };
}

/** What a result needs to say what comes next, for a job of this tool, and whether it shows pictures. */
function resultContext(context: ToolContext, entry: RegisteredKitTool | undefined): ResultContext {
  return { text: context.text, topics: context.topics, listed: context.tools, pictures: context.pictures(), ...(entry ? { kit: entry.kit.definition, tool: entry.tool } : {}) };
}

/** What a kit tool is listed with that its texts and parameters make: its description, its input schema, and whether it takes out_dir. */
interface ListedParts {
  description: string;
  inputSchema: ReturnType<typeof strictInput>;
  outDir: boolean;
}

/**
 * The listed parts of each kit tool made so far in this process, by the tool and everything its
 * texts and schema are made from (listedKey). A hosted service builds a whole server for every
 * request, and making these took most of a build, some 14 ms of CPU for the 19 tools of 0.2's
 * kits against under 1 ms for the rest, so a server built again for the same state takes them
 * as they were made. Bounded as the playbooks' renderings are.
 */
const listedParts = new Map<string, ListedParts>();
const MAX_LISTED_PARTS = 2000;
// The part of the key that is the same for every tool of one server: its texts' state and the topics it offers.
const contextKeys = new WeakMap<ToolContext, string>();

/** The key of a tool's listed parts: the server's texts' state (textKey), the topics it offers, the backend's folder, the kit and its version, and the tool. */
function listedKey(context: ToolContext, kit: AvailableKit, tool: ToolDefinition): string {
  let shared = contextKeys.get(context);
  if (shared === undefined) {
    shared = JSON.stringify([textKey(context.text), [...context.topics].sort(), context.baseDir ?? null]);
    contextKeys.set(context, shared);
  }
  return JSON.stringify([shared, kit.definition.kit, kit.version, tool.name]);
}

/** A kit tool's listed parts, made once for each state its texts and schema are made from. */
function listedPartsOf(context: ToolContext, kit: AvailableKit, tool: ToolDefinition, entry: RegisteredKitTool): ListedParts {
  const key = listedKey(context, kit, tool);
  const known = listedParts.get(key);
  // The Next lines are checked for every server all the same, as a list of definitions changed in place keeps its key.
  if (known) {
    checkNextLines(tool, resultContext(context, entry));
    return known;
  }
  const hosted = context.backend.where === 'hosted';
  const shape: Record<string, z.ZodType> = {};
  for (const [name, param] of Object.entries(tool.params)) {
    // A local parameter, like keep, means nothing where each job's work files are swept away.
    if (hosted && param.where === 'local') continue;
    shape[name] = paramSchema(tool, name, param, context, !hosted && LOGIN_KITS.has(kit.definition.kit) ? LOGIN_HELP : '');
  }
  if (tool.out?.flag && !hosted) {
    shape['out_dir'] = z.string().min(1).optional().describe(outDirHelp(tool, context.baseDir));
  }
  shape['wait_seconds'] = waitSeconds(context);
  // Hosted, a call with an argument only a local server takes is told why it is not taken here.
  const hints: Record<string, string> = {};
  if (hosted) {
    hints['out_dir'] = 'Each job here saves in a folder of its own, so no tool here takes `out_dir`.';
    for (const [name, param] of Object.entries(tool.params)) {
      if (param.where !== 'local') continue;
      hints[name] = param.hostedDefault !== undefined
        ? `Every call here has \`${name}\` ${typeof param.hostedDefault === 'string' ? JSON.stringify(param.hostedDefault) : String(param.hostedDefault)}.`
        : `Only makersmcp on the user's own machine takes \`${name}\`.`;
    }
  }
  // A Next sentence that cannot be filled stops the server, as a description does.
  checkNextLines(tool, resultContext(context, entry));
  // The arguments that take an address here: a url, and hosted a link to a file too; and the
  // repeats, whose items, like take_screenshots' page, may be addresses on each side. hide's are
  // CSS selectors, and no selector is an address, so an item there that is one is held too.
  const addresses = Object.entries(tool.params)
    .filter(([name, param]) => Object.hasOwn(shape, name) && (param.type === 'url' || (hosted && LINKED.has(param.type))))
    .map(([name]) => name);
  const addressItems = Object.entries(tool.params).filter(([name, param]) => Object.hasOwn(shape, name) && param.type === 'repeat').map(([name]) => name);
  // The lists of files, an item of which is told by its place, as buildCommand tells it.
  const fileItems = Object.entries(tool.params).filter(([name, param]) => Object.hasOwn(shape, name) && param.type === 'paths').map(([name]) => name);
  const texts = Object.entries(tool.params).filter(([name, param]) => Object.hasOwn(shape, name) && param.type === 'text_or_path').map(([name]) => name);
  // Hosted, a url_or_path whose kit tells a file by the value itself reads it with the kit's filePattern in its schema.
  const addressOrFile = Object.entries(tool.params)
    .filter(([name, param]) => hosted && Object.hasOwn(shape, name) && param.type === 'url_or_path' && param.filePattern !== undefined)
    .map(([name]) => name);
  // The names the kit gives its options in its own reports, as the parameters of a run it suggests, each its flag without the two
  // dashes, like max-chars or no-trim: such a name is told the argument it stands for here, as a result writes the flag, and one
  // whose argument only a local server takes, or out where every job saves in a folder of its own, that argument's hint.
  const kitNames: Record<string, string> = {};
  const kitHinted: string[] = [];
  const words = flagWords(kit.definition, tool, context.backend.where);
  for (const [name, param] of [...Object.entries(tool.params), ['out_dir', { flag: tool.out?.flag } as Partial<ParamDefinition>] as const]) {
    if (!param.flag) continue;
    const member = param.flag.replace(/^-+/, '');
    if (member === name || Object.hasOwn(shape, member)) continue;
    if (Object.hasOwn(hints, name)) {
      hints[member] = hints[name]!;
      kitHinted.push(member);
    } else if (Object.hasOwn(shape, name) && words.has(param.flag)) kitNames[member] = words.get(param.flag)!.replace(/^(\w+)/, '`$1`');
  }
  // The members of the tool's stdin: one a parameter fills is that parameter, like pwa-check for manifest, and one the tool always
  // gives, like "command": "subtitles", is the tool itself.
  // One that is true and gives way to a parameter's value is that parameter, told above.
  const flagged = new Set(Object.values(tool.params).map(param => param.flag?.replace(/^-+/, '')));
  for (const [member, text] of Object.entries(tool.stdin ?? {})) {
    if (Object.hasOwn(shape, member) || flagged.has(member)) continue;
    const filled = typeof text === 'string' ? /^\{(\w+)\}$/.exec(text)?.[1] : undefined;
    if (filled !== undefined) {
      if (Object.hasOwn(shape, filled)) kitNames[member] = `\`${filled}\``;
    } else {
      hints[member] = `${tool.name} is the kit's run with "${member}": ${JSON.stringify(text)}, so it takes no \`${member}\`.`;
    }
  }
  // The arguments a kit's bound holds (paramSchema), whose issues the call is told in buildCommand's words.
  const bounded = Object.entries(tool.params)
    .filter(([name, param]) => Object.hasOwn(shape, name) && (param.most !== undefined || param.mostUnits !== undefined || param.mostItems !== undefined || (tool.stdin !== undefined && takesItems(param))))
    .map(([name]) => name);
  const bound = (data: Record<string, unknown>) => pastBoundWords(tool, data, kit.definition.kit);
  const parts: ListedParts = {
    description: kitToolDescription(context, kit, tool),
    inputSchema: strictInput(shape, { nothing: 'Nothing was started.', hints, addresses, addressItems, fileItems, texts, addressOrFile, kitNames, kitHinted, bounded, bound }),
    outDir: Object.hasOwn(shape, 'out_dir'),
  };
  if (listedParts.size >= MAX_LISTED_PARTS) listedParts.clear();
  listedParts.set(key, parts);
  return parts;
}

export function registerKitTool(server: McpServer, context: ToolContext, kit: AvailableKit, tool: ToolDefinition): void {
  const { backend } = context;
  const hosted = backend.where === 'hosted';
  const numbers = Object.entries(tool.params).filter(([, param]) => takesNumber(param)).map(([name]) => name);
  const entry = { kit, tool };
  context.tools.set(tool.name, entry);
  const { description, inputSchema, outDir } = listedPartsOf(context, kit, tool, entry);
  // What a start and its refusals read of the tool here: its own, with the descriptions a local refusal quotes filled,
  // made at the first call, so a server built for each request, as a hosted one is, does no more for it.
  let filled: ToolDefinition | undefined;
  const started = () => (hosted ? tool : filled ??= withFilledDescriptions(tool, context));

  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description,
      inputSchema,
      annotations: {
        title: tool.title,
        readOnlyHint: tool.readOnly === true,
        // destructive is about the local folder: a hosted job writes a folder of its own, and
        // one that takes an earlier job's files works on a copy of them.
        destructiveHint: !hosted && tool.destructive === true,
        idempotentHint: tool.readOnly === true,
        openWorldHint: hosted
          || Object.values(tool.params).some(param => param.type === 'url' || param.type === 'url_or_path'),
      },
    },
    async (input: Record<string, unknown>, extra: Extra) => {
      // wait_seconds counts from here, the start included: a hosted start can take seconds, and a
      // client that ends a call after 60 seconds would otherwise lose one that waited 45 after it.
      const calledAt = Date.now();
      // A call the client cancelled before it got here starts nothing: no answer would reach it.
      if (extra.signal.aborted) return errorResult(`## ${tool.title}: not started\n\nThe call was cancelled before its job started, so nothing was started.`);
      const { wait_seconds: wait, ...args } = input;
      // A local parameter with a hosted default is no parameter of the tool here, and every call has that value, like jobs 1 for a launch film.
      if (hosted) for (const [name, param] of Object.entries(tool.params)) if (param.where === 'local' && param.hostedDefault !== undefined) args[name] = param.hostedDefault;
      // The kit, and a hosted service, check text: a number given for one is written as text.
      for (const name of numbers) if (typeof args[name] === 'number') args[name] = String(args[name]);
      // Here makersmcp's own lines write a control, bidi or tag character of a path as its escape, so a path they give with one
      // would not lead to the file. In out_dir a folder name with white space at an end, a first character that does not show, a
      // last grapheme that holds nothing that shows, or characters that do not show after its last one that does, but for one
      // variation selector or the tag characters of a flag (invisibleEnds), may read as the folder without it, one of white space and characters that do
      // not show alone shows as nothing, and one of one or two dots and such characters may read as . or ..: a call with such a
      // name starts nothing when it names a folder the job would make, one not there yet, but never a folder that is there, nor
      // one along the folder the folders go in, which makersmcp sets, while the backend says where that is (baseDir); without
      // it, a name whose folder makersmcp cannot place, like one of a relative out_dir, is read (madeNames). Hosted, a file
      // comes as a link or an earlier job's, and no tool takes out_dir. Before all of them, on each side, a value longer than
      // MOST_VALUE_BYTES, of a parameter or an out_dir the call takes, starts nothing (tooLongValue), so no kit's pattern reads
      // it, though zod may have read it with makersmcp's own address or hosted file pattern; an ArgumentError of a check, as
      // readsAsPath gives for a text its pattern cannot read, refuses the call as they do. On this machine an address whose host
      // makersmcp does not parse (unreadAddress) is refused next, before the out_dir checks, which may parse an address to name a
      // folder; hosted, the address goes to MakersMCP-Api, which counts its host at Kits/Start before it parses it.
      let unprintable: string | undefined;
      try {
        unprintable = tooLongValue(started(), args) ?? (hosted
          ? undefined
          : unreadAddress(started(), args) ?? blankOutDir(started(), args, context.baseDir) ?? unprintablePath(started(), args)
            ?? paddedOutDir(started(), args, context.baseDir) ?? outDirFolders(started(), args, context.baseDir));
      } catch (error) {
        if (!(error instanceof ArgumentError)) throw error;
        unprintable = error.message;
      }
      if (unprintable) return errorResult(`## ${tool.title}: not started\n\n${unprintable}`);

      // An identical call whose answer did not reach the client, one that ended in an error after
      // its job started, or one still waiting since retryAfterMs, is this call's own: it
      // continues that job instead of starting another.
      // A backend without an identity gets a key no other call shares.
      const { ledger, repeatTiming: timing } = context;
      const identity = typeof backend.identity === 'string' && backend.identity ? backend.identity : undefined;
      const key = identity ? callKey(identity, tool.name, args) : `call:${randomUUID()}`;
      let match = identity ? ledger.find(key, timing, calledAt) : undefined;
      let record: StartRecord | undefined;
      let outcome: CallOutcome = 'failed';
      let replaced = false;
      // A cancel or a closed connection means this call's answer will not arrive, so an
      // identical call right after it continues its job.
      const onAbort = () => {
        if (record) ledger.markUnanswered(record);
      };
      extra.signal.addEventListener('abort', onAbort);
      try {
        // Twice at most: a continued job that failed, was canceled or is gone is replaced by
        // a new one, as if no earlier call had been made.
        for (;;) {
          const continued = match;
          match = undefined;
          record = continued ?? ledger.start(key, () => backend.start({ kit, tool: started(), input: args, ...(tool.pictures && context.pictures() ? { pictures: true } : {}) }));
          ledger.attach(record);
          // The start is not tied to this call's signal: once asked, the backend may start the
          // job whether or not this call still waits, and an identical call after it needs it.
          const settled = record.settled ?? await untilAborted(record.started, extra.signal);
          if (!settled.ok) {
            if (continued && !replaced) {
              replaced = true;
              ledger.release(record, 'failed');
              record = undefined;
              continue;
            }
            const { error } = settled;
            // As the backend words it: a local refusal quotes a parameter's text already filled (withFilledDescriptions).
            if (error instanceof NotStartedError) return errorResult(`## ${tool.title}: not started\n\n${error.message}`);
            throw error;
          }
          let view: JobView | undefined = settled.view;
          // A continued job is waited for as it is now, which may be ended.
          if (view.status === 'running' || continued) {
            const left = Math.max(0, Number(wait ?? WAIT_SECONDS.default) - (Date.now() - calledAt) / 1000);
            view = (await waitFor(context, view.id, left, extra)) ?? (continued ? undefined : view);
          }
          if (continued && !replaced && (!view || view.status === 'failed' || view.status === 'canceled')) {
            replaced = true;
            ledger.release(record, 'failed');
            record = undefined;
            continue;
          }
          // A state makersmcp does not know is no result, so an identical call asks for this job again and starts no second one.
          outcome = stateOf(view!) ? 'unanswered' : 'answered';
          const result = jobResult(view!, resultContext(context, entry));
          if (!continued) return result;
          const separate = hosted || !outDir ? 'For a separate run, change an argument.' : 'For a separate run, give another out_dir.';
          return continuedResult(result, view!.id, calledAt - continued.startedAt, separate);
        }
      } catch (error) {
        // Only a cancel ends up here, or an error of the backend's that no answer can hide.
        if (extra.signal.aborted) return errorResult(`## ${tool.title}: canceled\n\nThe call was cancelled; its job keeps running, and list_jobs shows it.`);
        // An error after the start gave a job, as a hosted wait's when the service cannot say
        // whether the job still runs, ended the call without the job's result: an identical call
        // continues the job, where letting it go as failed had that call start a second one.
        if (record?.settled?.ok) outcome = 'unanswered';
        throw error;
      } finally {
        extra.signal.removeEventListener('abort', onAbort);
        if (record) ledger.release(record, extra.signal.aborted ? 'unanswered' : outcome);
      }
    },
  );
}

/** A start's outcome, or an abort error once the call's signal ends first. */
function untilAborted(started: Promise<StartOutcome>, signal: AbortSignal): Promise<StartOutcome> {
  return new Promise((resolve, reject) => {
    const aborted = () => {
      const error = new Error('The call was cancelled');
      error.name = 'AbortError';
      return error;
    };
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = () => reject(aborted());
    signal.addEventListener('abort', onAbort, { once: true });
    void started.then(settled => {
      signal.removeEventListener('abort', onAbort);
      resolve(settled);
    });
  });
}

export function registerCoreTools(server: McpServer, context: ToolContext): void {
  const { backend } = context;
  const local = backend.where === 'local';
  const jobId = z.string().min(1).describe('The job_id a makersmcp tool returned.');
  // The id a call gives, without the white space at its start and end that its code span leaves
  // out: no job id holds white space (makersmcp's are job_ and 8 hex digits, MakersMCP-Api's UUIDs),
  // and in 0.2.4 a running job's id with a space after it got No job, and cancel_job left it running.
  const asked = (id: string) => id.trim();
  // The id as it was looked up, in a code span, so a line break and a made up Next line in it stay inside it.
  const unknownJob = (id: string) => errorResult(local
    ? `## No job ${codeSpan(id)}\n\nJobs last only while this makersmcp runs. list_jobs shows the ones it has.`
    : `## No job ${codeSpan(id)}\n\nlist_jobs shows your jobs.`);
  const result = (view: JobView) => jobResult(view, resultContext(context, context.tools.get(view.tool)));

  server.registerTool(
    'wait_for_job',
    {
      title: 'Wait for a job',
      description: 'Waits for a job a makersmcp tool started and returns its result once it ends. It also returns a finished job\'s result again. '
        + 'If the job is still running, the answer says so, and another call with the same job_id goes on waiting for it. The original tool called again starts a second job. '
        + 'A call that ended with no result may still have started a job: list_jobs shows it.',
      inputSchema: strictInput({ job_id: jobId, wait_seconds: waitSeconds(context) }),
      annotations: { title: 'Wait for a job', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ job_id, wait_seconds }, extra) => {
      const id = asked(job_id);
      const view = await waitFor(context, id, wait_seconds as number, extra);
      return view ? result(view) : unknownJob(id);
    },
  );

  server.registerTool(
    'cancel_job',
    {
      title: 'Cancel a job',
      description: local
        ? 'Stops a running job and the browser or ffmpeg it started. Its result lists the files it had saved by then, most often none.'
        : 'Stops a running job. It keeps no files.',
      inputSchema: strictInput({ job_id: jobId }, { nothing: 'Nothing was canceled.' }),
      annotations: { title: 'Cancel a job', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ job_id }) => {
      const id = asked(job_id);
      const view = await backend.cancel(id);
      return view ? result(view) : unknownJob(id);
    },
  );

  const again = 'Use it after a call that ended with no result, before starting that tool again: the job may be running.';
  server.registerTool(
    'list_jobs',
    {
      title: 'List jobs',
      description: local
        ? `Lists the jobs makersmcp started since it was launched, running or ended, with their folders. ${again} Jobs end when makersmcp ends, and a finished job's files stay in its folder.`
        : `Lists your recent jobs, running or ended, newest first. ${again}`,
      inputSchema: {},
      annotations: { title: 'List jobs', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => jobsResult(await backend.list()),
  );

  server.registerTool(
    'check_setup',
    {
      title: 'Check the setup',
      description: local
        ? 'Shows which kits makersmcp has and their versions, the Chrome and the ffmpeg found for them (and ffprobe while a kit that reads videos with it is on), any setting that leads to no program, MAKERSMCP_REFUSE_ADDRESSES and the sites of MAKERSMCP_SITE_LOGIN when they are set, and where files are saved. Use it when a tool is missing or a kit fails to start. '
          + 'Settings like CHROME_PATH, FFMPEG_PATH and MAKERSMCP_OUT go in this server\'s entry in the MCP client\'s settings, and take effect when the client starts it again.'
        : 'Shows which kits are running and their versions, and how long files are kept. Use it when a tool is missing.',
      inputSchema: {},
      annotations: { title: 'Check the setup', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => ({
      content: [{ type: 'text', text: await backend.setupReport({ version: context.version, enabled: context.enabled }) }],
    }),
  );
}
