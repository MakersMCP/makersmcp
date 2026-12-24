import { z } from 'zod';
import { ADDRESS_PADDED, isUrl, longerThanMost, longPlace, placeWords, tooLongWords, unreadHowWords, unreadWords } from './args.js';
import { codeSpan } from './quoted.js';

// A tool's input refuses an argument it does not take, as the additionalProperties false of
// its listed schema says, instead of dropping it: a dropped output_dir started the job in
// the default folder, where a tool that deletes the earlier run as it starts deleted it.

/** Other names assistants give an argument, written as argumentKey writes them. */
const ALIASES: Record<string, string[]> = {
  out_dir: ['out', 'output', 'outputdir', 'outputfolder', 'outfolder', 'outputpath', 'outputdirectory', 'outdirectory', 'outpath', 'folder', 'dir', 'directory'],
  job_id: ['id', 'job', 'jobid'],
  topics: ['topic'],
  url: ['site', 'website', 'link', 'address', 'uri', 'websiteurl', 'siteurl'],
  wait_seconds: ['wait', 'waittime', 'timeout'],
  timeout_seconds: ['timeout'],
};

/** The most unknown names a refusal lists. */
const MOST_NAMED = 10;

/**
 * What the refusal says after the names when one of them is a name the tool takes with white space
 * at its start or end, as JavaScript's trim takes it off, which the name's code span leaves out: in
 * 0.2.4 an argument named url with a space after it was refused as `url`, with `url` the one to use.
 */
export const UNKNOWN_ARGUMENT_PADDED = 'An argument\'s name in this call has white space or an invisible character at its start or end, which no name this tool takes has: give the argument by its name alone.';

/**
 * What the refusal of a call that carries toolCallId says after the names, and after
 * UNKNOWN_ARGUMENT_PADDED when that is there too: such a client adds keys of its own, which the
 * assistant cannot take out, so a name refused there may be one the assistant never sent.
 */
export const UNKNOWN_ARGUMENT_CLIENT = 'This call carries toolCallId, which some clients add with keys of their own. If the client added a name refused here, give that argument by the name this tool takes, and the name the client added is then left out; to leave the argument out, ask the user to remove that name where the client adds it.';

/**
 * A name as names are compared here: in small letters, with every character but a to z and 0 to 9
 * left out. A key longer than `most`, the longest it is compared with, is none of them, so the name
 * is read in pieces whose ends double, each piece's key added to the key, until the key is longer
 * than that. The key of a name is the keys of its pieces put together, as only A to Z, U+0130 and
 * U+212A lower into a to z or 0 to 9, and none by the characters around it. So each character is
 * read once at most: a name is read no further than twice its shortest start whose key is longer
 * than `most`, or 2 (most + 1) characters, and one whose key never gets that long is read whole.
 * Each run of the characters left out goes with one match, so a name of millions of spaces costs
 * a match a piece, not one a character.
 */
export function argumentKey(name: string, most = Infinity): string {
  let key = '';
  for (let at = 0, end = 2 * (most + 1); at < name.length; at = end, end *= 2) {
    key += name.slice(at, end).toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (key.length > most) return key;
  }
  return key;
}

/** The other names ALIASES gives an argument the tool takes, none for any other name. */
function aliasesOf(name: string): string[] {
  return Object.hasOwn(ALIASES, name) ? ALIASES[name]! : [];
}

/** The longest key argumentKey gives the names a tool takes and the other names ALIASES gives them. */
function longestKey(known: string[]): number {
  return Math.max(0, ...known.flatMap(name => [argumentKey(name), ...aliasesOf(name)]).map(key => key.length));
}

/**
 * The argument a wrong name most likely means, among those the tool takes: the one written the
 * same but for letter case and punctuation, like outDir, else the one it is a usual other name
 * of. A name that fits two, like timeout on a tool with wait_seconds and timeout_seconds, gets none.
 */
export function rightArgument(name: string, known: string[]): string | undefined {
  const key = argumentKey(name, longestKey(known));
  const same = known.filter(candidate => argumentKey(candidate) === key);
  if (same.length) return same.length === 1 ? same[0] : undefined;
  const aliased = known.filter(candidate => aliasesOf(candidate).includes(key));
  return aliased.length === 1 ? aliased[0] : undefined;
}

