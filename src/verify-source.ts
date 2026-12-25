// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/**
 * Deterministic Source→GEARS conservation checks (DR-029, verification-25).
 *
 * A text-to-GEARS compile must conserve every prompt fragment its Source
 * authors: fenced instruction blocks and blockquotes reach the GEARS items
 * verbatim and in Source order. An item carrying a complete authored fragment
 * may add no foreign prompt line; fragment-free items retain the compiler's
 * judgment over narrative-derived wording (DR-055). Conservation is mechanically
 * decidable, so it is decided here rather than left to a Reviewer's judgment
 * (phase-execution-51).
 *
 * A command the Source states is no prompt: it is the whole of one script item,
 * which keeps the output the Source names, and no other item is a script. The
 * delivery milestones the Source marks are conserved the same way (DR-077).
 *
 * An item other than a script item may instead carry the prefix-first layout
 * Playbook's prefix pass produces — its relayed values after its instructions —
 * read from the prompt itself, mirroring Playbook's checker rule for rule
 * (DR-052).
 *
 * A Source's `Roles:` entries and the form of its commands and milestones are
 * checked on their own before any agent runs (DR-056, verification-54; DR-077,
 * verification-93).
 *
 * Every function is pure over the two texts: no filesystem, no definition, no
 * installed engine, and no prior artifact. Semantic item partitioning, condition
 * wording, and result descriptions remain the Reviewer's concern.
 */

import { gearsMilestones, milestoneText, parseGearsItems } from './verify.js';

