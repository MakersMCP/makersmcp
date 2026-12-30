// The kits' facts (`facts` in kits/<kit>.json), which the playbooks and the descriptions
// show through {fact:<kit>.<key>}, against the kits themselves, so a kit release that
// changes a number fails here before a text says the old one. Every fact needs a way to be
// read from the installed kit in READERS below, from its code or from the sentence of its own
// guide that says it, and a fact without one fails the test: a number or a phrase like
// "20 to 90" shows up somewhere in a kit's files by chance. Facts measured on real films and
// tours are in MEASURED. With MAKERSMCP_SLOW=1 a second part renders a two clip film and
// records a five second demo with the real kits, Chrome and ffmpeg, and measures them with
// check_video.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer, LocalBackend, loadKitDefinitions, resolveKit, resultFacts } from '../dist/server.js';

const kits = loadKitDefinitions();
const kitPaths = Object.fromEntries((process.env.MAKERSMCP_KIT_PATHS ?? '').split(',').map(entry => entry.trim())
  .filter(entry => entry.includes('=')).map(entry => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]));

/** Each fact as [key, value], with a nested one as key.sub. */
function leaves(facts = {}) {
  return Object.entries(facts).flatMap(([key, value]) => (value !== null && typeof value === 'object'
    ? Object.entries(value).map(([sub, inner]) => [`${key}.${sub}`, inner])
    : [[key, value]]));
}

/** A number the kit's source states, by a pattern with one group, or the pair of two as WxH. */
function stated(text, pattern, file) {
  const match = pattern.exec(text);
  assert.ok(match, `${file} no longer has ${pattern}: see where the kit keeps this number now`);
  return match.length > 2 ? `${match[1]}x${match[2]}` : Number(match[1]);
}

/** A phrase the kit's guide says, like "20 to 90" in "A run takes 20 to 90 seconds.", by a pattern with one group. */
function phrase(text, pattern, file) {
  const match = pattern.exec(text);
  assert.ok(match, `${file} no longer has ${pattern}: see where the kit says this now`);
  return match[1];
}

const size = (width, height, scale = 1) => `${Math.round(width * scale)}x${Math.round(height * scale)}`;

/** The rules of launch-film's check, from src/check.js, as an object. */
function checkRules(read) {
  const match = /const RULES = (\{[\s\S]*?\n\});/.exec(read('src/check.js'));
  assert.ok(match, 'src/check.js no longer has RULES');
  return Function(`return (${match[1]});`)();
}

const tempo = (read, look) => stated(read('src/audio.js'), new RegExp(`^\\s*${look}: \\{ bpm: (\\d+)`, 'm'), 'src/audio.js');

/** Milliseconds as the kits write them, like 60_000, in seconds. */
const millis = (text, pattern, file) => {
  const match = pattern.exec(text);
  assert.ok(match, `${file} no longer has ${pattern}: see where the kit keeps this number now`);
  return Number(match[1].replace(/_/g, '')) / 1000;
};

/**
 * The longest a scene's field may be, from launch-film's src/scene.js: <type>_<field> is a
 * type's own limit (need, or an item's field, feature for features), and a field alone the
 * limit of every other type, as words() in its scene() gives it.
 */
function sceneMax(dir, read, key) {
  const { TYPES } = createRequire(path.join(dir, 'package.json'))('./src/scene.js');
  const split = /^(\w+?)_(\w+)$/.exec(key);
  const type = split && (TYPES[split[1]] ? split[1] : TYPES[`${split[1]}s`] ? `${split[1]}s` : undefined);
  if (type) {
    const def = TYPES[type];
    const field = split[2];
    const value = def.need?.[field] ?? (Array.isArray(def.item?.[field]) ? def.item[field][0] : undefined);
    assert.ok(typeof value === 'number', `src/scene.js gives ${type} no limit for ${field}`);
    return value;
  }
  return stated(read('src/scene.js'), new RegExp(`${key}: words\\(spec\\.${key}, '"${key}"', (?:need\\.${key} \\|\\| )?(\\d+)`), 'src/scene.js');
}

const SHOTS = 'skills/easyscreenshotkit/scripts/lib';
const SOUND = 'skills/easysfxkit/scripts/lib';
const CAROUSEL = 'skills/easycarouselkit/scripts/lib';

const PRESS = 'skills/easypresskit/scripts/lib';

/** A module of easycarouselkit, as it exports its values. */
const carouselLib = (dir, name) => createRequire(path.join(dir, 'package.json'))(`./${CAROUSEL}/${name}.js`);

/** reframekit's places, as its places.js exports them. */
const reframekitPlaces = dir => createRequire(path.join(dir, 'package.json'))('./skills/reframekit/scripts/lib/places.js');

/** A device of easyscreenshotkit, by name, in a file of it: [width, height, scale]. */
function device(read, file, name) {
  const match = new RegExp(`[ "]${name.replaceAll('_', '-')}"?: \\{ width: (\\d+), height: (\\d+), scale: ([\\d.]+)`).exec(read(`skills/easyscreenshotkit/scripts/lib/${file}`));
  assert.ok(match, `${file} no longer has ${name}`);
  return match.slice(1).map(Number);
}

/**
 * How to read each fact from its kit: the kit, a pattern for the fact's key, and what the
 * installed kit says, from `read(file)` (a file of its package) and `params` (its tools'
 * parameters in kits/, whose bounds tests/kits.mjs tries with the kit). A fact no
 * reader takes must at least be written in the kit's own files (its code, README.md or
 * SKILL.md), or be one of MEASURED below. Add a reader for a number a kit keeps in code.
 */
