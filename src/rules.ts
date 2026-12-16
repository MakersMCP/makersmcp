/**
 * The checks a kit makes of a value before any work, beyond its bounds, that its kit file names by `rule`: each written here as
 * the kit's own code has it, with the kit's file and line in its comment, so makersmcp refuses before anything starts every value
 * the kit would refuse once its job had started, and no other, on this machine and hosted, where a job is counted when it
 * starts. Each takes the value as makersmcp hands it to the kit, the text String writes for it, a list's items joined with
 * commas and a repeat's items each, and the call's other values where the kit's check reads them too, and gives the refusal,
 * which names the parameter, or undefined. tests/kits.test.mjs holds each against the kit's own check, value by value.
 */
import { domainToASCII, domainToUnicode } from 'node:url';
import { codeSpan } from './quoted.js';

/** What a rule reads: the parameter's name, its value as handed to the kit, the call, and how makersmcp reads the value. */
export interface RuleInput {
  name: string;
  /** The text the kit gets: String's for a value, a list's items joined with commas; a repeat's items each. */
  value: string | string[];
  /** The call as given, for the checks of a value that read another. */
  call: Record<string, unknown>;
  /** For a text_or_path, whether the kit takes the value as its text, not as a file. */
  text?: boolean;
  /**
   * An address as the URL parser reads it, or undefined where it reads none, where makersmcp never parses it, as a host it
   * does not parse (unreadHost), which buildCommand refuses in its own words, or where it is no address the call gives.
   */
  url: (address: string) => URL | undefined | 'unread';
}

type Rule = (input: RuleInput) => string | undefined;

const shown = (value: string) => codeSpan(value, 100);

/** The call's value of a parameter as the kit gets it: undefined, or the text String writes for it. */
const given = (call: Record<string, unknown>, name: string): string | undefined => {
  const value = Object.hasOwn(call, name) ? call[name] : undefined;
  return value === undefined || value === null ? undefined : String(value);
};

/**
 * A web address as easybrandkit, easyfontkit and easyscreenshotkit read one (easybrandkit's lib/kit.js normalizeUrl, easyfontkit's
 * lib/kit.js normalizeUrl, easyscreenshotkit's lib/shots.js parseAddress): one the URL parser reads, http or https, with a host.
 */
function webAddress(input: RuleInput, text: string): URL | undefined | 'unread' {
  const url = input.url(text.trim());
  if (url === 'unread' || url === undefined) return url;
  return /^https?:$/.test(url.protocol) && url.hostname ? url : undefined;
}

/**
 * easybrandkit's lib/address.js brokenPunycode: a label that starts with xn-- and does not decode to a name written back as that
 * label, as xn--a, xn--, xn--zz or xn--a-.
 */
const brokenPunycode = (host: string) =>
  host.split('.').some(label => {
    if (!/^xn--/i.test(label)) return false;
    const name = domainToUnicode(label);
    return !name || /^xn--/i.test(name) || domainToASCII(name) !== label.toLowerCase();
  });

/** The words of an address a kit reads as none. */
const noAddress = (name: string, kit: string, text: string) => `${name}: ${kit} reads ${shown(text)} as no web address, as the URL parser finds no host in it.`;

/** A web address as easybrandkit, easyfontkit or easyscreenshotkit reads one; easybrandkit refuses broken punycode too. */
const address = (kit: string, punycode = false): Rule => input => {
  if (typeof input.value !== 'string') return undefined;
  const url = webAddress(input, input.value);
  if (url === 'unread') return undefined;
  if (url === undefined || (punycode && brokenPunycode(url.hostname))) return noAddress(input.name, kit, input.value);
  return undefined;
};

/**
 * launch-film's bin/launch-film.js normaliseUrl: https:// before an address with no scheme, read by the URL parser, whose host,
 * written in ASCII, is letters, digits, dots and hyphens with a dot, so localhost, [::1] and a name without a dot are none.
 */