export interface StrictInputOptions {
  /** What the refusal says was not done, like "Nothing was started.". */
  nothing?: string;
  /** A sentence for a name the tool here does not take, by that name, like out_dir on a hosted server. */
  hints?: Record<string, string>;
  /** The arguments that take an address here, whose refusal says so when the value has white space at its start or end. */
  addresses?: string[];
  /**
   * The arguments that take a list of texts, any of them an address, like take_screenshots' page:
   * a call whose item is an address but for white space at its start or end is refused as one of
   * `addresses` is.
   */
  addressItems?: string[];
  /**
   * The arguments that take a list of files, whose refusal names a wrong item by its place, counted from 1, like "photos, item 7",
   * as buildCommand names it (placeWords), with ADDRESS_PADDED after it for a link but for white space at its start or end.
   */
  fileItems?: string[];
  /**
   * For a kit tool, whose kit would get each value as one argument, the arguments that take a text as it is or a file: a value
   * longer than MOST_VALUE_BYTES is told in the words of tooLongWords, which for these say to give a file, and one on which the
   * kit's pattern runs V8's stack out in those of unreadWords. Left out for a tool that hands no kit its values.
   */
  texts?: string[];
  /**
   * For a kit tool, the arguments whose own check tells a file from an address by a pattern of the kit's, as a hosted
   * url_or_path with a filePattern does: a value on which that pattern runs V8's stack out is told in the words of
   * unreadHowWords.
   */
  addressOrFile?: string[];
  /**
   * For a kit tool, the names its kit gives its options in its own words, each flag without its two dashes, as easycaptionkit's
   * CAPTIONS.md writes max-chars and reframekit's FORMATS.md no-trim, each with the words of the argument it stands for here,
   * like `max_chars` or `trim` false: a call that gives such a name is told the argument's own spelling, where no name the tool
   * takes is written the same.
   */
  kitNames?: Record<string, string>;
  /**
   * For a kit tool, the names its kit gives options whose argument this tool does not take here, a local server's alone or out_dir
   * where every job saves in a folder of its own: each is told the hint of that argument alone, never another argument by a usual
   * other name, as timeout, the kit's for timeout_seconds, is no wait_seconds.
   */
  kitHinted?: string[];
  /**
   * For a kit tool, the arguments whose value its kit holds to a bound of its own (ParamDefinition.most and mostItems, and a list
   * or a repeat of a kit whose input is params), and the words of a call past one (pastBoundWords): zod's issues there, of a text
   * or a list too long or of an item too long, are told in those words, as one of the whole call, so a call past a bound gets
   * the words buildCommand gives it, which name the argument, the kit and its bound.
   */
  bounded?: string[];
  bound?: (data: Record<string, unknown>) => string | undefined;
}

/**
 * The refusal of a call with arguments the tool does not take, with UNKNOWN_ARGUMENT_CLIENT when
 * the call carries toolCallId (tagged).
 */