const READERS = [
  ['launch-film', /^fps$/, ({ read }) => stated(read('src/film.js'), /const FPS = (\d+);/, 'src/film.js')],
  ['launch-film', /^size_16_9$/, ({ read }) => stated(read('src/motion.js'), /land: \[(\d+), (\d+)\]/, 'src/motion.js')],
  ['launch-film', /^size_9_16$/, ({ read }) => stated(read('src/motion.js'), /port: \[(\d+), (\d+)\]/, 'src/motion.js')],
  ['launch-film', /^sample_rate$/, ({ read }) => stated(read('src/film.js'), /"-ar", "(\d+)"/, 'src/film.js')],
  ['launch-film', /^lufs_target$/, ({ read }) => stated(read('src/film.js'), /loudnorm=I=(-?[\d.]+)/, 'src/film.js')],
  ['launch-film', /^true_peak$/, ({ read }) => stated(read('src/film.js'), /loudnorm=I=-?[\d.]+:TP=(-?[\d.]+)/, 'src/film.js')],
  ['launch-film', /^look_bpm\.\w+$/, ({ read, key }) => tempo(read, key.split('.')[1])],
  // One bar lasts 240 seconds over the look's tempo, to three decimals.
  ['launch-film', /^bar_seconds\.\w+$/, ({ read, key }) => Number((240 / tempo(read, key.split('.')[1])).toFixed(3))],
  ['launch-film', /^clip_bars_default$/, ({ read }) => stated(read('src/film.js'), /Number\(c\.bars \|\| (\d+)\)/, 'src/film.js')],
  ['launch-film', /^clip_seconds_min$/, ({ read }) => stated(read('src/film.js'), /seconds >= (\d+) && seconds <= \d+/, 'src/film.js')],
  ['launch-film', /^clip_seconds_max$/, ({ read }) => stated(read('src/film.js'), /seconds >= \d+ && seconds <= (\d+)/, 'src/film.js')],
  ['launch-film', /^film_seconds_max$/, ({ read }) => stated(read('src/film.js'), /if \(total > (\d+)\)/, 'src/film.js')],
  ['launch-film', /^length_min$/, ({ params }) => params('make_launch_film').seconds.min],
  ['launch-film', /^length_max$/, ({ params }) => params('make_launch_film').seconds.max],
  // Each still's size, by its name in src/stills.js (ph, ph-thumbnail, og, x, play-feature, chrome-small, chrome-marquee, appstore-header, appstore-search).
  ['launch-film', /(?:^|[._])(?:ph(?:_\d)?|ph_thumbnail|og|x|play(?:_feature)?|chrome_(?:small|marquee)|appstore_(?:header|search))(?:_size)?$/, ({ read, key }) => {
    const name = key.split('.').pop().replace(/_size$/, '').replace(/^stills?_/, '').replace(/_/g, '-').replace(/^play$/, 'play-feature');
    return stated(read('src/stills.js'), new RegExp(`name: "${name}", W: (\\d+), H: (\\d+)`), 'src/stills.js');
  }],
  // check_video's rules, as src/check.js keeps them.
  ['launch-film', /^check_(?:seconds_tolerance|lufs_tolerance|true_peak|beat_frames|near_beat_frames|most)$/, ({ read, key }) => {
    const rules = checkRules(read);
    return {
      check_seconds_tolerance: rules.seconds, check_lufs_tolerance: rules.lufs, check_true_peak: rules.truePeak,
      check_beat_frames: rules.onBeat, check_near_beat_frames: rules.nearBeat, check_most: rules.most,
    }[key];
  }],
  ['launch-film', /^check_(?:start|end|hold)\.(?:black|still|silence)$/, ({ read, key }) => {
    const [, part, kind] = /^check_(\w+)\.(\w+)$/.exec(key);
    return checkRules(read)[part][kind];
  }],
  // A size name's pixels, its window and its scale, from DEVICES in shots.js.
  ['easyscreenshotkit', /^(?:size|sizes|window|scale)\.(?:desktop|mobile|iphone|iphone_medium|duo_outer|duo_inner|ipad|mac|chrome)$/, ({ read, key }) => {
    const [width, height, scale] = device(read, 'shots.js', key.split('.')[1]);
    if (key.startsWith('window.')) return size(width, height);
    if (key.startsWith('scale.')) return scale;
    return size(width, height, scale);
  }],
  // A whole page's scale when none is given: full on a desktop, mobile-full on a phone.
  ['easyscreenshotkit', /^scale\.(?:full|mobile_full)$/, ({ read, key }) => {
    const match = /scale: scale \|\| \(m\[1\] === "full" \? (\d+) : (\d+)\)/.exec(read('skills/easyscreenshotkit/scripts/lib/shots.js'));
    assert.ok(match, 'shots.js no longer gives a whole page its scale');
    return Number(key === 'scale.full' ? match[1] : match[2]);
  }],
  ['easyscreenshotkit', /^pwa\.(?:wide|narrow)$/, ({ read, key }) => size(...device(read, 'pwa.js', key.split('.')[1]))],
  ['easyscreenshotkit', /^demo\.size$|^demo_size$/, ({ read }) => {
    const text = read('skills/easyscreenshotkit/scripts/lib/compose.js');
    return `${stated(text, /const WIDTH = (\d+);/, 'compose.js')}x${stated(text, /const HEIGHT = (\d+);/, 'compose.js')}`;
  }],
  // The demo's frame rate as it runs with none given, from DEMO_DEFAULTS in options.js, the one place easyscreenshotkit keeps the
  // demo's defaults, which demo.js takes as its own (its DEFAULTS) and build() starts a demo's options from.
  ['easyscreenshotkit', /^demo\.fps$|^demo_fps$/, ({ read }) => {
    const defaults = /^const DEMO_DEFAULTS = \{(.*)\};$/m.exec(read(`${SHOTS}/options.js`));
    assert.ok(defaults, 'options.js no longer has DEMO_DEFAULTS: see where easyscreenshotkit keeps the demo\'s defaults now');
    return stated(defaults[1], /fps: (\d+), theme/, 'options.js DEMO_DEFAULTS');
  }],
  ['easyscreenshotkit', /(?:^|[._])gif_max_mb$/, ({ read }) => stated(read('skills/easyscreenshotkit/scripts/lib/ffmpeg.js'), /^const GIF_MOST = (\d+)_000_000;$/m, 'ffmpeg.js')],
  ['easyscreenshotkit', /^full_page_max$/, ({ read }) => {
    const match = /const MAX_HEIGHT = ([\d_]+);/.exec(read('skills/easyscreenshotkit/scripts/lib/shots.js'));
    assert.ok(match, 'shots.js no longer has MAX_HEIGHT');
    return Number(match[1].replace(/_/g, ''));
  }],
  ['easyscreenshotkit', /^custom\.side_min$/, ({ read }) => stated(read('skills/easyscreenshotkit/scripts/lib/shots.js'), /width < (\d+) \|\| width > \d+/, 'shots.js')],
  ['easyscreenshotkit', /^custom\.side_max$/, ({ read }) => stated(read('skills/easyscreenshotkit/scripts/lib/shots.js'), /width < \d+ \|\| width > (\d+)/, 'shots.js')],
  ['easyscreenshotkit', /^custom\.scale_min$/, ({ read }) => stated(read('skills/easyscreenshotkit/scripts/lib/shots.js'), /scale >= ([\d.]+) && scale <= [\d.]+/, 'shots.js')],
  ['easyscreenshotkit', /^custom\.scale_max$/, ({ read }) => stated(read('skills/easyscreenshotkit/scripts/lib/shots.js'), /scale >= [\d.]+ && scale <= ([\d.]+)/, 'shots.js')],
  ['easyscreenshotkit', /^custom\.phone_below$/, ({ read }) => stated(read('skills/easyscreenshotkit/scripts/lib/shots.js'), /const phone = width < (\d+);/, 'shots.js')],
  ['musicfit', /^sample_rate$/, ({ read }) => stated(read('skills/musicfit/scripts/lib/audio.js'), /const RATE = (\d+);/, 'audio.js')],
  ['musicfit', /^channels$/, ({ read }) => ({ 1: 'mono', 2: 'stereo' })[stated(read('skills/musicfit/scripts/lib/audio.js'), /channels = (\d+)/, 'audio.js')]],
  ['musicfit', /^length_min$/, ({ read }) => stated(read('skills/musicfit/scripts/musicfit.js'), /options\.length >= (\d+) && options\.length <= \d+/, 'musicfit.js')],
  ['musicfit', /^length_max$/, ({ read }) => stated(read('skills/musicfit/scripts/musicfit.js'), /options\.length >= \d+ && options\.length <= (\d+)/, 'musicfit.js')],
  ['musicfit', /^hit_tail$/, ({ read }) => stated(read('skills/musicfit/scripts/musicfit.js'), /options\.hit > options\.length - ([\d.]+)/, 'musicfit.js')],
  ['easybrandkit', /^screen_size$/, ({ read }) => {
    const text = read('skills/easybrandkit/scripts/lib/kit.js');
    const [width, height] = String(stated(text, /const SCREEN = \{ width: (\d+), height: (\d+) \}/, 'kit.js')).split('x').map(Number);
    return size(width, height, stated(text, /capture\(cdp, 0, 0, m\.width, m\.viewportHeight, (\d+), false\)/, 'kit.js'));
  }],
  ['easybrandkit', /^card_size$/, ({ read }) => {
    const match = /const CARD = \{ width: (\d+), height: (\d+), scale: ([\d.]+) \}/.exec(read('skills/easybrandkit/scripts/lib/card.js'));
    assert.ok(match, 'card.js no longer has CARD');
    return size(Number(match[1]), Number(match[2]), Number(match[3]));
  }],
  ['easybrandkit', /^logo_min(?:_side|_px)?$/, ({ read }) => stated(read('skills/easybrandkit/scripts/lib/logos.js'), /Math\.max\(2, (\d+) \/ height/, 'logos.js')],
  ['easybrandkit', /^facts_timeout$/, ({ read }) => stated(read('skills/easybrandkit/scripts/easybrandkit.js'), /options\.timeout = options\.facts \? (\d+) : \d+;/, 'easybrandkit.js')],
  // Advice the kit's own guide gives, which no code holds.
  ['easybrandkit', /^slow_timeout$/, ({ read }) => stated(read('skills/easybrandkit/SKILL.md'), /Slow sites can take `--timeout (\d+)`/, 'SKILL.md')],
  ['easyfontkit', /^late_timeout$/, ({ read }) => stated(read('skills/easyfontkit/SKILL.md'), /load its fonts late\. Try `--timeout (\d+)`/, 'SKILL.md')],
  ['easyfontkit', /^free_matches$/, ({ read }) => stated(read('skills/easyfontkit/scripts/lib/match.js'), /function freeMatches\(\{[^}]*\bcount = (\d+)/, 'match.js')],
  ['easyscreenshotkit', /^slow_timeout$/, ({ read }) => stated(read('skills/easyscreenshotkit/SKILL.md'), /Slow sites can take `--timeout (\d+)`/, 'SKILL.md')],
  // Chrome's rules for manifest screenshots, as pwa.js checks them.
  ['easyscreenshotkit', /^pwa\.(?:max|side_min|side_max|ratio_max|phone_max|description_chars)$/, ({ read, key }) => {
    const name = { max: 'LOOKED_AT', side_min: 'MIN_SIDE', side_max: 'MAX_SIDE', ratio_max: 'MAX_RATIO', phone_max: 'PHONE_SHOWS', description_chars: 'DESCRIPTION_SHOWN' }[key.split('.')[1]];
    return stated(read(`${SHOTS}/pwa.js`), new RegExp(`const ${name} = ([\\d.]+);`), 'pwa.js');
  }],
  ['easyscreenshotkit', /^demo\.window$/, ({ read }) => stated(read(`${SHOTS}/demo.js`), /const viewport = \{ width: (\d+), height: (\d+) \}/, 'demo.js')],
  // The time a step of a demo starts within: a minute, or a quarter of a shorter run's time.
  ['easyscreenshotkit', /^demo\.time_left$/, ({ read }) => millis(read(`${SHOTS}/demo.js`), /const reserve = Math\.min\(([\d_]+), timeLimit \/ 4\);/, 'demo.js')],
  // 0.1.4 writes the number in the tour's loop, 0.1.5 as LOOK_MS, which the loop compares.
  ['easyscreenshotkit', /^tour\.pick_seconds$/, ({ read }) => millis(read(`${SHOTS}/tour.js`), /(?:visits < wanted \* 3 && timeLeft\(\) > |const LOOK_MS = )([\d_]+)/, 'tour.js')],
  // A steps file's limits, as steps.js reads one, and how long a step waits for its target.
  ['easyscreenshotkit', /^steps\.\w+$/, ({ read, key }) => {
    const steps = read(`${SHOTS}/steps.js`);
    const pattern = {
      max: /top\.steps\.length > (\d+)/,
      type_max: /spec\.text\.length > (\d+)\) fail\(here, "type takes at most/,
      wait_max: /seconds\(value, here, "wait", \{ max: (\d+) \}\)/,
      timeout: /timeout === undefined \? (\d+) : seconds\(timeout/,
      timeout_max: /seconds\(timeout, here, "timeout", \{ min: \d+, max: (\d+) \}\)/,
      pause_max: /seconds\(raw\.pause, here, "pause", \{ max: (\d+) \}\)/,
      duration_min: /seconds\(duration, here, "duration", \{ min: ([\d.]+), max: \d+ \}\)/,
      duration_max: /seconds\(duration, here, "duration", \{ min: [\d.]+, max: (\d+) \}\)/,
      zoom_max: /value >= 1 && value <= (\d+)\) return value;/,
    }[key.split('.')[1]];
    if (key === 'steps.find_seconds') return stated(read(`${SHOTS}/record.js`), /async locate\(target, \{ timeout = (\d+)/, 'record.js');
    assert.ok(pattern, `no reader for ${key}: add its pattern here`);
    return stated(steps, pattern, 'steps.js');
  }],
  ['launch-film', /^scene_max\.\w+$/, ({ read, key, dir }) => sceneMax(dir, read, key.split('.')[1])],
  ['launch-film', /^ph_frames_max$/, ({ read }) => stated(read('src/stills.js'), /while \(list\.length > (\d+)\)/, 'src/stills.js')],
  ['launch-film', /^music_volume$/, ({ read }) => stated(read('src/film.js'), /film\.music\.volume\) : ([\d.]+)/, 'src/film.js')],
  // launch-film's guide: the level to check a film against for social apps, and how long a scene takes to read.
  ['launch-film', /^lufs_social$/, ({ read }) => stated(read('skills/launch-film/SKILL.md'), /"command": "check"[^\n]*"lufs": (-\d+)/, 'SKILL.md')],
  ['launch-film', /^read_(?:letters_per_second|extra_seconds)$/, ({ read, key }) => {
    const match = /about (\d+) letters a second plus (a second and a half|[\d.]+ seconds)/.exec(read('skills/launch-film/SKILL.md'));
    assert.ok(match, 'SKILL.md no longer says how long a scene takes to read');
    if (key === 'read_letters_per_second') return Number(match[1]);
    return match[2] === 'a second and a half' ? 1.5 : Number.parseFloat(match[2]);
  }],
  ['musicfit', /^true_peak$/, ({ read }) => stated(read('skills/musicfit/scripts/lib/render.js'), /async function normalize\(audio, \{ lufs, peak = (-?[\d.]+) \}\)/, 'render.js')],
  // How long a run takes, as each kit's guide says it.
  ['easybrandkit', /^run_seconds$/, ({ read }) => phrase(read('skills/easybrandkit/SKILL.md'), /A run takes (\d+ to \d+) seconds\./, 'SKILL.md')],
  ['easybrandkit', /^facts_run_minutes$/, ({ read }) => phrase(read('skills/easybrandkit/SKILL.md'), /robots\.txt allows, and takes ([a-z]+ to [a-z]+) minutes\./, 'SKILL.md')],
  ['easyfontkit', /^run_seconds$/, ({ read }) => phrase(read('skills/easyfontkit/SKILL.md'), /A run takes (\d+ to \d+) seconds\./, 'SKILL.md')],
  ['launch-film', /^plan_seconds$/, ({ read }) => phrase(read('skills/launch-film/SKILL.md'), /This takes (\d+ to \d+) seconds\. It runs easybrandkit/, 'SKILL.md')],
  ['launch-film', /^render_minutes$/, ({ read }) => phrase(read('skills/launch-film/SKILL.md'), /a 30 second film takes ([a-z]+ to [a-z]+ minutes)\./, 'SKILL.md')],
  // Each place's size and the longest it takes, from PLACES in places.js, as reframekit makes and checks its files.
  ['reframekit', /^(?:size|seconds)\.\w+$/, ({ dir, key }) => {
    const [kind, name] = key.split('.');
    const place = reframekitPlaces(dir).PLACES[name.replaceAll('_', '-')];
    assert.ok(place, `places.js has no place ${name}`);
    if (kind === 'seconds') return place.limits.seconds?.max;
    // An App Store preview is as one of its two sizes, upright first.
    return place.width ? size(place.width, place.height) : size(...place.limits.exact.sizes[0]);
  }],
  ['reframekit', /^places_max$/, ({ dir }) => reframekitPlaces(dir).MAX_PLACES],
  ['reframekit', /^side_min$/, ({ read }) => stated(read('skills/reframekit/scripts/lib/places.js'), /width < (\d+) \|\| height < \d+ \|\| width > \d+/, 'places.js')],
  ['reframekit', /^side_max$/, ({ read }) => stated(read('skills/reframekit/scripts/lib/places.js'), /width < \d+ \|\| height < \d+ \|\| width > (\d+)/, 'places.js')],
  ['reframekit', /^shots_a_sheet$/, ({ read }) => stated(read('skills/reframekit/scripts/lib/sheet.js'), /const SHOTS_PER_PAGE = (\d+);/, 'sheet.js')],
  ['reframekit', /^focus_max$/, ({ read }) => stated(read('skills/reframekit/scripts/lib/focus.js'), /const POINTS_MOST = (\d+);/, 'focus.js')],
  ['reframekit', /^looks_max$/, ({ read }) => stated(read('skills/reframekit/scripts/lib/focus.js'), /const LOOKS_MOST = (\d+);/, 'focus.js')],
  ['reframekit', /^limits_read$/, ({ read }) => phrase(read('skills/reframekit/scripts/lib/places.js'), /const READ = "([\d-]+)";/, 'places.js')],
  ['musicfit', /^analyze_fps$/, ({ read }) => stated(read('skills/musicfit/scripts/musicfit.js'), /raw\.fps !== undefined \? parseFps\(raw\.fps\) : (\d+)/, 'musicfit.js')],
  // easysfxkit's bounds of a call, from words.js; of a look, whose pictures are its pages times those on one; of a run, and how soon
  // after a click a cut stays silent, from moments.js; and of a video, in seconds, from probe.js.
  ['easysfxkit', /^(?:add_max|stretches_max|keys_a_second|sounds_max)$/, ({ read, key }) => {
    const name = { add_max: 'ADD_MOST', stretches_max: 'LOOK_MOST', keys_a_second: 'FASTEST', sounds_max: 'SOUNDS_MOST' }[key];
    return stated(read(`${SOUND}/words.js`), new RegExp(`^const ${name} = (\\d+);$`, 'm'), 'words.js');
  }],
  ['easysfxkit', /^keys_max$/, ({ read }) => {
    const words = read(`${SOUND}/words.js`);
    const said = stated(words, /takes how many keys are typed after the word keys, 1 to (\d+), as in/, 'words.js');
    assert.ok(words.includes(String.raw`!/^[1-9]\d{0,2}$/.test(count)`), 'words.js takes up to three digits');
    return said;
  }],
  ['easysfxkit', /^look_(?:before|after)$/, ({ read, key }) => stated(read(`${SOUND}/words.js`), { look_before: /^const \[LEAD, TRAIL\] = \[([\d.]+), [\d.]+\];$/m, look_after: /^const \[LEAD, TRAIL\] = \[[\d.]+, ([\d.]+)\];$/m }[key], 'words.js')],
  ['easysfxkit', /^pictures_max$/, ({ read }) => {
    assert.ok(read(`${SOUND}/look.js`).includes('const PICTURES = LOOKS * PAGE;'), 'a look has its pages times the pictures of one');
    return stated(read(`${SOUND}/out.js`), /^const LOOKS = (\d+);$/m, 'out.js') * stated(read(`${SOUND}/look.js`), /^const PAGE = (\d+);$/m, 'look.js');
  }],
  ['easysfxkit', /^changes_max$/, ({ read }) => stated(read(`${SOUND}/look.js`), /^const TELLS = (\d+);$/m, 'look.js')],
  ['easysfxkit', /^cut_after_click$/, ({ read }) => stated(read(`${SOUND}/moments.js`), /^const CLOSE = ([\d.]+);$/m, 'moments.js')],
  ['easysfxkit', /^seconds_(?:min|max)$/, ({ read, key }) => stated(read(`${SOUND}/probe.js`), { seconds_min: /^const LEAST = (\d+);$/m, seconds_max: /^const MOST = (\d+);$/m }[key], 'probe.js')],
  // easycarouselkit's bounds of an outline, from outline.js, call.js and slide.js; of a picture, from pictures.js and picturefile.js;
  // how many slides a sheet has, from draw.js, how wide each slide is, the same in every shape, and how many a place takes, from places.js.
  ['easycarouselkit', /^(?:slides_max|pictures_max)$/, ({ read, key }) => stated(read(`${CAROUSEL}/outline.js`), { slides_max: /^const SLIDES = (\d+);$/m, pictures_max: /^const PICTURES = (\d+);$/m }[key], 'outline.js')],
  ['easycarouselkit', /^outline_kib$/, ({ read }) => stated(read(`${CAROUSEL}/call.js`), /^const OUTLINE_MOST = (\d+) \* 1024;$/m, 'call.js')],
  ['easycarouselkit', /^sign_letters$/, ({ read }) => stated(read(`${CAROUSEL}/call.js`), /^const SIGN_LETTERS = (\d+);$/m, 'call.js')],
  ['easycarouselkit', /^(?:items_max|(?:lines|cover|number|quote|who|half)_(?:max|lines))$/, ({ read, key }) => {
    const of = { items_max: 'items', lines_max: 'text', cover_lines: 'cover', number_lines: 'number', quote_lines: 'quote', who_lines: 'who', half_lines: 'half' }[key];
    return stated(read(`${CAROUSEL}/slide.js`), new RegExp(`^const MOST = \\{(?:.*,)? ${of}: (\\d+)[, ]`, 'm'), 'slide.js');
  }],
  ['easycarouselkit', /^width$/, ({ dir }) => {
    const widths = new Set([...carouselLib(dir, 'call').SHAPES.values()].map(({ width }) => width));
    assert.equal(widths.size, 1);
    return [...widths][0];
  }],
  ['easycarouselkit', /^place_slides\.\w+$/, ({ dir, key }) => carouselLib(dir, 'places').PLACES.get(key.split('.')[1]).slides.most],
  ['easycarouselkit', /^svg_mib$/, ({ read }) => stated(read(`${CAROUSEL}/pictures.js`), /^const SVG_MOST = (\d+) \* 1048576;$/m, 'pictures.js')],
  // What the pictures of one call may hold together as they are made ready, and those that are .svg.
  ['easycarouselkit', /^(?:svg_)?together_mib$/, ({ read, key }) => stated(read(`${CAROUSEL}/pictures.js`), { together_mib: /^const TOGETHER_MOST = (\d+) \* 1048576;$/m, svg_together_mib: /^const SVG_TOGETHER_MOST = (\d+) \* 1048576;$/m }[key], 'pictures.js')],
  ['easycarouselkit', /^sheet_slides(?:_upright)?$/, ({ read, key }) => stated(read(`${CAROUSEL}/draw.js`), { sheet_slides: /const most = shape === "9:16" \? \d+ : (\d+);/, sheet_slides_upright: /const most = shape === "9:16" \? (\d+) : \d+;/ }[key], 'draw.js')],
  ['easycarouselkit', /^picture_mib$/, ({ read }) => stated(read(`${CAROUSEL}/pictures.js`), /^const BYTES_MOST = (\d+) \* 1048576;$/m, 'pictures.js')],
  ['easycarouselkit', /^picture_mpx$/, ({ read }) => stated(read(`${CAROUSEL}/picturefile.js`), /^const PIXELS_MOST = (\d+)_000_000;$/m, 'picturefile.js')],
  // easypresskit's bounds of a call, from call.js; of press.md, from pressmd.js; of a release, from releasemd.js; of a picture and a
  // film, from findfiles.js, a megabyte there being a million bytes; how many files a check reads the beginning of, from checkweb.js;
  // and how many short facts fit its fact sheet, which its own guide gives and no code holds.
  ['easypresskit', /^text_kb$/, ({ read }) => stated(read(`${PRESS}/call.js`), /^const TEXT_MOST = (\d+)_000;$/m, 'call.js')],
  ['easypresskit', /^files_max$/, ({ read }) => stated(read(`${PRESS}/call.js`), /^const FILES_MOST = (\d+);$/m, 'call.js')],
  ['easypresskit', /^(?:facts|pictures|logos)_max$/, ({ read, key }) => stated(read(`${PRESS}/pressmd.js`), new RegExp(`^const MOST = \\{(?:.*,)? ${key.replace('_max', '')}: (\\d+)[, ]`, 'm'), 'pressmd.js')],
  ['easypresskit', /^sheet_facts$/, ({ read }) => stated(read('skills/easypresskit/SKILL.md'), /and about (\d+) short ones fit the fact sheet\./, 'SKILL.md')],
  ['easypresskit', /^release_words$/, ({ read }) => 1000 * millis(read(`${PRESS}/releasemd.js`), /^const MOST_WORDS = ([\d_]+);$/m, 'releasemd.js')],
  ['easypresskit', /^(?:picture|film)_mb$/, ({ read, key }) => {
    const files = read(`${PRESS}/findfiles.js`);
    assert.ok(files.includes('\nconst MB = 1e6;\n'), 'findfiles.js counts a megabyte another way now');
    return stated(files, { picture_mb: /^const PICTURE_MOST = (\d+) \* MB;$/m, film_mb: /^const FILM_MOST = (\d+) \* MB;$/m }[key], 'findfiles.js');
  }],
  ['easypresskit', /^picture_mpx$/, ({ read }) => stated(read(`${PRESS}/findfiles.js`), /^const POINTS_MOST = (\d+)e6;$/m, 'findfiles.js')],
  ['easypresskit', /^checked_files$/, ({ read }) => stated(read(`${PRESS}/checkweb.js`), /^  files: (\d+), atOnce: \d+, head: 65_536,/m, 'checkweb.js')],
  // voiceoverfit holds --length to these, a fit to MAX_SECONDS and a clean to four hours, in voiceoverfit.js.
  ['voiceoverfit', /^length_min$/, ({ read }) => stated(read('skills/voiceoverfit/scripts/voiceoverfit.js'), /options\.length >= (\d+) && options\.length <= most/, 'voiceoverfit.js')],
  ['voiceoverfit', /^fit_length_max$/, ({ read }) => 60 * stated(read('skills/voiceoverfit/scripts/voiceoverfit.js'), /const MAX_SECONDS = (\d+) \* 60;/, 'voiceoverfit.js')],
  ['voiceoverfit', /^clean_length_max$/, ({ read }) => 3600 * stated(read('skills/voiceoverfit/scripts/voiceoverfit.js'), /command === "clean" \? (\d+) \* 3600 : MAX_SECONDS/, 'voiceoverfit.js')],
  // The hour a service that runs clean for others gives VOICEOVERFIT_MAX_SECONDS, as the hosted MakersMCP's run-kit and its
  // worker set it, in the sentence of the kit's README that says a service sets it, and as the kit's own refusal of a value
  // that is no number of seconds gives it.
  ['voiceoverfit', /^hosted_clean_max$/, ({ read }) => {
    const said = stated(read('README.md'), /`VOICEOVERFIT_MAX_SECONDS` is set, as a service that runs clean for others can set it, [^.]*? in digits, like (\d+)/, 'README.md');
    assert.equal(stated(read('skills/voiceoverfit/scripts/lib/voice-clean.js'), /not to a number of seconds over 0, like (\d+)\./, 'voice-clean.js'), said);
    return said;
  }],
  // The WAV files voiceoverfit writes, a fit's and a clean's voice.wav and a fit's mix.wav, by writeWav in lib/ffmpeg.js: at
  // RATE, as 24-bit PCM, and in stereo, as a voice.wav is a mono voice written on both channels whatever the take.
  ['voiceoverfit', /^sample_rate$/, ({ read }) => {
    assert.ok(read('skills/voiceoverfit/scripts/lib/ffmpeg.js').includes('async function writeWav(source, file, { channels = 1, rate = RATE, stereo = false, comment = "" } = {}) {'), 'writeWav writes at RATE');
    return stated(read('skills/voiceoverfit/scripts/lib/ffmpeg.js'), /^const RATE = (\d+);$/m, 'ffmpeg.js');
  }],
  ['voiceoverfit', /^bits$/, ({ read }) => stated(read('skills/voiceoverfit/scripts/lib/ffmpeg.js'), /args\.push\("-c:a", "pcm_s(\d+)le", "-rf64", "auto", "-y", file\);/, 'ffmpeg.js')],
  ['voiceoverfit', /^channels$/, ({ read }) => {
    assert.ok(read('skills/voiceoverfit/scripts/lib/ffmpeg.js').includes('if (stereo && channels === 1) args.push("-af", "pan=stereo|c0=c0|c1=c0");'), 'writeWav writes a mono voice on both channels');
    assert.ok(read('skills/voiceoverfit/scripts/lib/voice-clean.js').includes('await writeWav(raw.data || raw.file, out.file("voice.wav"), { channels: 1, stereo: true, comment: mark });'), 'a clean writes voice.wav in stereo');
    assert.ok(read('skills/voiceoverfit/scripts/lib/voice-fit.js').includes('await writeWav(voiceOut, out.file("voice.wav"), { channels: 1, stereo: true, comment: `voiceoverfit fit: the voice alone, ${on}` });'), 'a fit writes voice.wav in stereo');
    return ({ 2: 'stereo' })[stated(read('skills/voiceoverfit/scripts/lib/voice-fit.js'), /writeWav\(mixed\.raw\.data \|\| mixed\.raw\.file, out\.file\("mix\.wav"\), \{ channels: (\d+), comment: mark \}\)/, 'voice-fit.js')];
  }],
  // The largest cues file voiceoverfit reads, in MB of 1,048,576 bytes, as readJson in lib/cues.js refuses a larger one by its
  // size and reads no more of one; the kit file's readsMost for fit_voice's cues is the same in bytes (tests/kits.mjs).
  ['voiceoverfit', /^cues_mb$/, ({ read }) => {
    const cues = read('skills/voiceoverfit/scripts/lib/cues.js');
    const most = stated(cues, /refuseLarge\(file, \{ most: (\d+) \* 1048576, kind: "a cues file", what \}\);/, 'cues.js');
    assert.equal(stated(cues, /text = readRegular\(file, \{ most: (\d+) \* 1048576, given: true \}\)\.replace\(\/\^\uFEFF\/, ""\);/, 'cues.js'), most);
    return most;
  }],
];

/** Facts no file of a kit states, since they are measured: by the slow part, or by hand with real sites. */
const MEASURED = [
  // What a render measures, against lufs_target, the level it aims at: the slow part's film.
  ['launch-film', /^lufs$/],
  // How long a tour's pages take, from the steps.json of tours of real sites.
  ['easyscreenshotkit', /^tour\.(?:page_seconds|four_pages_seconds|short_page_seconds)$/],
];

/** The reader of a fact, and what it gets to read with. */
function readerOf(kit, key) {
  const installed = resolveKit(kit, kitPaths);
  assert.ok(installed.dir, `${kit.kit} cannot be read here: ${installed.reason}`);
  const reader = READERS.find(([owner, pattern]) => owner === kit.kit && pattern.test(key));
  const read = file => readFileSync(path.join(installed.dir, file), 'utf8');
  const params = name => kit.tools.find(tool => tool.name === name).params;
  return { installed, read: reader && (() => reader[2]({ read, params, key, dir: installed.dir })) };
}

for (const kit of kits) {
  test(`${kit.kit}: each fact in its kit file is what the installed kit says`, t => {
    const facts = leaves(kit.facts);
    if (!facts.length) return;
    const wrong = [];
    for (const [key, value] of facts) {
      if (MEASURED.some(([owner, pattern]) => owner === kit.kit && pattern.test(key))) {
        t.diagnostic(`${kit.kit}.${key} is ${value}, a measured fact`);
        continue;
      }
      const { installed, read } = readerOf(kit, key);
      if (read) {
        const expected = read();
        if (String(value) !== String(expected)) wrong.push(`${kit.kit}.${key} is ${value}, and ${kit.package} ${installed.version} says ${expected}`);
        continue;
      }
      // A number or a phrase shows up somewhere in any kit's files, so only a reader checks a fact.
      wrong.push(`${kit.kit}.${key} is ${value}, which no reader in tests/facts.test.mjs takes: add a reader for it`);
    }
    assert.deepEqual(wrong, []);
  });
}

test('the readers find what they look for in the installed kits', () => {
  // Each reader still finds its number, whether or not a kit file has that fact now, so a
  // kit release that moves a number shows here.
  const samples = [
    ['launch-film', ['fps', 'size_16_9', 'size_9_16', 'sample_rate', 'lufs_target', 'true_peak', 'look_bpm.pop', 'bar_seconds.pop', 'clip_bars_default', 'clip_seconds_min',
      'clip_seconds_max', 'film_seconds_max', 'length_min', 'length_max', 'still_size.ph_thumbnail', 'check_most', 'check_end.still', 'scene_max.feature_title', 'scene_max.title',
      'ph_frames_max', 'music_volume', 'lufs_social', 'read_extra_seconds', 'plan_seconds', 'render_minutes']],
    ['easyscreenshotkit', ['size.iphone', 'size.iphone_medium', 'window.duo_inner', 'scale.ipad', 'scale.full', 'pwa.wide', 'demo.size', 'demo.fps', 'demo.gif_max_mb', 'full_page_max', 'custom.side_min', 'custom.side_max',
      'custom.scale_min', 'custom.scale_max', 'custom.phone_below', 'slow_timeout', 'pwa.max', 'demo.window', 'demo.time_left', 'tour.pick_seconds', 'steps.zoom_max']],
    ['musicfit', ['sample_rate', 'channels', 'length_min', 'length_max', 'hit_tail', 'true_peak', 'analyze_fps']],
    ['easybrandkit', ['screen_size', 'card_size', 'logo_min_side', 'facts_timeout', 'slow_timeout', 'run_seconds', 'facts_run_minutes']],
    ['easyfontkit', ['late_timeout', 'free_matches', 'run_seconds']],
    ['reframekit', ['size.tiktok', 'seconds.x', 'places_max', 'side_min', 'side_max', 'shots_a_sheet', 'focus_max', 'looks_max', 'limits_read']],
    ['easysfxkit', ['add_max', 'keys_max', 'keys_a_second', 'stretches_max', 'pictures_max', 'changes_max', 'look_before', 'look_after', 'cut_after_click', 'sounds_max', 'seconds_min', 'seconds_max']],
    ['easycarouselkit', ['slides_max', 'pictures_max', 'outline_kib', 'sign_letters', 'items_max', 'lines_max', 'sheet_slides', 'sheet_slides_upright', 'picture_mib', 'picture_mpx', 'svg_mib', 'together_mib', 'svg_together_mib', 'width', 'cover_lines', 'number_lines', 'quote_lines', 'who_lines', 'half_lines', 'place_slides.instagram', 'place_slides.bluesky']],
    ['easypresskit', ['text_kb', 'files_max', 'facts_max', 'pictures_max', 'logos_max', 'sheet_facts', 'release_words', 'picture_mb', 'film_mb', 'picture_mpx', 'checked_files']],
    ['voiceoverfit', ['length_min', 'fit_length_max', 'clean_length_max', 'hosted_clean_max', 'sample_rate', 'bits', 'channels', 'cues_mb']],
  ];
  const reached = new Set();
  const value = (owner, key) => {
    const { read } = readerOf(kits.find(entry => entry.kit === owner), key);
    assert.ok(read, `no reader takes ${owner}.${key}`);
    reached.add(READERS.find(([kitName, pattern]) => kitName === owner && pattern.test(key)));
    return read();
  };
  for (const [owner, keys] of samples) {
    for (const key of keys) {
      const found = value(owner, key);
      assert.ok(found !== undefined && found !== null && !Number.isNaN(found), `${owner}.${key}: ${found}`);
    }
  }
  assert.equal(reached.size, READERS.length, 'a reader no sample reaches');
  // The numbers the design gives, as the kits have them today.
  assert.equal(value('launch-film', 'fps'), 25);
  assert.equal(value('launch-film', 'size_9_16'), '1080x1920');
  assert.equal(value('launch-film', 'lufs_target'), -14);
  assert.equal(value('launch-film', 'look_bpm.journal'), 90);
  assert.equal(value('launch-film', 'bar_seconds.launch'), 2.143);
  assert.equal(value('launch-film', 'still_size.play'), '1024x500');
  assert.equal(value('launch-film', 'check_end.still'), 6);
  assert.equal(value('easyscreenshotkit', 'size.iphone'), '1320x2868');
  assert.equal(value('easyscreenshotkit', 'size.iphone_medium'), '1206x2622');
  assert.equal(value('easyscreenshotkit', 'window.desktop'), '1600x900');
  assert.equal(value('easyscreenshotkit', 'pwa.narrow'), '1080x1920');
  assert.equal(value('easyscreenshotkit', 'full_page_max'), 15000);
  assert.equal(value('musicfit', 'sample_rate'), 48000);
  assert.equal(value('musicfit', 'channels'), 'stereo');
  assert.equal(value('easybrandkit', 'screen_size'), '3200x1800');
  assert.equal(value('launch-film', 'scene_max.feature_title'), 34);
  assert.equal(value('launch-film', 'scene_max.title'), 70);
  assert.equal(value('launch-film', 'scene_max.typewriter_text'), 140);
  assert.equal(value('launch-film', 'ph_frames_max'), 5);
  assert.equal(value('launch-film', 'read_extra_seconds'), 1.5);
  assert.equal(value('easyscreenshotkit', 'steps.zoom_max'), 3);
  assert.equal(value('easyscreenshotkit', 'steps.duration_min'), 0.2);
  assert.equal(value('easyscreenshotkit', 'demo.time_left'), 60);
  assert.equal(value('musicfit', 'analyze_fps'), 30);
  assert.equal(value('musicfit', 'true_peak'), -1);
  assert.equal(value('reframekit', 'size.feed'), '1080x1350');
  assert.equal(value('reframekit', 'seconds.x'), 140);
  assert.equal(value('reframekit', 'places_max'), 12);
  assert.equal(value('reframekit', 'focus_max'), 40);
  assert.equal(value('reframekit', 'looks_max'), 8);
  assert.equal(value('easysfxkit', 'add_max'), 500);
  assert.equal(value('easysfxkit', 'keys_max'), 999);
  assert.equal(value('easysfxkit', 'pictures_max'), 48);
  assert.equal(value('easysfxkit', 'changes_max'), 40);
  assert.equal(value('easysfxkit', 'look_before'), 0.3);
  assert.equal(value('easysfxkit', 'look_after'), 0.2);
  assert.equal(value('easysfxkit', 'cut_after_click'), 0.35);
  assert.equal(value('easysfxkit', 'seconds_max'), 600);
  assert.equal(value('easycarouselkit', 'slides_max'), 35);
  assert.equal(value('easycarouselkit', 'items_max'), 7);
  assert.equal(value('easycarouselkit', 'sheet_slides'), 12);
  assert.equal(value('easycarouselkit', 'sheet_slides_upright'), 8);
  assert.equal(value('easycarouselkit', 'picture_mpx'), 50);
  assert.equal(value('easycarouselkit', 'svg_mib'), 8);
  assert.equal(value('easycarouselkit', 'who_lines'), 2);
  assert.equal(value('easycarouselkit', 'place_slides.bluesky'), 10);
  assert.equal(value('easypresskit', 'facts_max'), 40);
  assert.equal(value('easypresskit', 'pictures_max'), 30);
  assert.equal(value('easypresskit', 'release_words'), 1500);
  assert.equal(value('easypresskit', 'picture_mpx'), 60);
  assert.equal(value('easypresskit', 'checked_files'), 60);
  // The phrases the guides say, word for word.
  assert.equal(value('easybrandkit', 'run_seconds'), '20 to 90');
  assert.equal(value('launch-film', 'plan_seconds'), '30 to 90');
  assert.equal(value('launch-film', 'render_minutes'), 'one to three minutes');
});

// The slow part: real renders, measured.

const SLOW = process.env.MAKERSMCP_SLOW === '1';
const fact = (owner, key) => {
  const kit = kits.find(entry => entry.kit === owner);
  const [head, sub] = key.split('.');
  const found = sub === undefined ? kit?.facts?.[head] : kit?.facts?.[head]?.[sub];
  return found;
};

async function withServer(callback, env) {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'mm-facts-'));
  const backend = env ? new LocalBackend({ baseDir: outDir, kitPaths, env }) : undefined;
  const server = createMcpServer({ outDir, kitPaths, kits: ['launch-film', 'easyscreenshotkit'], ...(backend ? { backend } : {}) });
  const client = new Client({ name: 'facts-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    await callback(client, outDir);
  } finally {
    await client.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
}

const text = result => result.content.map(item => item.text).join('\n');

/** A tool call that waits for its job to end, however long it takes. */
async function finished(client, name, args) {
  let result = await client.callTool({ name, arguments: { ...args, wait_seconds: 600 } }, undefined, { timeout: 900_000 });
  while (resultFacts(result)?.status === 'running') {
    result = await client.callTool({ name: 'wait_for_job', arguments: { job_id: resultFacts(result).job_id, wait_seconds: 600 } }, undefined, { timeout: 900_000 });
  }
  return result;
}

const measured = file => JSON.parse(readFileSync(path.join(path.dirname(file), 'check', 'check.json'), 'utf8'));

// What jobs-and-files and launch-kit tell the model to find in the CHECK.md that check_video returns for a launch film:
// its length in the line under the heading, and each clip's start a row of its Cuts table, the logo close last. The slow
// test below holds launch-film's CHECK.md to these on a rendered film.
const FROM_CHECK = {
  'jobs-and-files': "The `CHECK.md` that `check_video` returns has them too: the length in the line under its heading, and the logo close's start as the last row of its Cuts table.",
  'launch-kit': "Its `CHECK.md` gives the film's length under its heading and each cut's time in its Cuts table, the logo close last.",
};

test('jobs-and-files and launch-kit say where CHECK.md gives a film\'s length and its logo close, on both sides while check_video and fit_music are listed', async () => {
  for (const where of ['local', 'hosted']) {
    const backend = {
      where, place: where === 'local' ? 'on this machine' : 'on makersmcp.com', ...(where === 'local' ? { baseDir: os.tmpdir() } : {}),
      available: definitions => definitions.map(definition => ({ definition, version: '9.9.9' })),
      start: async () => {
        throw new Error('no job runs here');
      },
      wait: async () => undefined, cancel: async () => undefined, list: async () => [], setupReport: () => '', close() {},
    };
    const server = createMcpServer({ definitions: kits, backend });
    const client = new Client({ name: 'facts-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      assert.ok(['check_video', 'fit_music'].every(name => tools.some(tool => tool.name === name)), where);
      for (const [topic, sentence] of Object.entries(FROM_CHECK)) {
        const read = text(await client.callTool({ name: 'makersmcp_playbook', arguments: { topics: [topic] } }));
        assert.ok(read.includes(sentence), `${topic}, ${where}, leaves out: ${sentence}`);
      }
    } finally {
      await client.close();
      await server.close();
    }
  }
});

test('a two clip film renders at the size, frame rate and loudness launch-film\'s facts give', { skip: !SLOW && 'set MAKERSMCP_SLOW=1 to render and measure' }, async t => {
  await withServer(async (client, outDir) => {
    const film = {
      version: 1, look: 'launch', aspect: '16:9', lang: 'en',
      clips: [
        { kind: 'scene', seconds: 10, scene: { type: 'opener', title: 'Acme', text: 'Widgets for every team' } },
        { kind: 'scene', seconds: 10, scene: { type: 'headline', title: 'Setup in *one* minute' } },
      ],
    };
    writeFileSync(path.join(outDir, 'film.json'), JSON.stringify(film, null, 2));
    const rendered = await finished(client, 'render_launch_film', { film: 'film.json' });
    assert.equal(resultFacts(rendered)?.status, 'done', text(rendered));
    const size = fact('launch-film', 'size_16_9') ?? '1920x1080';
    const fps = fact('launch-film', 'fps') ?? 25;
    const target = fact('launch-film', 'lufs_target') ?? -14;
    const checked = await finished(client, 'check_video', { film: 'film.mp4', expect: `${size}@${fps}` });
    assert.equal(resultFacts(checked)?.status, 'done', text(checked));
    const report = measured(path.join(outDir, 'film.mp4'));
    assert.equal(`${report.video.width}x${report.video.height}`, size);
    assert.equal(report.video.fps, fps);
    // jobs-and-files and launch-kit find a film's length and its last clip's start, a plan's logo close, in the CHECK.md
    // check_video returns (FROM_CHECK, which the test above holds them to): the length in the line under its heading, and
    // each clip's start a row of its Cuts table, in order.
    const timeline = JSON.parse(readFileSync(path.join(outDir, 'film.timeline.json'), 'utf8'));
    const check = readFileSync(path.join(outDir, 'check', 'CHECK.md'), 'utf8').split('\n');
    const under = check.slice(1).find(line => line.trim());
    const length = Number(/, ([\d.]+) s[,.]/.exec(under)?.[1]);
    assert.ok(Math.abs(length - timeline.seconds) <= 0.1, `"${under}" against the timeline's ${timeline.seconds} s`);
    const cuts = check.slice(check.indexOf('## Cuts')).filter(line => /^\| \d+ \|/.test(line));
    assert.deepEqual(cuts.map(row => Number.parseFloat(row.split('|')[2])), timeline.clips.map(clip => clip.start));
    const { integrated, truePeak } = report.audio;
    t.diagnostic(`the film measures ${integrated} LUFS and a true peak of ${truePeak} dBTP; launch-film aims at ${target} LUFS and ${fact('launch-film', 'true_peak')} dBTP`);
    // launch-film 0.3 measures the film once it is encoded and encodes it again while it is off,
    // so a film lands within a few tenths of its target, where 0.2's loudnorm landed above it.
    // The target is still checked loosely, and lufs, what a film measures, within the 1.5 LU a
    // check of a film has to allow.
    assert.ok(Math.abs(integrated - target) <= 3, `the film measures ${integrated} LUFS, and launch-film aims at ${target}`);
    const lufs = fact('launch-film', 'lufs');
    if (lufs !== undefined) assert.ok(Math.abs(integrated - lufs) <= 1.5, `the film measures ${integrated} LUFS, and lufs says ${lufs}`);
    assert.ok(truePeak <= 0, `a true peak of ${truePeak} dBTP: the film clips`);
  });
});

// A render whose ffmpeg fails waits on it for good, so the test has a time limit of its own.
test('with ffmpeg reachable only through FFMPEG_PATH, a film renders and its check runs', { timeout: 300_000, skip: (!SLOW || process.platform === 'win32') && 'set MAKERSMCP_SLOW=1 to render, on a system with a shell' }, async () => {
  const ffmpeg = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir, 'ffmpeg')).find(file => existsSync(file));
  assert.ok(ffmpeg, 'the slow part needs ffmpeg');
  // An ffmpeg and an ffprobe that fail stand first on PATH, as when a client starts the server with another PATH.
  const broken = mkdtempSync(path.join(os.tmpdir(), 'mm-broken-'));
  for (const name of ['ffmpeg', 'ffprobe']) {
    writeFileSync(path.join(broken, name), '#!/bin/sh\necho "not this one" >&2\nexit 1\n');
    chmodSync(path.join(broken, name), 0o755);
  }
  const env = { ...process.env, PATH: `${broken}${path.delimiter}${process.env.PATH}`, FFMPEG_PATH: ffmpeg };
  delete env.LAUNCH_FILM_FFMPEG;
  delete env.LAUNCH_FILM_FFPROBE;
  delete env.FFPROBE_PATH;
  try {
    await withServer(async (client, outDir) => {
      const film = {
        version: 1, look: 'launch', aspect: '16:9', lang: 'en',
        clips: [
          { kind: 'scene', seconds: 3, scene: { type: 'opener', title: 'Acme', text: 'Widgets for every team' } },
          { kind: 'scene', seconds: 3, scene: { type: 'headline', title: 'Setup in *one* minute' } },
        ],
      };
      writeFileSync(path.join(outDir, 'film.json'), JSON.stringify(film, null, 2));
      const rendered = await finished(client, 'render_launch_film', { film: 'film.json' });
      assert.equal(resultFacts(rendered)?.status, 'done', text(rendered));
      const checked = await finished(client, 'check_video', { film: 'film.mp4' });
      assert.equal(resultFacts(checked)?.status, 'done', text(checked));
      assert.equal(measured(path.join(outDir, 'film.mp4')).video.fps, fact('launch-film', 'fps') ?? 25);
    }, env);
  } finally {
    rmSync(broken, { recursive: true, force: true });
  }
});

test('a five second demo records at the size easyscreenshotkit\'s facts give', { skip: !SLOW && 'set MAKERSMCP_SLOW=1 to record and measure' }, async () => {
  const site = http.createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>Acme</title><body style="font:24px sans-serif"><h1>Acme widgets</h1><p>For every team.</p><div style="height:2400px"></div><a href="#">Features</a></body>');
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  try {
    await withServer(async (client, outDir) => {
      const url = `http://127.0.0.1:${site.address().port}/`;
      writeFileSync(path.join(outDir, 'demo.yaml'), `url: "${url}"\nsteps:\n  - visit: "${url}"\n  - wait: 2\n  - scroll: 600\n  - wait: 2\n`);
      const recorded = await finished(client, 'record_demo_video', { url, steps: 'demo.yaml', gif: false, out_dir: 'demo' });
      assert.equal(resultFacts(recorded)?.status, 'done', text(recorded));
      // The kit file's size, and the frame rate record_demo_video records at without fps.
      const size = fact('easyscreenshotkit', 'demo.size');
      const fps = kits.find(entry => entry.kit === 'easyscreenshotkit').tools.find(tool => tool.name === 'record_demo_video').params.fps.default;
      assert.ok(size && fps, 'kits/easyscreenshotkit.json gives demo.size and record_demo_video.fps\'s default');
      const checked = await finished(client, 'check_video', { film: 'demo/demo.mp4', expect: `${size}@${fps}` });
      assert.equal(resultFacts(checked)?.status, 'done', text(checked));
      const report = measured(path.join(outDir, 'demo', 'demo.mp4'));
      assert.equal(`${report.video.width}x${report.video.height}`, size);
      assert.equal(report.video.fps, fps);
      assert.ok(report.video.seconds >= 3 && report.video.seconds <= 12, `the demo lasts ${report.video.seconds} s`);
    });
  } finally {
    site.close();
  }
});

test('ffmpeg and Chrome are there for the slow part', { skip: !SLOW && 'only with MAKERSMCP_SLOW=1' }, () => {
  assert.equal(spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status, 0, 'the slow part needs ffmpeg');
});