// JavaScript's `.` excludes `\r` and `$` anchors only at end of input, so a
// `\r` left on a split line defeats every anchored pattern below. Split on the
// full CRLF or LF boundary once, here, rather than tolerating `\r` in each.
const LINE_BOUNDARY = /\r?\n/;
const ITEM_HEADING = /^###\s+(\S+)\s*$/;
const MARKDOWN_FENCE = /^```markdown\s*$/i;
const FENCE_END = /^```\s*$/;
const BLOCKQUOTE = /^>\s?(.*)$/;
const PLACEHOLDER = /<([A-Za-z_$#][A-Za-z0-9_$#-]*)>/g;
/** A placeholder with or without the Markdown escapes of its brackets. */
const ESCAPED_PLACEHOLDER = /\\?<([A-Za-z_$#][A-Za-z0-9_$#-]*)\\?>/g;
const RELAY_PLACEHOLDER_LINE = /^>\s+<[A-Za-z_$#][A-Za-z0-9_$#-]*>$/;
const RAW_PLACEHOLDER_LINE = /^<[A-Za-z_$#][A-Za-z0-9_$#-]*>$/;
const RESULT_BULLET = /^-\s+`([A-Za-z_$][A-Za-z0-9_$]*)`:\s+(.+)$/;
// A result-field entry names one output property, optionally annotating its
// ownership; the name is captured as authored so a non-identifier is reported
// rather than skipped (text2gears.md "Result contracts").
const ANNOTATED_FIELD = /^([^\s:]+)\s*:\s*<([^>]*)>$/;
const BARE_FIELD = /^\S+$/;
const FIELD_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RELAY_LINE = /^>/;
// An item's alternative prefix-first tilings are kept as the fragment texts
// they carry; an item admitting more than this many is reported, never guessed.
const TILING_LIMIT = 4096;
const ENGLISH_PLAYER = '[A-Z][A-Za-z0-9_-]*';
// The relay marker is a backticked `>` in ASCII or full-width parentheses; the
// words around it are prose in whatever language the Source is written in
// (DR-057).
const RELAY_MARKER = /[(（]\s*`>`\s*[)）]/;
/** The command marker: a backticked `$` in the same parentheses (DR-077). */
const COMMAND_MARKER = /[(（]\s*`\$`\s*[)）]/;
/** A line of a command that hands one placeholder to a variable. */
const ASSIGNED_PLACEHOLDER = new RegExp(
  `^[A-Za-z_][A-Za-z0-9_]*='${PLACEHOLDER.source}'$`,
);
/** Parenthesized code that opens as a milestone marker does, right or wrong. */
const MILESTONE_MARKER =
  /[(（]\s*`((?:[a-z]+\s+)?milestones?(?![\w-])[^`]*)`\s*[)）]/gi;
const MILESTONE_FORM = /^(complete|partial) milestone: ([a-z][a-z0-9-]*)$/;
const RELAY_FORM = 'relay milestones';
/**
 * The first quotation, from its mark to that mark's own closing one. GEARS
 * writes the meaning in `"`, so one that holds a `"` is none.
 */
const QUOTED_MEANING = /^[^"“「]*(?:"([^"]+)"|“([^”"]+)”|「([^」"]+)」)/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
// A Source `Roles:` label line, its colon ASCII or full-width, and one bullet
// entry under it (DR-056).
const ROLES_LABEL = /^Roles[:：]\s*$/;
const ROLES_ENTRY = /^[-*+]\s+(.*)$/;
/** A fence opening: three or more backticks or tildes (CommonMark), the run kept. */
const OPEN_FENCE = /^(`{3,}|~{3,})/;
// One capitalized word: an uppercase or titlecase letter, or a letter of a
// script without case such as `编码者`, then letters, marks, and digits.
const ROLE_NAME = /^[\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}\p{Nd}]*$/u;
const ROLE_WORD = /^[\p{L}\p{M}\p{Nd}]+$/u;
const ROLE_WORD_SEPARATOR = /[\s_-]+/u;
const ROLE_RULE = 'roles are single capitalized words of letters and digits';

/** What a Source fragment contributes to the items compiled from it. */
export type SourceFragmentKind =
  /** A fenced `markdown` instruction block. */
  | 'instruction'
  /** A blockquote whose introducing prose carries the relay marker (`>`), markers included. */
  | 'relay'
  /** A blockquote its paragraph marks as a command (`$`) Captain runs. */
  | 'command'
  /** A plain blockquote. */
  | 'prompt';

/** One prompt fragment the Source authors explicitly. */
export interface SourceFragment {
  kind: SourceFragmentKind;
  /** Zero-based Source line where the fragment starts. */
  start: number;
  /** The fragment's exact prompt lines, escapes resolved. */
  lines: string[];
}

/**
 * The block a prefix pass moves or keeps: a quoted relay fragment whole; in an
 * instruction or prompt fragment, each blank-separated paragraph of only quoted
 * lines a relay unit, and the lines between relay units, without their bounding
 * blank lines, one instruction unit keeping its interior blank lines.
 */
interface PromptUnit {
  kind: 'instruction' | 'relay';
  /** Source position for ordering: the fragment's start plus the line offset. */
  start: number;
  lines: string[];
}

/** One reachable position while whole fragments tile a prefix-first prompt. */
interface TilingState {
  /** Static prompt lines consumed so far. */
  line: number;
  /** Trailing prompt lines consumed so far. */
  tail: number;
  /** Whether the unit matched last reached the tail. */
  lastMoved: boolean;
  /** Every multiset of fragment texts some path here carries, as sorted ids. */
  lists: Set<string>;
}

/** The fragment-text multisets that tile a prompt prefix-first, if any. */
interface PrefixFirstTilings {
  tilings: number[][];
  /** Whether some position admitted more multisets than the checker keeps. */
  overflow: boolean;
}

/** One required result field and its ownership annotation. */
export interface GearsResultField {
  name: string;
  /** True when the item's result contract makes the player's final text authoritative. */
  verbatim: boolean;
  /** True when it is the standard output a script item's command prints. */
  stdout?: true;
}

/** One declared `Results:` entry of a GEARS item. */
export interface GearsResult {
  guard: string;
  description: string;
  fields: GearsResultField[];
}

/** The minimal GEARS item surface the Source and relay checks read. */
export interface GearsItem {
  id: string;
  ordinal: number;
  /** True when the item's acting sentence delegates to a prompted or relayed player. */
  delegated: boolean;
  /** True when conformance takes the item for a `Captain shall run:` script. */
  script: boolean;
  /** True when the item calls another playbook. */
  call: boolean;
  /** The delegated player's name, when the acting sentence names one. */
  player?: string;
  /**
   * The item's contiguous acting prompt lines, escapes resolved; a script
   * item's whole command as conformance requires the machine to run it.
   */
  prompt: string[];
  results: GearsResult[];
}

/** Resolves Markdown escaping that is Source syntax rather than prompt content. */
function normalizePromptLine(line: string): string {
  return line.replace(/\\([<>])/g, '$1');
}

/**
 * One line of a command stated in Source: a Markdown escape resolves in a
 * placeholder alone, and every other character, such as the backslash of `\>`,
 * is the shell's.
 */
function normalizeCommandLine(line: string): string {
  return line.replace(ESCAPED_PLACEHOLDER, '<$1>');
}

/** Whether prose immediately introducing a Source blockquote makes `>` content. */
function introducesQuotedRelay(
  lines: readonly string[],
  start: number,
): boolean {
  const context: string[] = [];
  for (let index = start - 1; index >= 0 && context.length < 4; index--) {
    const line = lines[index].trim();
    if (line === '') continue;
    if (line.startsWith('#') || line.startsWith('```')) break;
    context.unshift(line);
  }
  return RELAY_MARKER.test(context.join(' '));
}

/** A plain fragment's lines as a quoted relay would carry them. */
function markedRelayLines(lines: readonly string[]): string[] {
  return lines.map((line) => (line === '' ? '>' : `> ${line}`));
}

/** Strips one enclosing pair of backticks or quotation marks from an entry. */
function roleEntryName(entry: string): string {
  const quoted = /^(?:`([^`]*)`|"([^"]*)"|“([^”]*)”)$/u.exec(entry);
  return (quoted?.[1] ?? quoted?.[2] ?? quoted?.[3] ?? entry).trim();
}

/** The entry's words joined into one capitalized word, when they are words. */
function joinedRoleName(name: string): string | undefined {
  const words = name.split(ROLE_WORD_SEPARATOR).filter((word) => word !== '');
  if (words.length === 0 || !words.every((word) => ROLE_WORD.test(word))) {
    return undefined;
  }
  const joined = words
    .map((word) => {
      const [first, ...rest] = [...word];
      return `${first.toUpperCase()}${rest.join('')}`;
    })
    .join('');
  return ROLE_NAME.test(joined) ? joined : undefined;
}

/** An open code fence: its character and the length of its opening run. */
interface OpenFence {
  readonly char: string;
  readonly length: number;
}

/**
 * Whether a (trimmed) line closes the open fence: a run of its character at
 * least as long as the opening run and nothing else (CommonMark), so a
 * shorter run, another character's run, or a run followed by text closes
 * nothing.
 */
function closesFence(line: string, fence: OpenFence): boolean {
  if (line.length < fence.length) return false;
  for (const char of line) if (char !== fence.char) return false;
  return true;
}

/**
 * The role-name findings of one free-form Source (DR-056, verification-54):
 * every bullet entry under a `Roles:` label line that is not one capitalized
 * word, named with its Source line, the rule, and the word to write. Fenced
 * code is not read: a fence closes only on a run of its own character at
 * least as long as its opening.
 */
export function checkSourceRoles(sourceText: string): string[] {
  const lines = sourceText.split(LINE_BOUNDARY);
  const findings: string[] = [];
  let inRoles = false;
  let fence: OpenFence | undefined;
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (fence !== undefined) {
      if (closesFence(line, fence)) fence = undefined;
      continue;
    }
    const opened = OPEN_FENCE.exec(line);
    if (opened !== null) {
      fence = { char: opened[1][0], length: opened[1].length };
      inRoles = false;
      continue;
    }
    if (ROLES_LABEL.test(line)) {
      inRoles = true;
      continue;
    }
    if (!inRoles || line === '') continue;
    const entry = ROLES_ENTRY.exec(line);
    if (entry === null) {
      inRoles = false;
      continue;
    }
    const written = entry[1].trim();
    const name = roleEntryName(written);
    if (ROLE_NAME.test(name)) continue;
    const joined = joinedRoleName(name);
    findings.push(
      `Roles entry ${JSON.stringify(written)} at line ${index + 1} is not one capitalized word: ${ROLE_RULE}; ${
        joined === undefined
          ? 'write the role as one such word, e.g. `RiskOfficer`'
          : `write \`${joined}\``
      }`,
    );
  }
  return findings;
}

/**
 * The paragraphs of prose, outside headings, blockquotes, and code fences. A
 * list item opens one of its own.
 */
function proseParagraphs(
  lines: readonly string[],
): Array<{ start: number; lines: string[] }> {
  const paragraphs: Array<{ start: number; lines: string[] }> = [];
  let fence: OpenFence | undefined;
  let open: { start: number; lines: string[] } | undefined;
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (fence !== undefined) {
      if (closesFence(line, fence)) fence = undefined;
      continue;
    }
    const opened = OPEN_FENCE.exec(line);
    if (opened !== null) {
      fence = { char: opened[1][0], length: opened[1].length };
    }
    if (opened !== null || line === '' || /^[#>]/.test(raw)) {
      open = undefined;
      continue;
    }
    if (open === undefined || LIST_ITEM.test(raw)) {
      open = { start: index, lines: [] };
      paragraphs.push(open);
    }
    open.lines.push(raw);
  }
  return paragraphs;
}

/** A paragraph the command marker stands in, and the command it introduces. */
interface CommandStep {
  /** Zero-based Source line of the paragraph. */
  start: number;
  paragraph: string;
  /** The fields the paragraph names for what the command prints. */
  keeps: string[];
  /** The blockquote directly after the paragraph, absent when there is none. */
  command?: { start: number; end: number; lines: string[] };
}

function commandSteps(lines: readonly string[]): CommandStep[] {
  return proseParagraphs(lines).flatMap((prose) => {
    const paragraph = prose.lines.map((line) => line.trim()).join(' ');
    if (!COMMAND_MARKER.test(paragraph)) return [];
    const tokens = [...paragraph.matchAll(ESCAPED_PLACEHOLDER)];
    const start = pastBlankLines(lines, prose.start + prose.lines.length);
    const command: string[] = [];
    let end = start;
    for (; end < lines.length; end++) {
      const quote = BLOCKQUOTE.exec(lines[end]);
      if (quote === null) break;
      command.push(normalizeCommandLine(quote[1]));
    }
    return [
      {
        start: prose.start,
        paragraph,
        keeps: [...new Set(tokens.map(([, token]) => placeholderField(token)))],
        ...(end === start ? {} : { command: { start, end, lines: command } }),
      },
    ];
  });
}

function pastBlankLines(lines: readonly string[], from: number): number {
  let index = from;
  while (index < lines.length && lines[index].trim() === '') index++;
  return index;
}

/** The faults of form in the commands a Source states. */
function commandFormFindings(lines: readonly string[]): string[] {
  const findings: string[] = [];
  for (const { start, paragraph, keeps, command } of commandSteps(lines)) {
    const step = `source command marked at line ${start + 1}`;
    if (RELAY_MARKER.test(paragraph)) {
      findings.push(`${step} also carries the quoted-relay marker`);
    }
    if (keeps.length > 1) {
      findings.push(
        `${step} names more than one placeholder for what it prints`,
      );
    }
    if (command === undefined) {
      findings.push(`${step} has no unindented blockquote stating the command`);
      continue;
    }
    const at = `source command at line ${command.start + 1}`;
    if (command.end < lines.length && lines[command.end].trim() !== '') {
      // Markdown may render this line inside the blockquote.
      findings.push(
        `${step} has line ${command.end + 1} directly after its blockquote, without \`>\` or a blank line between`,
      );
    }
    const next = pastBlankLines(lines, command.end);
    if (next < lines.length && BLOCKQUOTE.test(lines[next])) {
      findings.push(
        `${step} is followed by a second blockquote at line ${next + 1}`,
      );
    }
    if (command.lines.every((line) => line.trim() === '')) {
      findings.push(`${at} is empty`);
      continue;
    }
    // Nothing precedes the opening assignments, so no quotation, comment, or
    // here-document can contain their placeholders.
    const rest = command.lines.findIndex(
      (line) => !ASSIGNED_PLACEHOLDER.test(line),
    );
    if (rest === -1) continue;
    for (const [token] of command.lines
      .slice(rest)
      .join('\n')
      .matchAll(PLACEHOLDER)) {
      findings.push(
        `${at}: placeholder ${token} is not in a line \`name='${token}'\` before every other line of the command`,
      );
    }
  }
  return findings;
}

