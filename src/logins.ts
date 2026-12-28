import { inWords } from './texts.js';
import { shownPath } from './quoted.js';

/**
 * MAKERSMCP_SITE_LOGIN: the user name and the password of a site that asks for both before it shows a page, as a staging site does,
 * given as the site's address with both in it, like https://name:password@staging.acme.com, and more than one with spaces between
 * them. The user writes it into this server's entry in their client, so neither the assistant nor a call or a result ever holds
 * them: a call gives the site's address alone, and the kit gets it with both (addLogin), on its stdin and for that site alone. The
 * kits that take such an address (LOGIN_KITS) leave both out of all they print and save. No kit gets the setting itself
 * (setup.ts kitEnvironment), and no text of makersmcp's quotes it, check_setup's line and the refusal of one that does not parse
 * among them.
 */
export const LOGIN_SETTING = 'MAKERSMCP_SITE_LOGIN';

/**
 * The kits that open an address with a user name and a password in it, and tell it without them. easypresskit is none of them: it
 * refuses such an address, as a press page is there for everybody.
 */
export const LOGIN_KITS: ReadonlySet<string> = new Set(['easybrandkit', 'easyfontkit', 'easyscreenshotkit', 'launch-film']);

/** What a value has to be. No text quotes one that does not parse, as it may hold a password all the same. */
const LOGIN_FORM = 'It takes the address of a site with a user name and a password in it and nothing after its host and port, like https://name:password@staging.acme.com, '
  + 'and more than one with spaces between them. In both, any character but a letter, a digit, . _ - and ~ is written as its % escape, like %40 for @ and %2F for /.';

/** A site's host as a URL parser writes one: letters, digits, dots, hyphens and low lines, or an IPv6 address in brackets. The parser lets a comma or a quote stand in one. */
const HOST = /^(?:\[[0-9a-f:.]+\]|[a-z0-9._-]+)$/;

/** A value of MAKERSMCP_SITE_LOGIN that does not parse, which stops each call that would open an address. */
export class LoginError extends Error {
  constructor() {
    super(`${LOGIN_SETTING} does not parse, so no site is opened: have the user put it right in this server's entry. ${LOGIN_FORM}`);
  }
}

export interface SiteLogin {
  /** The site: its scheme, host and port, as a URL parser writes them. */
  origin: string;
  /** Both as an address holds them, with their % escapes. */
  username: string;
  password: string;
}

/**
 * The sites a value of the setting names, with what each asks for. None for a value left out, empty, or one ${...} alone: a client
 * that fills in no variable of the user's hands it on as an entry writes it, as mcp.json at this repository's root does.
 */
export function siteLogins(value: string | undefined): SiteLogin[] {
  const text = (value ?? '').trim();
  if (text === '' || /^\$\{[^{}]*\}$/.test(text)) return [];
  return text.split(/\s+/).map(entry => {
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw new LoginError();
    }
    if (!/^https?:$/.test(url.protocol) || (!url.username && !url.password)) throw new LoginError();
    // A password that holds an @ and a / after it as they are, or two sites with a comma between them, parse as another site, with a
    // part of the password for its host: check_setup would name that host to the assistant, and the site meant would get nothing.
    if (!HOST.test(url.hostname) || `${url.pathname}${url.search}${url.hash}`.includes('@')) throw new LoginError();
    return { origin: url.origin, username: url.username, password: url.password };
  });
}

/** An address as its kit gets it: with the user name and the password given for its site, where it holds neither, else as it is. */
export function addLogin(address: string, logins: readonly SiteLogin[]): string {
  if (!logins.length) return address;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return address;
  }
  const login = logins.find(({ origin }) => origin === url.origin);
  if (login === undefined || url.username || url.password) return address;
  url.username = login.username;
  url.password = login.password;
  return url.href;
}

/**
 * check_setup's line for the setting: the sites it names, never a name or a password, with the kits here that open them so, or why
 * it does not parse. Undefined while it names none. `kits` are the kits that are on here.
 */
export function loginsLine(value: string | undefined, kits: ReadonlySet<string>): string | undefined {
  const readers = [...LOGIN_KITS].filter(kit => kits.has(kit)).sort();
  const open = `${inWords(readers)} ${readers.length === 1 ? 'opens' : 'open'}`;
  let logins: SiteLogin[] | undefined;
  try {
    logins = siteLogins(value);
  } catch {
    logins = undefined;
  }
  if (logins !== undefined && !logins.length) return undefined;
  if (!readers.length) return `${LOGIN_SETTING} is set, and no kit that is on here opens a site with it.`;
  if (logins === undefined) return `${LOGIN_SETTING} does not parse, and ${open} no site until it does. ${LOGIN_FORM}`;
  const sites = inWords([...new Set(logins.map(({ origin }) => origin))].map(origin => shownPath(origin)));
  return `${LOGIN_SETTING}: a user name and a password for ${sites}. ${open} an address there, of the same scheme, host and port, with them when a call gives it without.`;
}
