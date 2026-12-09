// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  endOffset,
  parseMarkdown,
  sliceNode,
  startOffset,
} from '@sublang/spex/dist/markdown.js';

export const CONTROLLER_COMPLETION_V1 =
  'sublang.playbook.controller-completion.v1';

const HEADING = '## Controller completion contract';

type Declaration = { identifier: string | null } | { problem: string };

function declaration(source: string): Declaration {
  if (!source.includes(HEADING)) return { identifier: null };

  // Only document-level headings can open or close the section. A heading
  // inside a quote, fence, list or HTML comment does neither.
  // mdast offsets start after the optional UTF-8 byte order mark.
  const markdown = source.replace(/^\uFEFF/, '');
  const boundaries = parseMarkdown(markdown).children.filter(
    (node) => node.type === 'heading' && node.depth <= 2,
  );
  const sections = boundaries.filter(
    (node) => sliceNode(markdown, node) === HEADING,
  );
  if (sections.length === 0) return { identifier: null };
  if (sections.length > 1) return { problem: 'duplicate contract section' };

  const section = sections[0];
  const next = boundaries[boundaries.indexOf(section) + 1];
  const body = markdown.slice(endOffset(section), next && startOffset(next));
  const lines = body.split(/\r\n|[\r\n]/).filter((line) => line.trim() !== '');
  if (lines.length !== 1 || !/^[A-Za-z0-9._-]+$/.test(lines[0])) {
    return { problem: 'contract section must contain one bare identifier' };
  }
  return { identifier: lines[0] };
}

function describe(value: Declaration): string {
  if ('problem' in value) return value.problem;
  return value.identifier === null
    ? 'unmarked'
    : JSON.stringify(value.identifier);
}

/** Select the contract declared by these exact definition bytes (DR-069). */
export function selectControllerCompletionContract(
  producerSource: string,
  linkerSource: string,
): typeof CONTROLLER_COMPLETION_V1 | null {
  const producer = declaration(producerSource);
  const linker = declaration(linkerSource);
  if (
    'identifier' in producer &&
    'identifier' in linker &&
    producer.identifier === linker.identifier &&
    (producer.identifier === null ||
      producer.identifier === CONTROLLER_COMPLETION_V1)
  ) {
    return producer.identifier;
  }
  throw new Error(
    `unsupported controller completion contract: gears2fsm.md: ${describe(producer)}; ` +
      `link.md: ${describe(linker)}. Use a compatible definition pair and checker.`,
  );
}