/** The milestones a Source marks, how many calls it relays, and its faults. */
function sourceMilestones(lines: readonly string[]): {
  milestones: string[];
  relays: number;
  findings: string[];
} {
  const milestones: string[] = [];
  const findings: string[] = [];
  let relays = 0;
  for (const { start, lines: prose } of proseParagraphs(lines)) {
    // A declaration ends with its paragraph, or at the next marker.
    const text = prose.map((line) => line.trim()).join(' ');
    const markers = [...text.matchAll(MILESTONE_MARKER)];
    for (const [position, marker] of markers.entries()) {
      const at = `source milestone marker \`${marker[1]}\` at line ${start + 1}`;
      if (COMMAND_MARKER.test(text)) {
        findings.push(`${at} shares a paragraph with a command marker`);
      }
      if (marker[1] === RELAY_FORM) {
        relays++;
        continue;
      }
      const form = MILESTONE_FORM.exec(marker[1]);
      if (form === null) {
        findings.push(
          `${at} is not \`complete milestone: <key>\`, \`partial milestone: <key>\` or \`${RELAY_FORM}\``,
        );
        continue;
      }
      const rest = text.slice(
        marker.index + marker[0].length,
        markers[position + 1]?.index,
      );
      const meaning = QUOTED_MEANING.exec(rest);
      const identifiers =
        meaning === null
          ? []
          : [
              ...rest
                .slice(meaning.index + meaning[0].length)
                .matchAll(ESCAPED_PLACEHOLDER),
            ].map(([, token]) => placeholderField(token));
      if (meaning === null || identifiers.length === 0) {
        findings.push(
          `${at} lacks its quoted meaning or a placeholder that identifies what was delivered`,
        );
        continue;
      }
      const repeated = identifiers.find(
        (name, index) => identifiers.indexOf(name) !== index,
      );
      if (repeated !== undefined) {
        findings.push(
          `${at} names ${repeated} more than once before its paragraph ends`,
        );
        continue;
      }
      milestones.push(
        milestoneText({
          key: form[2],
          complete: form[1] === 'complete',
          meaning: (meaning[1] ?? meaning[2] ?? meaning[3])!,
          identifiers,
        }),
      );
    }
  }
  return { milestones, relays, findings };
}

/**
 * What is wrong in the form of one Source's stated commands and delivery
 * milestones, read from the Source alone (DR-077, verification-93). No agent
 * may repair a Source, so these are refused before one runs.
 */
export function checkSourceForm(sourceText: string): string[] {
  const lines = sourceText.split(LINE_BOUNDARY);
  const findings = [
    ...commandFormFindings(lines),
    ...sourceMilestones(lines).findings,
  ];
  try {
    sourcePromptFragments(sourceText);
  } catch (error) {
    findings.push((error as Error).message);
  }
  return findings;
}

/**
 * The prompt fragments and commands authored explicitly in one free-form
 * Source: fenced `markdown` instruction blocks and blockquotes, in Source order.
 *
 * @throws {Error} when an instruction fence is never closed.
 */
