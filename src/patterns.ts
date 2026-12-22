/**
 * The regular expressions makersmcp makes of the patterns a kit's definition gives, each in every form a call runs it in,
 * so that the check of a kit file at load (kits.ts) runs each pattern as the calls do.
 */

// A hosted kit cannot read the agent's disk: a file comes as a link, or as a file an
// earlier job of the same user saved, which a later job takes only until the time that job's
// result gave, when its files and links go. Each letter of http, https and job is written in
// both cases, as the i flag would read a kit's pattern beside them in any case too, and the
// pattern a tools/list gives drops the flag, so it would read a value otherwise than the server.
export const LINK_SOURCE = '[hH][tT][tT][pP][sS]?:\\/\\/\\S+';
const JOB_FILE_SOURCE = '[jJ][oO][bB]:[^\\s/]+\\/\\S+';
export const HOSTED_FILE_SOURCE = `(${LINK_SOURCE}|${JOB_FILE_SOURCE})`;

/**
 * A url as its schema takes it, an address starting with http:// or https:// that holds no white space, its scheme in any letter
 * case, written without the i flag, which the pattern a tools/list gives drops. isUrl asks it too, so buildCommand takes a url
 * only where the text it reads for it, the text String writes for the value (readValue), is one the schema takes.
 */
export const ADDRESS = new RegExp(`^${LINK_SOURCE}$`);

/**
 * A pattern matched in full, as buildCommand reads a text_or_path's pattern, a url_or_path's filePattern and the addresses
 * of a folder the kit replaces; with no pattern, one that matches nothing.
 */
export function inFull(source: string | undefined): RegExp {
  return new RegExp(`^(?:${source ?? '(?!)'})$`);
}

/**
 * Hosted, a text_or_path's pattern in its schema: the text it takes, in the letter case the pattern
 * gives as the kit reads it, or a link to a file. HOSTED_FILE_SOURCE's group comes after the pattern,
 * so the check of a kit file at load (kits.ts) refuses a pattern with a backslash and then a digit
 * from 1 to 9 outside a class, which could name that group here where alone it is a character.
 */
export function hostedText(source: string): RegExp {
  return new RegExp(`^(?:${source})$|^${HOSTED_FILE_SOURCE}$`);
}

/**
 * Hosted, a url_or_path whose kit tells a file by the value itself: a link it does not
 * take for a file, or job:<job_id>/<path> for a file it does, since the kit cannot
 * download one, the filePattern read in the letter case it gives, as the kit reads it.
 * strictInput tells a value on which the filePattern runs V8's stack out in the words of
 * unreadHowWords (addressOrFile). The filePattern is written twice, so the check of a kit
 * file at load (kits.ts) refuses one that names a group, or that has a backslash and then
 * a digit from 1 to 9 outside a class, which V8 reads by the groups of both copies: where
 * the filePattern has a group, \1 in the second copy names the first copy's.
 */
export function hostedAddressOrFile(filePattern: string): RegExp {
  const file = `(?:${filePattern})$`;
  return new RegExp(`^(?:(?!${file})${LINK_SOURCE}|(?=${file})${JOB_FILE_SOURCE})$`);
}

/** What the kit takes off the end of a file's own name to name a file it reads beside it (BesideFile.end). */
export function nameEnd(end: string): RegExp {
  return new RegExp(`(?:${end})$`);
}

/**
 * The other names a kit writes in a folder it makes again where it is (ReplacedFolder.names), matched in full, in any letter case or,
 * with `exact`, as the kit writes them; with none, one that matches nothing.
 */
export function ownNames(names: string | undefined, exact = false): RegExp {
  return new RegExp(`^(?:${names ?? '(?!)'})$`, exact ? '' : 'i');
}

/** Where a kit's definition gives a pattern: a parameter's pattern, filePattern or the end of a file beside, and the addresses or names of a folder it replaces. */
export type PatternPlace = 'pattern' | 'filePattern' | 'end' | 'addresses' | 'names' | 'readsFirstPattern';

/**
 * Every regular expression makersmcp makes of a pattern given at `place`, each made when it is asked for, so that one V8
 * refuses to build is told from the other: `alone`, the pattern as a call reads it on its own, in full or at the end of a
 * name, and `hosted`, where a hosted server's schema reads the value with a larger one that holds the pattern.
 */
export function patternForms(place: PatternPlace, source: string): { alone: () => RegExp; hosted?: () => RegExp } {
  switch (place) {
    case 'pattern':
      return { alone: () => inFull(source), hosted: () => hostedText(source) };
    case 'filePattern':
      return { alone: () => inFull(source), hosted: () => hostedAddressOrFile(source) };
    case 'end':
      return { alone: () => nameEnd(source) };
    case 'addresses':
      return { alone: () => inFull(source) };
    case 'names':
      return { alone: () => ownNames(source) };
    case 'readsFirstPattern':
      return { alone: () => inFull(source) };
  }
}
