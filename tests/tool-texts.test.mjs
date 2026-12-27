import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadKitDefinitions } from '../dist/kits.js';
import { createMcpServer } from '../dist/server.js';

// A tool's texts give facts: what it makes, what each file holds, which tool makes the rest. Whoever submits a server
// with these tools to a directory, as MakersMCP's hosted one to Claude's, confirms that no description tells an
// assistant what to do or sends it to another tool. When a tool fits a request is the one thing a description may ask
// for ("Use it when the user wants ..."); what to read, to show and to ask first stands in the results, the topics and
// the instructions.

const LIMITS = { syncWaitMs: 50_000, deadlineMs: 1_800_000, runningLimit: 1, jobsPerDay: 25, storageGb: 1, fileMb: 500 };

/** The tools as a client gets them, on this machine or hosted. */
async function toolsOf(where) {
  const backend = {
    where,
    limits: where === 'hosted' ? LIMITS : {},
    available: definitions => definitions.map(definition => ({ definition, version: '9.9.9' })),
    list: async () => [],
    setupReport: () => 'setup',
    close() {},
  };
  const server = createMcpServer({ definitions: loadKitDefinitions(), backend });
  const client = new Client({ name: 'tool-texts-test', version: '1.0.0' });
  const [ours, its] = InMemoryTransport.createLinkedPair();
  await server.connect(its);
  await client.connect(ours);
  try {
    return (await client.listTools()).tools;
  } finally {
    await client.close();
    await server.close();
  }
}

// A sentence that starts with one of these verbs tells the reader to do something, most often with another tool. One
// that starts with a parameter's name in small letters ("clean hides ...") tells nobody anything.
const ORDERS = /^(?:Add|Always|Ask|Avoid|Call|Change|Check|Choose|Clean|Do not|Don't|Edit|Follow|Give|Ignore|Keep|Lay|Leave|Look|Make|Measure|Move|Never|Open|Pass|Pick|Plan|Prefer|Put|Read|Render|Run|Save|Say|See|Send|Set|Show|Start|Take|Tell|Try|Use|Wait|Write)\b|^(?:ask|call|clean|give|look|move|read|use) (?:at|it|its|the)\b/;
const OWN_USE = /^Use it (?:when|before|after) /;
// An order that follows a clause: "To make a press page, use make_press_kit.", "read CHECK.md".
const AFTER_A_CLAUSE = /^(?:[Tt]o|[Ff]or|[Ww]hen|[Ww]here)\b.*?, (?:ask|call|edit|give|look|move|plan|read|use)\b|^read [A-Z]/;
// One that a sentence of facts ends with: "..., so its sound is its effects, and give out_dir a folder inside the film's".
const AFTER_FACTS = /, (?:and|then) (?:ask|call|edit|give|look|move|pass|put|read|render|set|show|tell|use)\b/;
const TO_THE_READER = /\b(?:ask|show|tell) the user\b|\bto (?:show|read|look at) first\b|\bto show the user\b|\bbefore any other call\b|\buse \w+ instead\b|\byou must\b|\bimportant\b/i;

/** The sentences of a description that give an order, each clause after a colon read by itself too. */
const ordersIn = description => description.split('\n')[0].split(/(?<=[.:;])\s+/)
  .filter(sentence => (ORDERS.test(sentence) && !OWN_USE.test(sentence)) || AFTER_A_CLAUSE.test(sentence) || AFTER_FACTS.test(sentence) || TO_THE_READER.test(sentence));

for (const where of ['local', 'hosted']) {
  test(`no tool's texts tell an assistant what to do beyond when the tool fits, ${where === 'local' ? 'on this machine' : 'hosted'}`, async () => {
    const tools = await toolsOf(where);
    assert.ok(tools.length >= 32, `${tools.length} tools`);
    const orders = tools.flatMap(tool => ordersIn(tool.description).map(sentence => `${tool.name}: ${sentence}`));
    assert.deepEqual(orders, []);
    const asked = tools.flatMap(tool => Object.entries({ ...tool.inputSchema.properties, ...tool.outputSchema?.properties })
      .filter(([, { description = '' }]) => /(?<!\bwhat to )\b(?:ask|show|tell|give) the user\b(?!')|\bgive (?:\w+ ){1,3}to the user\b/i.test(description))
      .map(([name, { description }]) => `${tool.name}, ${name}: ${description}`));
    assert.deepEqual(asked, []);
  });

  test(`every tool has its title among its annotations and says whether it only reads and whether it destroys, ${where === 'local' ? 'on this machine' : 'hosted'}`, async () => {
    for (const tool of await toolsOf(where)) {
      assert.ok(tool.title && tool.annotations.title === tool.title, tool.name);
      assert.equal(typeof tool.annotations.readOnlyHint, 'boolean', tool.name);
      assert.equal(typeof tool.annotations.destructiveHint, 'boolean', tool.name);
    }
  });
}

test('the rule sees the orders makersmcp 0.4.0 gave', () => {
  for (const sentence of [
    'BRAND.md is the file to read first and card.png the picture to show the user;',
    'For font files and their licenses, use make_font_kit instead.',
    'To change one, call it again with carousel, the earlier one, and what is new.',
    'Ask the user before the call for what you did not find, all at once.',
    'Give cues.json to check_video to check the cuts land on the beat.',
    'Measure mix.mp4 with check_video.',
    'A failed check is a normal result here: read CHECK.md.',
    'Change film.json where it is wrong (launch_film_guide with topic types lists the scene types), then render it with render_launch_film.',
    'Look at the sheet, move a window that misses in crop.json, then give that crop.json to reframe_video as crop.',
    'To move a window, plan first and edit crop.json.',
    "A launch film to carry the track is planned with plan_launch_film and music false, so its sound is its effects, and give out_dir a folder inside the film's.",
  ]) assert.ok(ordersIn(sentence).length > 0, sentence);
  for (const sentence of [
    "Use it when the user wants screenshots of a site.",
    'make_font_kit saves the font files a page loads and says how each is licensed.',
    'clean hides everything fixed on the screen but a top bar and a side bar.',
  ]) assert.deepEqual(ordersIn(sentence), [], sentence);
});
