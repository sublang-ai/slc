// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';

const archivedHashes = {
  seven: {
    'gears.md':
      '1c313f7ecdc2332bb22d7578c6470ec1a9ca55116b01f6a3df0a363cd0da03b9',
    'fsm.ts':
      '825d30a2bad04f366689349f2f815b1cd9cc7d55f8d1007eee775899b04d8191',
  },
  eighteen: {
    'gears.md':
      '93a71c883f43c53f859c19997176f6b7ad5693fb9534f0f7157aa7fc6f5e4e36',
    'fsm.ts':
      'acea5bea2542e5eed6c0577b9ac5bb11728d02fee30d7d07b45ed39b47249907',
  },
  maintained: {
    'gears.md':
      '871f74dd4128efbcd5134bdb167b9ae0d8f2cefc0c41eef901a80b06e8b0aecc',
    'fsm.ts':
      'cd1b2b8672d17d88b0a5e52b0adb446bdc9ea4ab5bfda48797fd80b020920c0e',
  },
} as const;

type RecordedPr = keyof typeof archivedHashes;
type GeneratedPr = Exclude<RecordedPr, 'maintained'>;

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

async function readArchivedText(filename: string, hash: string) {
  const raw = await readFile(new URL(filename, import.meta.url), 'utf8');
  // Restore the archived bytes even on a checkout that converts text to CRLF.
  const text = raw.replaceAll('\r\n', '\n');
  expect(sha256(text), filename).toBe(hash);
  return text;
}

export function readRecordedPrFsm(form: RecordedPr): Promise<string> {
  return readArchivedText(
    `${form}-pr.fsm.ts.txt`,
    archivedHashes[form]['fsm.ts'],
  );
}

export function readRecordedPrGears(form: RecordedPr): Promise<string> {
  return readArchivedText(
    `${form}-pr.gears.md.txt`,
    archivedHashes[form]['gears.md'],
  );
}

// Seven invokes these adjacent helpers on entry, before the script actor.
export async function writeRecordedSevenRequestHelpers(
  root: string,
): Promise<void> {
  const [requests, history] = await Promise.all([
    readArchivedText(
      'seven-pr-requests.cjs.txt',
      '9149ecfe6777ca16c1a1beffe79c7f92f8b8492c28044dbbbda0ac33283aa4c8',
    ),
    readArchivedText(
      'pr-request-history.cjs.txt',
      '60e1268da83f594be512c8a749d5e17e51919508a5f57ae7506bdf7492ea34d6',
    ),
  ]);
  await Promise.all([
    writeFile(join(root, 'pr-requests.cjs'), requests),
    writeFile(join(root, 'pr-request-history.cjs'), history),
  ]);
}

export function replaceOnce(
  source: string,
  before: string,
  after: string,
): string {
  const parts = source.split(before);
  expect(parts, `Exact fixture text ${JSON.stringify(before)}`).toHaveLength(2);
  return parts.join(after);
}

const sevenHistory = 'JSON.stringify(context.repairHistory)';
const eighteenHistory = 'renderRepairHistory(context.repairs)';
const canonicalHistory = (field: string) =>
  `JSON.stringify(context.${field}.map(({ confirmedRevision, diagnosis, priorHead }) => ({ confirmedRevision, diagnosis, priorHead })))`;

export function correctRecordedPrRenderer(
  source: string,
  form: GeneratedPr,
): string {
  if (form === 'seven') {
    const quoted = replaceOnce(
      source,
      String.raw`    const [first = '', ...rest] = value.split(/\r?\n/);
    lines.push(line.replace(match[0], () => first));
    for (const continuation of rest) lines.push(continuation === '' ? '>' : '> ' + continuation);`,
      String.raw`    const quoted = value.replace(/\r?\n/g, (separator, offset: number) => {
      const next = offset + separator.length;
      const empty = next === value.length || value.startsWith('\n', next) || value.startsWith('\r\n', next);
      return separator + (empty ? '>' : '> ');
    });
    lines.push(line.replace(match[0], () => quoted));`,
    );
    return replaceOnce(
      quoted,
      `'repair-history': ${sevenHistory},`,
      `'repair-history': ${canonicalHistory('repairHistory')},`,
    );
  }
  const quoted = replaceOnce(
    source,
    String.raw`    const valueLines = value.split(/\r?\n/);
    lines.push(match[1] + valueLines[0]);
    for (const rest of valueLines.slice(1)) lines.push(rest === '' ? '>' : '> ' + rest);`,
    String.raw`    lines.push(match[1] + value.replace(/\r?\n/g, (separator) => separator + '> '));`,
  );
  return replaceOnce(
    quoted,
    `'repair-history': ${eighteenHistory},`,
    `'repair-history': ${canonicalHistory('repairs')},`,
  );
}

export function recordedPrRendererMutations(form: GeneratedPr) {
  const history = form === 'seven' ? 'repairHistory' : 'repairs';
  const separator =
    form === 'seven'
      ? "return separator + (empty ? '>' : '> ');"
      : "(separator) => separator + '> '";
  const quote =
    form === 'seven'
      ? String.raw`const quoted = value.replace(/\r?\n/g,`
      : String.raw`lines.push(match[1] + value.replace(/\r?\n/g,`;
  return [
    {
      name: 'insertion-order history keys',
      relay: 'repair-history',
      before: canonicalHistory(history),
      after: `JSON.stringify(context.${history})`,
    },
    {
      name: 'CRLF normalized to LF',
      relay: 'caller-input',
      before: separator,
      after: separator.replace('separator +', String.raw`'\n' +`),
    },
    {
      name: 'unmarked blank continuation',
      relay: 'caller-input',
      before: separator,
      after:
        form === 'seven'
          ? "return separator + (empty ? '' : '> ');"
          : String.raw`(separator, offset: number) => {
      const next = offset + separator.length;
      const empty = next === value.length || value.startsWith('\n', next) || value.startsWith('\r\n', next);
      return separator + (empty ? '' : '> ');
    }`,
    },
    {
      name: 'whitespace-only continuation lost',
      relay: 'caller-input',
      before: quote,
      after: quote.replace(
        'value.replace(',
        String.raw`value.replace(/(?<=\n)[ \t]+(?=\r?\n|$)/g, '').replace(`,
      ),
    },
    {
      name: 'dropped history field',
      relay: 'repair-history',
      before:
        '({ confirmedRevision, diagnosis, priorHead }) => ({ confirmedRevision, diagnosis, priorHead })',
      after: '({ diagnosis, priorHead }) => ({ diagnosis, priorHead })',
    },
    {
      name: 'unresolved diagnosis relay',
      relay: 'diagnosis',
      before: '    diagnosis: context.diagnosis,\n',
      after: '',
    },
  ];
}

export function eraseSevenRepairHistory(source: string): string {
  const original = source.includes(`'repair-history': ${sevenHistory},`);
  const renderer = original ? sevenHistory : canonicalHistory('repairHistory');
  const mutant = replaceOnce(
    source,
    `'repair-history': ${renderer},`,
    `'repair-history': '[]',`,
  );
  if (original)
    expect(sha256(mutant)).toBe(
      '2e4fc0a78bd41675e06f51eceb640e20127e3d490d643439e2dcbe7da40e31c2',
    );
  return mutant;
}