export function sourcePromptFragments(sourceText: string): SourceFragment[] {
  const lines = sourceText.split(LINE_BOUNDARY);
  const commands = new Map(
    commandSteps(lines).flatMap(({ command }) =>
      command === undefined ? [] : [[command.start, command] as const],
    ),
  );
  const fragments: SourceFragment[] = [];
  for (let index = 0; index < lines.length; index++) {
    if (MARKDOWN_FENCE.test(lines[index])) {
      const start = index;
      const content: string[] = [];
      for (
        index++;
        index < lines.length && !FENCE_END.test(lines[index]);
        index++
      ) {
        content.push(normalizePromptLine(lines[index]));
      }
      if (index >= lines.length) {
        throw new Error(
          `unclosed markdown instruction fence at line ${start + 1}`,
        );
      }
      fragments.push({ kind: 'instruction', start, lines: content });
      continue;
    }

    if (!BLOCKQUOTE.test(lines[index])) continue;
    const start = index;
    const command = commands.get(start);
    if (command !== undefined) {
      fragments.push({ kind: 'command', start, lines: command.lines });
      index = command.end - 1;
      continue;
    }
    const quotedRelay = introducesQuotedRelay(lines, start);
    const content: string[] = [];
    while (index < lines.length) {
      const match = BLOCKQUOTE.exec(lines[index]);
      if (match === null) break;
      const line = normalizePromptLine(match[1]);
      content.push(quotedRelay ? (line === '' ? '>' : `> ${line}`) : line);
      index++;
    }
    index--;
    fragments.push({
      kind: quotedRelay ? 'relay' : 'prompt',
      start,
      lines: content,
    });
  }
  return fragments.filter((fragment) => fragment.lines.length > 0);
}