const launchFilmAddress: Rule = input => {
  if (typeof input.value !== 'string') return undefined;
  const text = input.value.trim();
  if (!text) return undefined;
  const url = input.url(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  if (url === 'unread') return undefined;
  if (url !== undefined && /^[a-z0-9.-]+$/i.test(url.hostname) && url.hostname.includes('.')) return undefined;
  return `${input.name}: launch-film reads ${shown(input.value)} as no address: it takes one whose host has a dot, written in letters, digits, dots and hyphens once IDNA writes it, like linear.app, or 127.0.0.1 for a site on this machine.`;
};

// easycaptionkit's easycaptionkit.js build: the characters a font family name may not hold.
const FONT_REFUSED = /[\u{0}-\u{1f}\u{7f}-\u{9f}\u{2028}\u{2029}\u{fff9}-\u{fffb}\u{13430}-\u{1343f}\p{Default_Ignorable_Code_Point};{}<>]/u;

/**
 * easyscreenshotkit's lib/steps.js hideProblem: why a text is no CSS selector, a control character, a backslash at its end, a
 * quote it does not close, a comment, {, }, ; or @ outside quotes, or a bracket that does not pair, or "".
 */
function hideProblem(text: string): string {
  if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) return 'it holds a line break or another control character';
  const open: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\\') {
      if (i + 1 === text.length) return 'it ends in a backslash';
      i++;
    } else if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < text.length && text[end] !== c) end += text[end] === '\\' ? 2 : 1;
      if (end >= text.length) return 'it opens a quote and does not close it';
      i = end;
    } else if (c === '/' && text[i + 1] === '*') return 'it holds a comment';
    else if ('{};@'.includes(c)) return `it holds ${c} outside quotes, where no selector has one`;
    else if (c === '(' || c === '[') open.push(c);
    else if (c === ')' || c === ']') {
      if (open.pop() !== (c === ')' ? '(' : '[')) return `it holds a ${c} that nothing before it opens`;
    }
  }
  if (open.length) return `it opens a ${open[open.length - 1]} and does not close it`;
  return '';
}

// easyscreenshotkit's lib/compose.js: the colours a --background takes, and the words CSS takes for any property, which it refuses.
const COLOR = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla)\([\d\s.,%/+-]+\)|[a-z]{3,30})$/i;
const WIDE = /^(inherit|initial|unset|revert|revert-layer)$/i;

/** musicfit's musicfit.js word(): a value as an option's pattern reads it, or null past 100 characters. */
const musicWord = (value: string) => (value.length <= 100 ? value : null);
/** musicfit's musicfit.js parseTime, of a value as makersmcp hands it, text: seconds, frames at fps, or minutes and seconds. */
function musicTime(value: string, fps: number): number {
  const text = (musicWord(value) ?? '').trim();
  let m;
  if ((m = /^(\d+(?:\.\d+)?)f$/i.exec(text))) return Number(m[1]) / fps;
  if ((m = /^(\d+(?:\.\d+)?)s?$/i.exec(text))) return Number(m[1]);
  if ((m = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(text))) return Number(m[1]) * 60 + Number(m[2]);
  return NaN;
}
/** musicfit's inFrames: a time given in frames, which waits for the video's rate where the call gives a video and no fps. */
const musicFrames = (value: string) => musicWord(value) !== null && /^\s*\d+(?:\.\d+)?f\s*$/i.test(value);

/**
 * musicfit's build and check: each of length, hit and drop a time musicfit reads, and once none waits for the video's rate, length
 * 1 second to an hour and hit inside it with half a second after it. The check of the times together is length's.
 */