export function unknownArgumentsText(names: string[], known: string[], options: StrictInputOptions = {}, tagged = false): string {
  const named = names.slice(0, MOST_NAMED).map(name => {
    const right = options.kitHinted?.includes(name) ? undefined : rightArgument(name, known);
    if (right) return `${codeSpan(name)} (use \`${right}\`)`;
    return Object.hasOwn(options.kitNames ?? {}, name) ? `${codeSpan(name)} (use ${options.kitNames![name]})` : codeSpan(name);
  });
  if (names.length > MOST_NAMED) named.push(`and ${names.length - MOST_NAMED} more`);
  // Over every name the call gave, those past the ones the refusal names too.
  const padded = names.some(name => name.trim() !== name && known.includes(name.trim()));
  const takes = known.length ? `This tool takes ${known.map(name => `\`${name}\``).join(', ')}.` : 'This tool takes no arguments.';
  const hints = [...new Set(names.flatMap(name => (Object.hasOwn(options.hints ?? {}, name) ? [options.hints![name]!] : [])))];
  return [
    `Unknown argument${names.length > 1 ? 's' : ''} ${named.join(', ')}.`,
    ...(padded ? [UNKNOWN_ARGUMENT_PADDED] : []),
    ...(tagged ? [UNKNOWN_ARGUMENT_CLIENT] : []),
    takes,
    ...(options.nothing ? [options.nothing] : []),
    ...hints,
  ].join(' ');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A tool's input schema that refuses an argument the tool does not take, naming the one it most
 * likely means, instead of dropping it. Any other problem keeps zod's own message, with
 * ADDRESS_PADDED after it for an address of `addresses`, or an item of `addressItems`, but for
 * white space at an end, and without the length zod adds to a value of the wrong type; for a kit
 * tool, one of a value longer than MOST_VALUE_BYTES is told in the words of tooLongWords, and one
 * of a text on which a kit's pattern runs V8's stack out in those of unreadWords, or of
 * unreadHowWords for an argument of `addressOrFile`. A call
 * that carries toolCallId, whose client adds keys of its own, has read only the names the tool
 * takes, one the same as such a name to argumentKey that the call does not give by its own name,
 * and a name ALIASES gives out_dir when the call gives no out_dir, which would start the job in the
 * default folder.
 */
export function strictInput<T extends z.ZodRawShape>(shape: T, options: StrictInputOptions = {}) {
  const known = Object.keys(shape);
  // The names the tool takes by the key argumentKey reads in each.
  const byKey = new Map<string, string[]>();
  for (const name of known) byKey.set(argumentKey(name), [...(byKey.get(argumentKey(name)) ?? []), name]);
  const outNames = Object.hasOwn(shape, 'out_dir') ? ALIASES['out_dir']! : [];
  // At least the longest key a name of a call that carries toolCallId is compared with, byKey's and outNames.
  const most = longestKey(known);
  const addresses = new Set((options.addresses ?? []).filter(name => Object.hasOwn(shape, name)));
  const items = new Set((options.addressItems ?? []).filter(name => Object.hasOwn(shape, name)));
  const refusing = (tagged: boolean) => z.strictObject(shape, {
    error: issue => (issue.code === 'unrecognized_keys' ? unknownArgumentsText(issue.keys, known, options, tagged) : undefined),
  });
  const schema = refusing(false);
  // The same schema for a call that carries toolCallId: zod words an issue by the error of the schema that raised it.
  const tagged = refusing(true);
  const run = schema._zod.run;
  type Payload = Parameters<typeof run>[0];
  type Issue = Payload['issues'][number];
  // The words of the issue of an argument whose own check runs a kit's pattern out on its value: unreadWords for a text the
  // kit takes as it is or as a file, unreadHowWords for one it takes as an address or a file.
  const unread = new Map(([
    ...(options.texts ?? []).map(name => [name, unreadWords(name)]),
    ...(options.addressOrFile ?? []).map(name => [name, unreadHowWords(name)]),
  ] as Array<[string, string]>).filter(([name]) => Object.hasOwn(shape, name)));
  // Only an argument whose check can run a pattern out: zod words a check's own issue once the parse ends, so a refine's issue at any
  // other argument has no message yet here, which no argument's words would be.
  const ranOut = (issue: Issue, name: string) => issue.code === 'custom' && unread.has(name) && issue.message === unread.get(name);
  // zod's issue of such an address, made one of the whole call, which the SDK writes without a
  // path, so the sentence comes after the argument's name; and such an issue for an item. One
  // longer than MOST_VALUE_BYTES is left to tooLong, as taking the white space off would not do,
  // and so is one on which a kit's pattern runs V8's stack out, whatever the value without it.
  const withPadded = (result: Payload, data: Record<string, unknown>): Payload => {
    result.issues = result.issues.map(issue => {
      const name = issue.path?.length === 1 ? String(issue.path[0]) : undefined;
      const value = name === undefined || !addresses.has(name) ? undefined : data[name];
      if (typeof value !== 'string' || longerThanMost(value) || ranOut(issue, name!)) return issue;
      const trimmed = value.trim();
      if (trimmed === value || !isUrl(trimmed) || !z.safeParse(shape[name!]!, trimmed).success) return issue;
      const reason = z.safeParse(shape[name!]!, value).error?.issues[0]?.message;
      return reason === undefined ? issue : { code: 'custom', path: [], input: value, message: `${reason} at ${name}. ${ADDRESS_PADDED}` };
    });
    // An item of a list is no address to zod, so the issue is made here, for the first such item.
    for (const name of items) {
      const list = data[name];
      const padded = Array.isArray(list) ? list.find(item => typeof item === 'string' && !longerThanMost(item) && item.trim() !== item && isUrl(item.trim())) : undefined;
      if (padded !== undefined) result.issues.push({ code: 'custom', path: [], input: padded, message: `an address with no white space at its start or end at ${name}. ${ADDRESS_PADDED}` });
    }
    return result;
  };
  // zod measures any value that has a length after a failed type check too, so a text given for a
  // list, or a list for a text, would also be told a length that argument never takes: only the
  // line on its type stays.
  const typeFirst = (result: Payload): Payload => {
    const wrong = new Set(result.issues.filter(issue => issue.code === 'invalid_type').map(issue => JSON.stringify(issue.path ?? [])));
    if (wrong.size) {
      result.issues = result.issues.filter(issue => !((issue.code === 'too_big' || issue.code === 'too_small') && wrong.has(JSON.stringify(issue.path ?? []))));
    }
    return result;
  };
  const checked: typeof run = (payload, context) => {
    const data: unknown = payload.value;
    if (!isRecord(data)) return run(payload, context);
    let result: ReturnType<typeof run>;
    if (!Object.hasOwn(data, 'toolCallId') || Object.hasOwn(shape, 'toolCallId')) {
      result = run(payload, context);
    } else {
      const read = Object.entries(data).filter(([key]) => {
        if (Object.hasOwn(shape, key)) return true;
        const folded = argumentKey(key, most);
        const near = byKey.get(folded);
        if (near) return near.some(name => !Object.hasOwn(data, name));
        return outNames.includes(folded) && !Object.hasOwn(data, 'out_dir');
      });
      result = tagged._zod.run({ ...payload, value: Object.fromEntries(read) }, context);
    }
    if (!addresses.size && !items.size) return result;
    return result instanceof Promise ? result.then(done => withPadded(done, data)) : withPadded(result, data);
  };
  // zod's issue of a value longer than MOST_VALUE_BYTES, alone or as an item of a list, which a hosted schema a kit's pattern
  // reads ends before the pattern reads it (cappedString), is told in the words the tool's own check gives such a value
  // (tooLongWords), once for each argument and as one of the whole call, so the SDK writes no place after them; an issue of
  // its type stays as it is.
  const texts = new Set(options.texts ?? []);
  // Hosted, a kit's pattern reads such a value in zod (paramSchema in tools.ts), and one that runs V8's stack out on a value
  // the cap lets through throws there: the throw becomes an issue in the words buildCommand gives such a value (unread), which
  // tooLong tells as one of the whole call, as it tells a value longer than the cap.
  for (const [name, words] of unread) {
    const zod = shape[name]!._zod;
    const read = zod.run;
    zod.run = (payload, context) => {
      const toIssue = (error: unknown) => {
        if (!(error instanceof RangeError)) throw error;
        payload.issues.push({ code: 'custom', path: [], input: payload.value, message: words });
        return payload;
      };
      try {
        const result = read(payload, context);
        return result instanceof Promise ? result.catch(toIssue) : result;
      } catch (error) {
        return toIssue(error);
      }
    };
  }
  const tooLong = (result: Payload, data: unknown): Payload => {
    if ((options.texts === undefined && options.addressOrFile === undefined) || !isRecord(data)) return result;
    const told = new Set<string>();
    // Whether an argument's value holds a text longer than MOST_VALUE_BYTES, read once for each argument, at its first issue:
    // a list whose items fail has an issue for each of them.
    const long = new Map<string, boolean>();
    const holdsLong = (name: string, value: unknown): boolean => {
      let found = long.get(name);
      if (found === undefined) {
        found = (Array.isArray(value) ? value : [value]).some(each => typeof each === 'string' && longerThanMost(each));
        long.set(name, found);
      }
      return found;
    };
    result.issues = result.issues.flatMap(issue => {
      const name = issue.path?.length ? String(issue.path[0]) : undefined;
      if (name === undefined || issue.code === 'invalid_type' || !Object.hasOwn(shape, name)) return [issue];
      const value = data[name];
      if (ranOut(issue, name)) {
        if (told.has(name)) return [];
        told.add(name);
        return [{ code: 'custom' as const, path: [], input: value, message: issue.message }];
      }
      if (!holdsLong(name, value)) return [issue];
      if (told.has(name)) return [];
      told.add(name);
      return [{ code: 'custom' as const, path: [], input: value, message: tooLongWords(files.has(name) ? longPlace(name, value) : name, texts.has(name)) }];
    });
    return result;
  };
  // The issues of an argument whose value passes its kit's bound, once the cap has told one longer than MOST_VALUE_BYTES in its own
  // words: told in the words of the bound, as one issue of the whole call, where those words name that argument. zod words a
  // bound's own issue only once the parse ends, and a text that takes a number too fails as its union, so the value itself is
  // read again here (pastBoundWords), as buildCommand reads it, for each call with an issue at such an argument.
  const bounded = new Set((options.bounded ?? []).filter(name => Object.hasOwn(shape, name)));
  const pastBound = (result: Payload, data: unknown): Payload => {
    if (!bounded.size || options.bound === undefined || !isRecord(data)) return result;
    const at = (issue: Issue) => (issue.path?.length ? String(issue.path[0]) : undefined);
    if (!result.issues.some(issue => bounded.has(at(issue) ?? ''))) return result;
    let words: string | undefined;
    try {
      words = options.bound(data);
    } catch {
      words = undefined;
    }
    const name = words === undefined ? undefined : [...bounded].find(each => words!.startsWith(`${each}: `));
    if (name === undefined || !result.issues.some(issue => at(issue) === name)) return result;
    result.issues = [...result.issues.filter(issue => at(issue) !== name), { code: 'custom', path: [], input: data[name], message: words! }];
    return result;
  };
  // zod's issues of the items of a list of files, whose place it counts from 0, each made one of the whole call that names the item
  // by its place as buildCommand does. zod words an issue only once the parse ends, so the list is read again here for its words.
  const files = new Set((options.fileItems ?? []).filter(name => Object.hasOwn(shape, name)));
  const placed = (result: Payload, data: unknown): Payload => {
    if (!files.size || !isRecord(data)) return result;
    const ofItem = (issue: Issue) => issue.path?.length === 2 && files.has(String(issue.path[0])) && typeof issue.path[1] === 'number';
    const names = new Set(result.issues.filter(ofItem).map(issue => String(issue.path![0])));
    if (!names.size) return result;
    result.issues = result.issues.filter(issue => !ofItem(issue));
    for (const name of names) {
      const list = data[name] as unknown[];
      for (const issue of z.safeParse(shape[name]!, list).error?.issues ?? []) {
        if (issue.path.length !== 1 || typeof issue.path[0] !== 'number') continue;
        const item = list[issue.path[0]];
        const trimmed = typeof item === 'string' ? item.trim() : item;
        const padded = typeof trimmed === 'string' && trimmed !== item && isUrl(trimmed) && z.safeParse(shape[name]!, [trimmed]).success;
        result.issues.push({
          code: 'custom', path: [], input: item, message: `${issue.message} at ${placeWords(name, issue.path[0] + 1)}${padded ? `. ${ADDRESS_PADDED}` : ''}`,
        });
      }
    }
    return result;
  };
  schema._zod.run = (payload, context) => {
    const data: unknown = payload.value;
    const result = checked(payload, context);
    const told = (done: Payload) => placed(pastBound(tooLong(typeFirst(done), data), data), data);
    return result instanceof Promise ? result.then(told) : told(result);
  };
  return schema;
}

/** The message of a schema's check of a bound of a kit's (paramSchema in tools.ts), which strictInput tells in the bound's words. */
export const BOUND_ISSUE = 'past the bound the kit takes';