/** Required result fields and their ownership annotation. */
function resultFields(description: string): GearsResultField[] {
  const marker = description.indexOf('Output shall include');
  if (marker === -1) return [];
  const fields: GearsResultField[] = [];
  for (const match of description.slice(marker).matchAll(/`([^`]+)`/g)) {
    const span = match[1].trim();
    const annotated = ANNOTATED_FIELD.exec(span);
    if (annotated !== null) {
      const ownership = annotated[2].trim().toLowerCase();
      fields.push({
        name: annotated[1],
        verbatim: ownership === 'verbatim final text',
        ...(ownership === 'standard output' ? { stdout: true } : {}),
      });
      continue;
    }
    // A span carrying whitespace is prose, not a bare property name.
    if (BARE_FIELD.test(span)) fields.push({ name: span, verbatim: false });
  }
  return fields;
}

/** Player named by one delegated GEARS acting sentence. */
function actingPlayer(acting: string): string | undefined {
  const prompted = new RegExp(
    `\\bCaptain shall prompt\\s+(${ENGLISH_PLAYER})\\b`,
  ).exec(acting)?.[1];
  if (prompted !== undefined) return prompted;
  return new RegExp(
    `\\bCaptain shall relay\\b.*?\\bto\\s+(${ENGLISH_PLAYER})\\b`,
  ).exec(acting)?.[1];
}

/** Parses the minimal GEARS item surface the Source-fidelity rules read. */
export function parseGearsContract(gearsText: string): GearsItem[] {
  const lines = gearsText.split(LINE_BOUNDARY);
  const starts: Array<{ index: number; id: string }> = [];
  for (let index = 0; index < lines.length; index++) {
    const heading = ITEM_HEADING.exec(lines[index]);
    if (heading !== null) starts.push({ index, id: heading[1] });
  }

  // What a script runs has one reading, the one conformance holds the machine
  // to, so no command can pass here in another form (verification-15).
  const commands = new Map(
    parseGearsItems(gearsText)
      .filter(({ actor }) => actor === 'script')
      .map(({ id, prompt }) => [id, prompt.split('\n')]),
  );

  return starts.map((start, ordinal) => {
    const end = starts[ordinal + 1]?.index ?? lines.length;
    const section = lines.slice(start.index + 1, end);
    const firstQuote = section.findIndex((line) => BLOCKQUOTE.test(line));
    const acting = section.slice(0, Math.max(firstQuote, 0)).join(' ');
    const command = commands.get(start.id);
    const prompt: string[] = [];
    let cursor = firstQuote;
    while (cursor >= 0 && cursor < section.length) {
      const quote = BLOCKQUOTE.exec(section[cursor]);
      if (quote === null) break;
      prompt.push(normalizePromptLine(quote[1]));
      cursor++;
    }
    const delegated = /\bCaptain shall (?:prompt\b|relay\b)/.test(acting);
    // A call that lost its blockquote is another check's finding.
    const call = /\bCaptain shall call playbook\b/.test(
      section.filter((line) => !BLOCKQUOTE.test(line)).join(' '),
    );
    const player = actingPlayer(acting);
    const results: GearsResult[] = [];
    for (const line of section.slice(Math.max(cursor, 0))) {
      const bullet = RESULT_BULLET.exec(line);
      if (bullet === null) continue;
      results.push({
        guard: bullet[1],
        description: bullet[2],
        fields: resultFields(bullet[2]),
      });
    }
    return {
      id: start.id,
      ordinal,
      delegated,
      script: command !== undefined,
      call,
      ...(player === undefined ? {} : { player }),
      prompt: command ?? prompt,
      results,
    };
  });
}

/** Canonical kebab-token to camel-field mapping shared with the link phase. */
function placeholderField(token: string): string {
  if (token === '#') return 'irNumber';
  return token.replace(/-([A-Za-z0-9_$])/g, (_match, next: string) =>
    next.toUpperCase(),
  );
}

/** Every exact contiguous occurrence of `needle` in `haystack`. */
function fragmentIndices(
  haystack: readonly string[],
  needle: readonly string[],
): number[] {
  const indices: number[] = [];
  if (needle.length === 0 || needle.length > haystack.length) return indices;
  outer: for (
    let index = 0;
    index <= haystack.length - needle.length;
    index++
  ) {
    for (let offset = 0; offset < needle.length; offset++) {
      if (haystack[index + offset] !== needle[offset]) continue outer;
    }
    indices.push(index);
  }
  return indices;
}

/** A fragment's units, in Source order. */
function fragmentUnits(fragment: SourceFragment): PromptUnit[] {
  if (fragment.kind === 'relay') {
    return [{ kind: 'relay', start: fragment.start, lines: fragment.lines }];
  }
  const units: PromptUnit[] = [];
  let from = -1;
  let to = -1;
  const flush = (): void => {
    if (from === -1) return;
    units.push({
      kind: 'instruction',
      start: fragment.start + from,
      lines: fragment.lines.slice(from, to),
    });
    from = -1;
  };
  for (let index = 0; index < fragment.lines.length;) {
    let end = index;
    while (end < fragment.lines.length && fragment.lines[end] !== '') end++;
    const paragraph = fragment.lines.slice(index, end);
    if (
      paragraph.length > 0 &&
      paragraph.every((line) => RELAY_LINE.test(line))
    ) {
      flush();
      units.push({
        kind: 'relay',
        start: fragment.start + index,
        lines: paragraph,
      });
    } else if (paragraph.length > 0) {
      if (from === -1) from = index;
      to = end;
    }
    index = end + 1;
  }
  flush();
  return units;
}

/** Whether two line arrays are equal. */
function sameLines(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((line, index) => line === right[index])
  );
}

/**
 * The prefix-first tilings of an item's prompt. The prompt must be tiled by
 * whole fragments taken in Source order: their instruction units in the region
 * before the trailing relay blocks and their relay units among the trailing
 * blocks, or in place where the raw layout kept a relay beside instruction
 * text, each unit occurrence used once, with blank lines and bare quoted
 * placeholder lines free among the trailing blocks. Before a unit stand exactly
 * the one blank line the pass leaves where a moved relay unit stood, exactly
 * the authored blank lines between it and a unit of its fragment that kept its
 * place, or the boundary Source composed before a fragment. Every tiling is
 * kept as the multiset of fragment texts it carries, for conservation; a prompt
 * with a relay block before an instruction line admits none.
 */
function prefixFirstTilings(
  item: GearsItem,
  fragments: readonly SourceFragment[],
  textIds: readonly number[],
): PrefixFirstTilings {
  const { prompt } = item;
  // The relay blocks the pass moves: blank-bounded runs of quoted lines.
  const inBlock = prompt.map(() => false);
  for (let start = 0; start < prompt.length; start++) {
    let end = start;
    while (end < prompt.length && RELAY_LINE.test(prompt[end])) end++;
    if (
      end > start &&
      (start === 0 || prompt[start - 1] === '') &&
      (end === prompt.length || prompt[end] === '')
    ) {
      inBlock.fill(true, start, end);
    }
    start = Math.max(start, end);
  }
  let lastStatic = -1;
  prompt.forEach((line, index) => {
    if (line !== '' && !inBlock[index]) lastStatic = index;
  });
  if (inBlock.some((inside, index) => inside && index < lastStatic)) {
    return { tilings: [], overflow: false };
  }
  const statics = prompt.slice(0, lastStatic + 1);
  const tail = prompt.slice(lastStatic + 1);
  const free = (line: string): boolean =>
    line === '' || RELAY_PLACEHOLDER_LINE.test(line);
  // The static line after `unit` matched at the cursor across exactly `gap`
  // blank lines, or across any number where Source composed the boundary.
  const staticMatch = (
    line: number,
    unit: PromptUnit,
    gap: number | null,
  ): number => {
    let at = line;
    if (line > 0) {
      if (gap === null) {
        while (at < statics.length && statics[at] === '') at++;
      } else {
        for (let count = 0; count < gap; count++, at++) {
          if (statics[at] !== '') return -1;
        }
      }
    }
    return sameLines(statics.slice(at, at + unit.lines.length), unit.lines)
      ? at + unit.lines.length
      : -1;
  };
  // The tail line after `unit` matched at or after the cursor, past free lines.
  const tailMatch = (at: number, unit: PromptUnit): number => {
    for (let index = at; index + unit.lines.length <= tail.length; index++) {
      if (sameLines(tail.slice(index, index + unit.lines.length), unit.lines)) {
        return index + unit.lines.length;
      }
      if (!free(tail[index])) return -1;
    }
    return -1;
  };
  // Each reachable position — static line, tail line, whether the last unit
  // moved — with every multiset of fragment texts some path to it carries, as
  // sorted text ids.
  const keyOf = (state: TilingState): string =>
    `${state.line} ${state.tail} ${Number(state.lastMoved)}`;
  let overflow = false;
  const merge = (
    states: Map<string, TilingState>,
    state: TilingState,
  ): void => {
    const existing = states.get(keyOf(state));
    if (existing === undefined) {
      states.set(keyOf(state), state);
      return;
    }
    for (const list of state.lists) {
      if (existing.lists.size >= TILING_LIMIT && !existing.lists.has(list)) {
        overflow = true;
        break;
      }
      existing.lists.add(list);
    }
  };
  const withText = (list: string, id: number): string =>
    (list === '' ? [id] : [...list.split(',').map(Number), id])
      .sort((left, right) => left - right)
      .join(',');
  let reached = new Map<string, TilingState>();
  merge(reached, { line: 0, tail: 0, lastMoved: false, lists: new Set(['']) });
  fragments.forEach((fragment, index) => {
    const units = fragmentUnits(fragment);
    const next = new Map<string, TilingState>();
    for (const state of reached.values()) {
      merge(next, { ...state, lists: new Set(state.lists) });
    }
    let frontier = [...reached.values()];
    units.forEach((unit, position) => {
      const previous = units[position - 1];
      const advanced: TilingState[] = [];
      for (const state of frontier) {
        // The blank lines before this unit: the pass's one after a moved unit,
        // the authored count after a unit of this fragment that stayed, and
        // Source's own composition before a fragment's first unit.
        const gap = state.lastMoved
          ? 1
          : position === 0
            ? null
            : unit.start - (previous.start + previous.lines.length);
        const line = staticMatch(state.line, unit, gap);
        if (unit.kind === 'instruction') {
          if (line >= 0) advanced.push({ ...state, line, lastMoved: false });
          continue;
        }
        const end = tailMatch(state.tail, unit);
        if (end >= 0) advanced.push({ ...state, tail: end, lastMoved: true });
        if (line >= 0) advanced.push({ ...state, line, lastMoved: false });
      }
      frontier = advanced;
    });
    for (const state of frontier) {
      const lists = new Set(
        [...state.lists].map((list) => withText(list, textIds[index])),
      );
      merge(next, { ...state, lists });
    }
    reached = next;
  });
  const ends = [...reached.values()].filter(
    (state) =>
      state.line === statics.length && tail.slice(state.tail).every(free),
  );
  return {
    tilings: [...new Set(ends.flatMap((state) => [...state.lists]))].map(
      (list) => (list === '' ? [] : list.split(',').map(Number)),
    ),
    overflow,
  };
}

/** Non-overlapping contiguous occurrences of `needle` in `haystack`. */
function countFragment(
  haystack: readonly string[],
  needle: readonly string[],
): number {
  let count = 0;
  if (needle.length === 0) return count;
  outer: for (let index = 0; index + needle.length <= haystack.length;) {
    for (let offset = 0; offset < needle.length; offset++) {
      if (haystack[index + offset] !== needle[offset]) {
        index++;
        continue outer;
      }
    }
    count++;
    index += needle.length;
  }
  return count;
}

/**
 * The deficit left by the best choice of one carriage per item offering
 * several: for each fragment text, how many authored fragments no chosen
 * carriage supplies. The search is exact, memoized over the deficit still to
 * cover.
 */
function residualDeficit(
  deficit: readonly number[],
  choices: readonly (readonly (readonly number[])[])[],
): number[] {
  const total = (vector: readonly number[]): number =>
    vector.reduce((sum, value) => sum + value, 0);
  const memo = new Map<string, number[]>();
  const search = (depth: number, vector: number[]): number[] => {
    if (depth === choices.length || total(vector) === 0) return vector;
    const key = `${depth}|${vector.join(',')}`;
    const seen = memo.get(key);
    if (seen !== undefined) return seen;
    let best = vector;
    for (const alternative of choices[depth]) {
      const result = search(
        depth + 1,
        vector.map((value, id) => Math.max(0, value - alternative[id])),
      );
      if (total(result) < total(best)) best = result;
      if (total(best) === 0) break;
    }
    memo.set(key, best);
    return best;
  };
  return search(0, [...deficit]);
}

/** Whether complete, nonoverlapping matches admit an ordered attribution. */
function fragmentsAreInSourceOrder(
  prompt: readonly string[],
  fragments: readonly SourceFragment[],
): boolean {
  const spans = new Map<
    string,
    { start: number; end: number; sourceStarts: number[] }
  >();
  for (const fragment of fragments) {
    for (const start of fragmentIndices(prompt, fragment.lines)) {
      const end = start + fragment.lines.length;
      const key = `${start}:${end}`;
      const span = spans.get(key) ?? { start, end, sourceStarts: [] };
      // Fragments arrive in Source order. Identical matches are alternatives,
      // not independent fragments competing for the same prompt position.
      span.sourceStarts.push(fragment.start);
      spans.set(key, span);
    }
  }

  const ordered = [...spans.values()].sort(
    (left, right) => left.start - right.start || right.end - left.end,
  );
  let furthestEnd = -1;
  let sourceFloor = -1;
  let completed = 0;
  const attributed: Array<{ end: number; sourceStart: number }> = [];
  for (const span of ordered) {
    // A shorter full match inside another full fragment is incidental content
    // of that larger fragment, not a second independently ordered occurrence.
    if (span.end <= furthestEnd) continue;
    furthestEnd = span.end;

    // Remaining ends increase strictly. Only disjoint prior spans establish
    // order; crossing overlaps do not invent an ordering of shared lines.
    while (
      completed < attributed.length &&
      attributed[completed].end <= span.start
    ) {
      sourceFloor = Math.max(sourceFloor, attributed[completed].sourceStart);
      completed++;
    }
    // The earliest compatible attribution leaves every later choice available,
    // so failure here means no order-preserving attribution exists.
    const sourceStart = span.sourceStarts.find((start) => start >= sourceFloor);
    if (sourceStart === undefined) return false;
    attributed.push({ end: span.end, sourceStart });
  }
  return true;
}

/**
 * Each stated command is the whole of one script item, which keeps exactly the
 * output the Source names, and no other item is a script or keeps an output
 * (verification-25; DR-077).
 */
function commandFindings(
  lines: readonly string[],
  items: readonly GearsItem[],
): string[] {
  const findings: string[] = [];
  const stated = new Set<GearsItem>();
  const keptBy = ({ results }: GearsItem): string[] => [
    ...new Set(
      results.flatMap(({ fields }) =>
        fields.filter(({ stdout }) => stdout).map(({ name }) => name),
      ),
    ),
  ];
  for (const { keeps, command } of commandSteps(lines)) {
    // An absent or empty command is a finding of the Source's form.
    if (command?.lines.every((line) => line.trim() === '') ?? true) continue;
    const { start, lines: text } = command!;
    // The same command stated twice may keep its output under two names.
    const carriers = items.filter(
      (item) =>
        item.script && !stated.has(item) && sameLines(item.prompt, text),
    );
    const item =
      carriers.find((carrier) => sameLines(keptBy(carrier), keeps)) ??
      carriers[0];
    if (item === undefined) {
      findings.push(
        `source command at line ${start + 1} is not the whole blockquote of a \`Captain shall run:\` item`,
      );
      continue;
    }
    stated.add(item);
    const kept = keptBy(item);
    for (const field of keeps.filter((name) => !kept.includes(name))) {
      findings.push(
        `${item.id}: no result keeps ${field}: a placeholder beside a command's marker names what the command prints`,
      );
    }
    for (const field of kept.filter((name) => !keeps.includes(name))) {
      findings.push(
        `${item.id}: keeps ${field}, which the source does not name where it marks the command`,
      );
    }
  }
  for (const item of items) {
    const kept = keptBy(item);
    if (!item.script) {
      if (kept.length > 0) {
        findings.push(
          `${item.id}: only a script item's output is <standard output>`,
        );
      }
      continue;
    }
    if (!stated.has(item)) {
      findings.push(
        `${item.id}: is a script item, but the source marks no such command`,
      );
    }
    if (kept.length > 1) {
      findings.push(
        `${item.id}: a script item declares at most one output property`,
      );
    }
    for (const { name } of item.results
      .flatMap(({ fields }) => fields)
      .filter(({ stdout }) => !stdout)) {
      findings.push(
        `${item.id}: a script item's output property ${name} is not annotated <standard output>`,
      );
    }
  }
  return findings;
}