const musicTimes: Rule = ({ name, value, call }) => {
  if (typeof value !== 'string') return undefined;
  const fps = given(call, 'fps') !== undefined ? Number(given(call, 'fps')) : 30;
  const later = given(call, 'video') !== undefined && given(call, 'fps') === undefined;
  if (later && musicFrames(value)) return undefined;
  if (!Number.isFinite(musicTime(value, fps))) return `${name}: musicfit takes a time such as 32, 32.5s, 960f or 1:05, not ${shown(value)}.`;
  if (name !== 'length') return undefined;
  const times = ['length', 'hit', 'drop'].map(each => given(call, each));
  if (times.some(each => each !== undefined && ((later && musicFrames(each)) || !Number.isFinite(musicTime(each, fps))))) return undefined;
  const length = musicTime(value, fps);
  if (!(length >= 1 && length <= 3600)) return `length: musicfit takes 1 second to an hour, not ${shown(value)}.`;
  const hit = times[1] === undefined ? undefined : musicTime(times[1], fps);
  if (hit !== undefined && !(hit >= 0 && hit <= length)) return `hit: musicfit takes a hit inside length, 0 to ${length} s, not ${shown(times[1]!)}.`;
  if (hit !== undefined && hit > length - 0.5) return 'hit: musicfit takes a hit that leaves at least half a second after it, or the drop is not heard.';
  return undefined;
};

/** reframekit's reframekit.js parseTime: seconds, minutes and seconds, or hours, minutes and seconds, each field under 60. */
function frameTime(value: string): number {
  const text = value.trim();
  const under60 = (field: string) => (Number(field) < 60 ? Number(field) : NaN);
  let m;
  if ((m = /^(\d+(?:\.\d+)?)s?$/i.exec(text))) return Number(m[1]);
  if ((m = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(text))) return Number(m[1]) * 60 + under60(m[2]!);
  if ((m = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(text))) return Number(m[1]) * 3600 + under60(m[2]!) * 60 + under60(m[3]!);
  return NaN;
}
const frameTimeWords = (name: string, value: string) => `${name}: reframekit takes a time such as 30, 30.5s or 1:05, not ${shown(value)}.`;

// reframekit's lib/places.js: the places by name, the most places in one run, and a size's form.
const PLACE_NAMES = ['tiktok', 'reels', 'shorts', 'youtube', 'x', 'linkedin', 'feed', 'square'];
const MAX_PLACES = 12;

/**
 * reframekit's lib/places.js parsePlaces: places by name, all, or a size of even sides from 64 to 4096 pixels, from 1:4 to 4:1,
 * comma separated, at least one, each counted once, at most 12.
 */
const places: Rule = ({ name, value }) => {
  if (typeof value !== 'string') return undefined;
  const items = value.split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
  if (!items.length) return `${name}: reframekit takes places such as tiktok,reels or a size such as 1080x1350.`;
  const named = new Set<string>();
  for (const item of items) {
    if (item === 'all') {
      for (const place of PLACE_NAMES) named.add(place);
      continue;
    }
    if (!PLACE_NAMES.includes(item)) {
      const m = /^(\d{2,5})x(\d{2,5})$/.exec(item);
      if (!m) return `${name}: reframekit does not know ${shown(item)}: it takes ${PLACE_NAMES.join(', ')}, all, or a size such as 1080x1350.`;
      const width = Number(m[1]);
      const height = Number(m[2]);
      if (width % 2 || height % 2) return `${name}: ${shown(item)}: reframekit takes a width and a height that are even, as H.264 in 4:2:0 needs.`;
      if (width < 64 || height < 64 || width > 4096 || height > 4096) return `${name}: ${shown(item)}: reframekit takes 64 to 4096 pixels a side.`;
      if (width > 4 * height || height > 4 * width) return `${name}: ${shown(item)}: reframekit takes a shape from 1:4 to 4:1.`;
    }
    named.add(item);
  }
  if (named.size > MAX_PLACES) return `${name}: reframekit takes at most ${MAX_PLACES} places in one run, and was given ${named.size}.`;
  return undefined;
};

