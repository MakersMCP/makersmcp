import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { isJSONRPCRequest, type JSONRPCMessage, type JSONRPCRequest } from '@modelcontextprotocol/sdk/types.js';
import { codeSpan } from './quoted.js';

// The MCP SDK answers a call of a tool the server does not have by itself, with the name as the
// call gave it: SDK 1.32.2 makes its own words the one text of an error result (its
// dist/esm/server/mcp.js 154 and 191), and another version may word it otherwise or answer with
// a JSON-RPC error. An ESC that starts an OSC 52 sequence and the BEL that ends it, a NEL or a
// line break before a made up Next line, a right to left override or a tag character in the name
// reached the client as the call gave them, and MakersMCP-Server's instructions have an assistant
// act on a refusal whole (kit lessons 7.32 and 7.58). A name of the characters the MCP
// specification gives a tool's name holds none of them, whatever the SDK says of it. So
// makersmcp answers a call of any other name itself, before the SDK sees it, and the SDK never
// gets that request. No list of the server's tools is needed for that: a service that registers
// a tool of its own, as MakersMCP-Server does, gets it called as before.
//
// A code span leaves out the white space at a name's start and end, so in 0.2.4 a call of
// list_jobs with a space after it was told that list_jobs was not found. A name with white space
// there, as JavaScript counts it, that is not white space alone gets UNKNOWN_TOOL_PADDED after the
// SDK's words, which says why and what to do.
//
// SDK 1.32.2 looks a tool up by its name on a plain object, so a name every object has, one of
// Object.prototype's like constructor or toString, finds something there and is told that tool is
// disabled, a tool no server has. makersmcp answers such a name itself, as a tool it does not
// have, so no tool of makersmcp or of a server that uses its connect may take one.

/** A tool's name as the MCP specification gives it: 1 to 128 of A to Z, a to z, 0 to 9, _, - and . */
export const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;
/** What makersmcp's answer says before the name, in SDK 1.32.2's words: McpError's start, with the code of InvalidParams, and the word Tool. */
export const UNKNOWN_TOOL = 'MCP error -32602: Tool ';
/** What it says after the name, as SDK 1.32.2 says it. */
export const UNKNOWN_TOOL_END = ' not found';
/**
 * What the answer says after UNKNOWN_TOOL_END and a full stop to a name with white space at its
 * start or end, as JavaScript's trim takes it off, that is not white space alone.
 */
export const UNKNOWN_TOOL_PADDED = 'The name in this call has white space or an invisible character at its start or end, which no tool\'s name has: call the tool by its name alone.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a name has white space at its start or end, as JavaScript's trim takes it off, and is not white space alone. */
function padded(name: string): boolean {
  const trimmed = name.trim();
  return trimmed !== '' && trimmed.length < name.length;
}

/** What a call sent for a name that is no text, in words, without the value itself. */
function sentInWords(name: unknown): string {
  if (name === undefined) return 'this one named none';
  if (name === null) return 'this one sent null as its name';
  if (Array.isArray(name)) return 'this one sent a list as its name';
  return `this one sent ${typeof name === 'object' ? 'an object' : `a ${typeof name}`} as its name`;
}

/**
 * makersmcp's answer to `request` when it is a tools/call whose name is not TOOL_NAME, or is a name
 * of Object.prototype: an error result of one text, in SDK 1.32.2's words with the name as a code
 * span (quoted.ts), then a full stop and UNKNOWN_TOOL_PADDED when the name has white space at its
 * start or end and is not white space alone; or for a name that is no text, in words that say what
 * the call sent. Undefined for every other request, which the SDK answers as it always has.
 */
export function unknownToolAnswer(request: JSONRPCRequest): JSONRPCMessage | undefined {
  if (request.method !== 'tools/call') return undefined;
  const name = isRecord(request.params) ? request.params['name'] : undefined;
  if (typeof name === 'string' && TOOL_NAME.test(name) && !Object.hasOwn(Object.prototype, name)) return undefined;
  const text = typeof name === 'string'
    ? `${UNKNOWN_TOOL}${codeSpan(name)}${UNKNOWN_TOOL_END}${padded(name) ? `. ${UNKNOWN_TOOL_PADDED}` : ''}`
    : `A tool call names its tool with text, and ${sentInWords(name)}.`;
  return { jsonrpc: '2.0', id: request.id, result: { content: [{ type: 'text', text }], isError: true } };
}

/**
 * The same transport, with each request unknownToolAnswer answers kept from the server it is
 * connected to: the SDK's connect sets the transport's onmessage and then starts it, so the check
 * goes in front of that handler as the transport starts, before it can deliver a message. The
 * answer goes out after this turn, as the SDK's own answers do, through the transport's send as
 * it stands then, so every wrapper of a message on its way out sees it too. Any other message
 * reaches the server as it came. Wrap a transport once, before it is connected.
 */
export function withToolNamesChecked<T extends Transport>(transport: T): T {
  const start = transport.start.bind(transport);
  transport.start = () => {
    const receive = transport.onmessage;
    transport.onmessage = (message, extra) => {
      // The method first, so no other message is read twice: a batch of tools/list costs what it did.
      const call = isRecord(message) && 'method' in message && message.method === 'tools/call' && isJSONRPCRequest(message);
      const answer = call ? unknownToolAnswer(message) : undefined;
      if (!answer) {
        receive?.(message, extra);
        return;
      }
      Promise.resolve()
        .then(() => transport.send(answer))
        .catch((error: unknown) => transport.onerror?.(error instanceof Error ? error : new Error(String(error))));
    };
    return start();
  };
  return transport;
}