/**
 * Source and GEARS declare the same milestones, each on an outcome that can
 * establish it (verification-25; DR-077). One passage may cover several
 * outcomes or calls, so GEARS may state a declaration more often than the
 * Source, never less; which of them the Source meant is prose, not judged here.
 */
function milestoneFindings(
  lines: readonly string[],
  gearsText: string,
  items: readonly GearsItem[],
): string[] {
  const authored = sourceMilestones(lines);
  const compiled = gearsMilestones(gearsText);
  const findings: string[] = [];
  const itemOf = new Map(items.map((item) => [item.id, item]));
  const verbatim = new Set(
    items.flatMap(({ results }) =>
      results.flatMap(({ fields }) =>
        fields.filter((field) => field.verbatim).map(({ name }) => name),
      ),
    ),
  );
  const undeclared = compiled.milestones.map(milestoneText);
  for (const milestone of authored.milestones) {
    const index = undeclared.indexOf(milestone);
    if (index < 0) {
      findings.push(`source ${milestone} was dropped or changed`);
    } else undeclared.splice(index, 1);
  }
  for (const milestone of compiled.milestones) {
    const text = milestoneText(milestone);
    if (!authored.milestones.includes(text)) {
      findings.push(`${milestone.id}: ${text} is not the source's`);
    }
    const at = `${milestone.id}: milestone ${milestone.key}`;
    const { identifiers, source } = milestone;
    if (new Set(identifiers).size !== identifiers.length) {
      findings.push(`${at} repeats an identifying value`);
    }
    for (const name of identifiers.filter((field) => verbatim.has(field))) {
      findings.push(
        `${at} is identified by ${name}, which is a whole final text`,
      );
    }
    const item = itemOf.get(source);
    if (item?.call) continue;
    if (item === undefined || !(item.script || item.delegated)) {
      findings.push(
        `${at} cites ${source}, which is no delegated, script or nested-call item`,
      );
      continue;
    }
    const guards = item.script ? item.results.slice(0, 1) : item.results;
    const outcome = guards.find(({ guard }) => guard === milestone.outcome);
    if (outcome === undefined) {
      findings.push(
        `${at} names no ${item.script ? 'zero-exit' : 'declared'} outcome of ${source}`,
      );
      continue;
    }
    // The runtime takes a delegated outcome's milestone only from what that
    // outcome's own reply returned, and a script's from whatever is retained.
    // An output the script keeps on its nonzero exit alone is an earlier
    // failed attempt's.
    const own = outcome.fields.map(({ name }) => name);
    const kept = item.results.flatMap(({ fields }) =>
      fields.map(({ name }) => name),
    );
    for (const name of identifiers) {
      if (own.includes(name) || (item.script && !kept.includes(name))) continue;
      findings.push(
        `${at} is identified by ${name}, which \`${outcome.guard}\` does not return`,
      );
    }
  }
  const { relays } = compiled;
  if (
    relays.length < authored.relays ||
    (authored.relays === 0 && relays.length > 0)
  ) {
    findings.push(
      `source relays the milestones of ${authored.relays} call(s), the package of ${relays.length}`,
    );
  }
  for (const { id, source } of relays) {
    if (!itemOf.get(source)?.call) {
      findings.push(
        `${id}: relays the milestones of ${source}, which is no nested-call item`,
      );
    }
  }
  return findings;
}