/** voiceoverfit's lib/cues.js parseTime: frames at fps, seconds, minutes and seconds, or hours, each field after the first under 60. */
function voiceTime(value: string, fps: number): number {
  const text = value.trim();
  let m;
  if ((m = /^(\d+(?:\.\d+)?)f$/i.exec(text))) return Number(m[1]) / fps;
  if ((m = /^(\d+(?:\.\d+)?)s?$/i.exec(text))) return Number(m[1]);
  if ((m = /^(\d+):([0-5]?\d(?:\.\d+)?)s?$/i.exec(text))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = /^(\d+):([0-5]?\d):([0-5]?\d(?:\.\d+)?)s?$/i.exec(text))) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return NaN;
}
/** voiceoverfit's lib/cues.js TIMES: a list of times, as the kit tells cues given as times from a file's name. */
const VOICE_TIME = '(?:\\d+:[0-5]?\\d(?::[0-5]?\\d)?(?:\\.\\d+)?[sS]?|\\d+(?:\\.\\d+)?[sSfF]?)';
const VOICE_TIMES = new RegExp(`^\\s*${VOICE_TIME}(?:\\s*,\\s*${VOICE_TIME})*\\s*$`);
/** voiceoverfit's inFrames. */
const voiceFrames = (value: string) => /^\s*\d+(?:\.\d+)?f\s*$/i.test(value);
const voiceTimeWords = (name: string, value: string, examples = '12, 12.5s, 375f, 1:05 or 1:30:00') => `${name}: voiceoverfit takes a time such as ${examples}, not ${shown(value)}.`;

/**
 * voiceoverfit's build of a fit: a time in frames waits for a rate where the call gives no fps; length 1 second to 30 minutes.
 * The hit with length is hit's rule.
 */
function fitLength(value: string, call: Record<string, unknown>): number | 'later' | undefined {
  const fps = given(call, 'fps') !== undefined ? Number(given(call, 'fps')) : undefined;
  if (fps === undefined && voiceFrames(value)) return 'later';
  const t = voiceTime(value, fps ?? 30);
  return Number.isFinite(t) ? t : undefined;
}