/**
 * The conservation findings at the Source→GEARS seam (verification-25).
 *
 * Returns one finding per violated rule, in rule order, and the empty array when
 * the GEARS conserves its Source. A fragment-free item leaves the foreign-line
 * rule inapplicable: narrative deliberately leaves prompt wording to the
 * compiler and semantic review, including an invented whole item (DR-055).
 *
 * @throws {Error} when the Source's instruction fence is never closed.
 */
export function checkSourceGearsContract(
  sourceText: string,
  gearsText: string,
): string[] {
  // A script item carries a stated command and nothing else, so the rules of
  // prompts and their fragments leave both out.
  const fragments = sourcePromptFragments(sourceText).filter(
    ({ kind }) => kind !== 'command',
  );
  const items = parseGearsContract(gearsText);
  const prompted = items.filter(({ script }) => !script);
  const lines = sourceText.split(LINE_BOUNDARY);
  const findings = [
    ...checkSourceForm(sourceText),
    ...commandFindings(lines, items),
    ...milestoneFindings(lines, gearsText, items),
  ];
  // A fragment's text id is the index of the first fragment authored with it.
  const texts = fragments.map((fragment) => JSON.stringify(fragment.lines));
  const textIds = texts.map((text) => texts.indexOf(text));
  const ids = [...new Set(textIds)];
  // Each item is accepted in Source order or in a prefix-first tiling. Its
  // carriage of each fragment text follows one layout it is accepted in: its
  // contiguous occurrences when in Source order, or one tiling's fragments; an
  // item accepted in neither, already reported, carries its contiguous ones.
  // The chosen carriages together supply each authored text as many times as
  // Source authors it, so one occurrence never stands for two authored
  // fragments (DR-052).
  const verdicts = prompted.map((item) => {
    const sourceOrder = fragmentsAreInSourceOrder(item.prompt, fragments);
    const prefixFirst = prefixFirstTilings(item, fragments, textIds);
    const count = (tiling: readonly number[]): number[] =>
      ids.map((id) => tiling.filter((textId) => textId === id).length);
    const carriages = prefixFirst.tilings.map(count);
    if (sourceOrder || carriages.length === 0) {
      carriages.unshift(
        ids.map((id) => countFragment(item.prompt, fragments[id].lines)),
      );
    }
    return {
      sourceOrder,
      prefixFirst: prefixFirst.tilings.length > 0,
      overflow: prefixFirst.overflow,
      carriages: [
        ...new Map(
          carriages.map((carriage) => [carriage.join(','), carriage]),
        ).values(),
      ],
    };
  });
  const deficit = ids.map((id, position) =>
    Math.max(
      0,
      textIds.filter((textId) => textId === id).length -
        verdicts
          .filter((verdict) => verdict.carriages.length === 1)
          .reduce((sum, verdict) => sum + verdict.carriages[0][position], 0),
    ),
  );
  const choices = verdicts
    .map((verdict) => verdict.carriages)
    .filter((carriages) => carriages.length > 1);
  const residual = residualDeficit(deficit, choices);
  const relayedFields = new Set(
    fragments
      .filter((fragment) => fragment.kind === 'relay')
      .flatMap((fragment) =>
        fragment.lines.flatMap((line) =>
          [...line.matchAll(PLACEHOLDER)].map((match) =>
            placeholderField(match[1]),
          ),
        ),
      ),
  );
  const authoredLines = new Set(
    fragments.flatMap((fragment) =>
      fragment.lines.filter((line) => line !== ''),
    ),
  );
  // Marked lines of plain fragments reported as relays lacking their marker:
  // that one finding names the cause, so they are not foreign lines (DR-057).
  const unmarkedRelayLines = new Set<string>();

  ids.forEach((id, position) => {
    const missing = residual[position];
    if (missing === 0) return;
    const indexes = textIds.flatMap((textId, index) =>
      textId === id ? [index] : [],
    );
    for (const index of indexes.slice(-missing)) {
      const fragment = fragments[index];
      const marked =
        fragment.kind === 'prompt' ? markedRelayLines(fragment.lines) : [];
      if (
        marked.length > 0 &&
        prompted.some((item) => countFragment(item.prompt, marked) > 0)
      ) {
        for (const line of marked) unmarkedRelayLines.add(line);
        findings.push(
          `source prompt fragment at line ${fragment.start + 1} is relayed in quotes in the GEARS, but the prose introducing it lacks the relay marker; write (\`>\`) in that prose, e.g. "in quotes (\`>\`)" or "以引用形式（\`>\`）附上"`,
        );
        continue;
      }
      findings.push(
        `source ${fragment.kind} fragment at line ${fragment.start + 1} was dropped or changed`,
      );
    }
  });

  for (const [index, item] of prompted.entries()) {
    // An item in Source order keeps its contiguous carriage whatever its
    // tilings; any other stands on them, so an enumeration cut short is named.
    const verdict = verdicts[index];
    if (!verdict.sourceOrder && verdict.overflow) {
      findings.push(
        `${item.id}: prompt admits more tilings than the checker verifies`,
      );
    }
    if (!verdict.sourceOrder && !verdict.prefixFirst) {
      findings.push(
        `${item.id}: authored prompt fragments are out of Source order`,
      );
    }

    // Plain prose retains its existing exemption from additional raw-token
    // diagnostics. In a mixed Source these diagnostics still cover every item,
    // independently of whether it carries an authored fragment (DR-055).
    if (fragments.length === 0) continue;
    const carriesFragment = verdict.carriages.some((carriage) =>
      carriage.some((count) => count > 0),
    );
    for (const line of item.prompt) {
      if (line === '' || authoredLines.has(line)) continue;
      if (unmarkedRelayLines.has(line)) continue;
      if (RELAY_PLACEHOLDER_LINE.test(line)) continue;
      if (RAW_PLACEHOLDER_LINE.test(line)) {
        findings.push(
          `${item.id}: additional placeholder line ${JSON.stringify(line)} lacks a literal quote marker in the prompt; use ${JSON.stringify(`> > ${line}`)} in GEARS to retain ${JSON.stringify(`> ${line}`)} as prompt content`,
        );
        continue;
      }
      if (!carriesFragment) continue;
      findings.push(
        `${item.id}: prompt line is not an authored fragment: ${JSON.stringify(line)}`,
      );
    }
  }

  // Downstream artifacts and calling playbooks consume an output property by
  // name, so a quoted kebab-case key names nothing the verifier can synthesize
  // (DR-029; text2gears.md "Result contracts").
  for (const item of items) {
    for (const result of item.results) {
      for (const field of result.fields) {
        if (FIELD_IDENTIFIER.test(field.name)) continue;
        findings.push(
          `${item.id}: result \`${result.guard}\` names the non-identifier output property ${JSON.stringify(field.name)}`,
        );
      }
    }
  }

  const producers = new Map<string, GearsResultField[]>();
  for (const item of items) {
    for (const result of item.results) {
      for (const field of result.fields) {
        const entries = producers.get(field.name) ?? [];
        entries.push(field);
        producers.set(field.name, entries);
      }
    }
  }
  for (const [field, entries] of producers) {
    if (
      entries.some((entry) => entry.verbatim) &&
      entries.some((entry) => !entry.verbatim)
    ) {
      findings.push(
        `${field}: result field mixes verbatim and judge-authored ownership`,
      );
    }
  }

  const reported = new Set<string>();
  for (const item of prompted) {
    for (const line of item.prompt) {
      // A line the Source authored keeps the Source's own form — a command
      // that compares the value as a single-quoted shell word, for instance —
      // so the marker is owed only by a line the compiler composed.
      if (authoredLines.has(line)) continue;
      for (const match of line.matchAll(PLACEHOLDER)) {
        const field = placeholderField(match[1]);
        if (!relayedFields.has(field)) continue;
        const key = `${item.id}:${field}`;
        if (!line.startsWith('> ') && !reported.has(key)) {
          findings.push(
            `${item.id}: relayed player field ${field} lacks a literal quote marker`,
          );
          reported.add(key);
        }
      }
    }
  }

  return findings;
}