/** The rules a kit file's `rule` names, by kit and name. */
export const RULES: Record<string, Rule> = {
  // easybrandkit's easybrandkit.js build, normalizeUrl before any work, with broken punycode refused.
  'easybrandkit.url': address('easybrandkit', true),
  // easyfontkit's lib/kit.js normalizeUrl, as its build reads the address.
  'easyfontkit.url': address('easyfontkit'),
  // easyscreenshotkit's lib/shots.js parseAddress, before any page is opened, and the manifest's address (manifestTarget).
  'easyscreenshotkit.url': address('easyscreenshotkit'),
  'easyscreenshotkit.manifest': input => (typeof input.value === 'string' && /^https?:\/\//i.test(input.value) ? address('easyscreenshotkit')(input) : undefined),
  // easyscreenshotkit's lib/options.js build of a demo: a steps file says which pages to visit, so it takes no page or pages.
  'easyscreenshotkit.steps': ({ name, call }) => {
    const page = Object.hasOwn(call, 'page') ? call.page : undefined;
    const pages = given(call, 'pages');
    return (Array.isArray(page) && page.length > 0) || (pages !== undefined && pages !== '') ? `${name}: easyscreenshotkit's steps file says which pages a demo visits, so it takes no page and no pages.` : undefined;
  },
  // easyscreenshotkit's lib/options.js build: a language code of at most 35 characters.
  'easyscreenshotkit.lang': ({ name, value }) => {
    if (typeof value !== 'string' || !value) return undefined;
    return value.length > 35 || !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(value) ? `${name}: easyscreenshotkit takes a language code such as tr or pt-BR, not ${shown(value)}.` : undefined;
  },
  // easyscreenshotkit's lib/shots.js parseSizes, before any window is opened.
  'easyscreenshotkit.sizes': ({ name, value }) => {
    if (typeof value !== 'string') return undefined;
    const names = value.split(',').map(size => size.trim().toLowerCase()).filter(Boolean);
    if (!names.length) return `${name}: easyscreenshotkit takes at least one size.`;
    const sizes = new Set<string>();
    const wholes = new Set<string>();
    for (const size of names) {
      const m = /^(desktop|mobile|iphone|full|mobile-full|(\d{3,4})x(\d{3,4}))(?:@(\d+(?:\.\d+)?)x?)?$/.exec(size);
      if (!m) return `${name}: easyscreenshotkit takes desktop, mobile, iphone, full, mobile-full or WxH, each with an optional @scale, not ${shown(size)}.`;
      const scale = m[4] === undefined ? null : Number(m[4]);
      if (scale !== null && !(scale >= 0.5 && scale <= 4)) return `${name}: ${shown(size)}: easyscreenshotkit takes a scale from 0.5 to 4.`;
      if (m[1] === 'full' || m[1] === 'mobile-full') {
        if (wholes.has(m[1])) return `${name}: ${m[1]} is given twice.`;
        wholes.add(m[1]);
        continue;
      }
      let key = m[1]!;
      if (m[2] !== undefined) {
        const width = Number(m[2]);
        const height = Number(m[3]);
        if (width < 240 || width > 3840 || height < 240 || height > 3840) return `${name}: ${shown(size)}: easyscreenshotkit takes a width and a height from 240 to 3840.`;
        key = `${width}x${height}`;
      }
      if (sizes.has(key)) return `${name}: ${key} is given twice.`;
      sizes.add(key);
    }
    return undefined;
  },
  // easyscreenshotkit's lib/options.js build: each selector to hide, white space taken off its ends (lib/steps.js hideRefusal).
  'easyscreenshotkit.hide': ({ name, value }) => {
    for (const item of Array.isArray(value) ? value : []) {
      const why = hideProblem(item.trim());
      if (why) return `${name}: easyscreenshotkit takes CSS selectors, and ${shown(item.trim())} is not one: ${why}.`;
    }
    return undefined;
  },
  // easyscreenshotkit's lib/compose.js backdropOf, of a background given as text: one to three colours, none a word CSS takes for
  // any property.
  'easyscreenshotkit.background': ({ name, value, text }) => {
    if (typeof value !== 'string' || !text) return undefined;
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const colors = trimmed.split(/\s*,\s*(?![^()]*\))/);
    if (colors.length && colors.length <= 3 && colors.every(color => COLOR.test(color) && !WIDE.test(color))) return undefined;
    return `${name}: easyscreenshotkit takes a colour, two or three colours for a gradient, or a picture file, not ${shown(trimmed)}.`;
  },
  // launch-film's bin/launch-film.js build: the address a plan, the film in one go and stills of a site read (normaliseUrl).
  'launch-film.url': launchFilmAddress,
  'launch-film.source': input => (typeof input.value === 'string' && /^https?:\/\//i.test(input.value) ? launchFilmAddress(input) : undefined),
  // launch-film's src/check.js parseExpect: a size, a frame rate or both, each above 0.
  'launch-film.expect': ({ name, value }) => {
    if (typeof value !== 'string' || !value) return undefined;
    const m = /^(?:(\d+)\s*[x\u00d7]\s*(\d+))?\s*(?:@\s*(\d+(?:\.\d+)?))?$/i.exec(value.trim());
    if (!m || (!m[1] && !m[3])) return `${name}: launch-film takes a size and a frame rate like 1920x1080@30, not ${shown(value)}.`;
    if ([m[1], m[2], m[3]].some(part => part !== undefined && !(Number(part) > 0))) return `${name}: launch-film takes a size and a frame rate above 0, as in 1920x1080@30, not ${shown(value)}.`;
    return undefined;
  },
  // launch-film's src/check.js parseSeconds: a length like 30, or a range like 28-32.
  'launch-film.seconds': ({ name, value }) => {
    if (typeof value !== 'string' || value === '') return undefined;
    return /^(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?$/.test(value.trim()) ? undefined : `${name}: launch-film takes a length like 30, or a range like 28-32, not ${shown(value)}.`;
  },
  // launch-film's src/check.js parseAllow: stretches in seconds like 27-30, comma separated.
  'launch-film.allow': ({ name, value }) => {
    if (typeof value !== 'string' || !value) return undefined;
    const bad = value.split(',').map(item => item.trim()).filter(Boolean).find(item => !/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/.test(item));
    return bad === undefined ? undefined : `${name}: launch-film takes stretches in seconds, like 27-30, not ${shown(bad)}.`;
  },
  // musicfit's musicfit.js build and check.
  'musicfit.time': musicTimes,
  // musicfit's build: video_sound says what becomes of the video's own sound, so it goes with video.
  'musicfit.video_sound': ({ name, call }) => (given(call, 'video') === undefined ? `${name}: musicfit takes video_sound only with video.` : undefined),
  // reframekit's reframekit.js build: a pad by name or a colour, #0f172a or 0f172a, and brand with a brand kit.
  'reframekit.pad': ({ name, value, call }) => {
    if (typeof value !== 'string') return undefined;
    const pad = value.trim().toLowerCase();
    if (['blur', 'black', 'white', 'brand'].includes(pad)) {
      return pad === 'brand' && given(call, 'brand') === undefined ? `${name}: reframekit pads with the brand only with brand, an easybrandkit folder.` : undefined;
    }
    if (/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.test(pad) && (/^#/.test(pad) || /^[0-9a-f]{6}$/.test(pad))) return undefined;
    return `${name}: reframekit takes blur, black, white, brand or a color like #0f172a or 0f172a, not ${shown(value)}.`;
  },
  // reframekit's build: seconds a time from 1 second to 12 hours.
  'reframekit.seconds': ({ name, value }) => {
    if (typeof value !== 'string') return undefined;
    const t = frameTime(value);
    if (!Number.isFinite(t)) return frameTimeWords(name, value);
    return t >= 1 && t <= 43200 ? undefined : `${name}: reframekit takes 1 second to 12 hours, not ${shown(value)}.`;
  },
  // reframekit's build: cover a moment of the video, at most 12 hours in.
  'reframekit.cover': ({ name, value }) => {
    if (typeof value !== 'string') return undefined;
    const t = frameTime(value);
    if (!Number.isFinite(t)) return frameTimeWords(name, value);
    return t <= 43200 ? undefined : `${name}: reframekit takes a moment of the video, at most 12 hours in, not ${shown(value)}.`;
  },
  // reframekit's lib/places.js parsePlaces, as its build reads for.
  'reframekit.for': places,
  // reframekit's build: crop already holds each window's mode and the shots.
  'reframekit.crop': ({ name, call }) => {
    const mode = given(call, 'mode');
    if (mode !== undefined && mode.toLowerCase() !== 'fit') return `${name}: reframekit's crop already says each window's mode, so it takes no mode but fit.`;
    if (given(call, 'cuts') || given(call, 'steps')) return `${name}: reframekit's crop already holds the shots, so it takes no cuts and no steps.`;
    return undefined;
  },
  // voiceoverfit's voiceoverfit.js build of a fit: length a time from 1 second to 30 minutes.
  'voiceoverfit.fit-length': ({ name, value, call }) => {
    if (typeof value !== 'string') return undefined;
    const t = fitLength(value, call);
    if (t === 'later') return undefined;
    if (t === undefined) return voiceTimeWords(name, value);
    return t >= 1 && t <= 1800 ? undefined : `${name}: voiceoverfit takes 1 second to 30 minutes, not ${shown(value)}.`;
  },
  // voiceoverfit's build of a clean: length in seconds, minutes or hours, from 1 second to 4 hours, never in frames.
  'voiceoverfit.clean-length': ({ name, value }) => {
    if (typeof value !== 'string') return undefined;
    if (voiceFrames(value)) return `${name}: voiceoverfit's clean takes seconds, like 30, minutes, like 1:05, or hours, like 1:30:00, not frames (${shown(value)}).`;
    const t = voiceTime(value, 30);
    if (!Number.isFinite(t)) return voiceTimeWords(name, value, '30, 12.5, 1:05 or 1:30:00');
    return t >= 1 && t <= 14400 ? undefined : `${name}: voiceoverfit takes 1 second to 4 hours, not ${shown(value)}.`;
  },
  // voiceoverfit's build of a fit: cues given as times, each at most 30 minutes in and none before the one ahead of it, those in
  // frames read once the rate is known where the call gives no fps.
  'voiceoverfit.cues': ({ name, value, call, text }) => {
    if (typeof value !== 'string' || !text || !VOICE_TIMES.test(value)) return undefined;
    const fps = given(call, 'fps');
    const items = value.split(',').map(item => item.trim());
    const known = items.map(item => (fps === undefined && voiceFrames(item) ? null : voiceTime(item, fps === undefined ? 30 : Number(fps))));
    const far = known.find(t => t !== null && t > 1800);
    if (far !== undefined && far !== null) return `${name}: voiceoverfit places voice on up to 1800 s (30 minutes) of video, and the cues reach ${Math.ceil(Math.round(far * 1000) / 100) / 10} s.`;
    for (let i = 1; i < items.length; i++) {
      if (known[i] === null || known[i - 1] === null) continue;
      if (known[i]! < known[i - 1]!) return `${name}: voiceoverfit takes cues in the order of time, and they go back at ${shown(items[i]!)}.`;
    }
    return undefined;
  },
  // voiceoverfit's build of a fit: hit places the music's drop, so it goes with music, and leaves half a second before length.
  'voiceoverfit.hit': ({ name, value, call }) => {
    if (typeof value !== 'string') return undefined;
    if (given(call, 'music') === undefined) return `${name}: voiceoverfit places the music's drop at hit, so it takes hit only with music.`;
    const hit = fitLength(value, call);
    if (hit === 'later') return undefined;
    if (hit === undefined) return voiceTimeWords(name, value);
    const lengthText = given(call, 'length');
    const length = lengthText === undefined ? undefined : fitLength(lengthText, call);
    return typeof length === 'number' && length >= 1 && length <= 1800 && hit > length - 0.5 ? `${name}: voiceoverfit takes a hit that leaves at least half a second before length.` : undefined;
  },
  // easycaptionkit's easycaptionkit.js build: a colour like #ffd23f, white space taken off its ends.
  'easycaptionkit.highlight': ({ name, value }) => {
    if (typeof value !== 'string') return undefined;
    return /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim()) ? undefined : `${name}: easycaptionkit takes a color like #ffd23f, not ${shown(value)}.`;
  },
  // easycaptionkit's easycaptionkit.js build: a font family name as it reads one, without the white space and a quote mark at
  // each end, that is not empty and holds no control character, no character that does not show and none of ; { } < >. Its 100
  // characters are the parameter's mostUnits.
  'easycaptionkit.font': ({ name, value }) => {
    if (typeof value !== 'string') return undefined;
    const font = value.trim().replace(/^["']|["']$/g, '');
    if (font && !FONT_REFUSED.test(font)) return undefined;
    return `${name}: easycaptionkit takes a font family name, like Inter: not empty once the white space and a quote mark at each end are off, with no control character, no character that does not show, like a zero width space, and none of ; { } < >.`;
  },
};

/** The names of the rules, for the check of a kit file as it loads. */
export const RULE_NAMES = new Set(Object.keys(RULES));