/** Conservative Source-span check for explicitly named terminal-return fields. */
export function checkSourceReturnContracts(
  source: string,
  gears: string,
): string[] {
  const requirements = [
    ...source.matchAll(
      /(?:返回|\breturns?\s+)\s*[`"']?([A-Za-z_$][A-Za-z0-9_$]*)[`"']?(?=\s|字符串|字段|[，。,.;；:：]|$)/g,
    ),
  ];
  if (!requirements.length) return [];
  const items = parseGearsContract(gears);
  const sections = [
    ...gears.matchAll(
      /^###\s+(\S+)\s*\n([\s\S]*?)(?=^###\s|^##\s|$(?![\s\S]))/gm,
    ),
  ];
  const outcome = (text: string): string | undefined => {
    if (
      /(?:无法|失败|不足|不能|\bfail(?:ure|ed)?\b|\bunavailable\b|\berror\b)/i.test(
        text,
      )
    )
      return 'failure';
    if (/(?:成功|已生成|\bsuccess(?:ful(?:ly)?)?\b|\bgenerated\b)/i.test(text))
      return 'success';
    if (/(?:无条件|始终|总是|\balways\b|\bunconditionally\b)/i.test(text))
      return 'always';
    return undefined;
  };
  const findings: string[] = [];
  for (const match of requirements) {
    const field = match[1];
    const index = match.index!;
    const start =
      Math.max(
        source.lastIndexOf('\n', index - 1),
        source.lastIndexOf('。', index - 1),
        source.lastIndexOf('；', index - 1),
        source.lastIndexOf(';', index - 1),
      ) + 1;
    const end = source.indexOf('。', index);
    const span = source.slice(start, end < 0 ? source.length : end);
    const line = source.slice(0, index).split('\n').length;
    const condition = outcome(span.slice(0, index - start));
    const label = `Source line ${line} ${JSON.stringify(span)}: terminal return ${field}`;
    if (!condition) {
      findings.push(
        `unverified: ${label} has an unsupported return-condition correspondence; make the Source condition explicit or supply Source-aware review evidence`,
      );
      continue;
    }
    const producers = items.filter((item) =>
      item.results.some((result) =>
        result.fields.some((member) => member.name === field),
      ),
    );
    if (!producers.length) {
      findings.push(
        `${label} has no declared producer field; use canonical Results / Output shall include field declarations in the producing action`,
      );
      continue;
    }
    const obligations = sections.filter((section) => {
      const text = section[2];
      const firstLine = text.trimStart().split('\n')[0];
      return (
        !/Captain shall (?:prompt|relay|run|call)/.test(firstLine) &&
        new RegExp(`(?:^|[^A-Za-z0-9_$])${field}(?:$|[^A-Za-z0-9_$])`).test(
          text,
        ) &&
        /(?:交给调用者|返回|\breturn|\bcaller\b)/i.test(text) &&
        producers.some((item) => text.includes(`(#${item.id})`))
      );
    });
    if (
      !obligations.some(
        (section) =>
          condition === 'always' || outcome(section[2]) === condition,
      )
    )
      findings.push(
        `${label} has no matching ${condition} workflow-output obligation citing its producer [${producers.map((item) => item.id).join(', ')}]`,
      );
    if (
      /verbatim final text/i.test(span) &&
      producers.some((item) =>
        item.results.some((result) =>
          result.fields.some(
            (member) => member.name === field && !member.verbatim,
          ),
        ),
      )
    )
      findings.push(`${label} lost verbatim-final-text ownership`);
  }
  return [...new Set(findings)];
}
