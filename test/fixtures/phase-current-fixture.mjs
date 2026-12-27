// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// An isolated roleless current compiled-phase fixture. It checks the exact
// phase-host construction before returning a runtime, then selects successful
// or deliberately unsupported behavior from the compile source's contents.

import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

const compat = Object.freeze({ artifactSchema: 4, runtimeAbi: 1 });

function exactPlainRecord(value, keys, label) {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.getOwnPropertySymbols(value).length !== 0
  ) {
    throw new Error(`${label} is not an exact plain record`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (
    Object.keys(descriptors).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(descriptors, key)) ||
    Object.values(descriptors).some(
      (descriptor) =>
        !descriptor.enumerable || !Object.hasOwn(descriptor, 'value'),
    )
  ) {
    throw new Error(`${label} does not have the exact own-data shape`);
  }
}

function resultState() {
  return {
    value: 'done',
    activeStateIds: ['done'],
    tags: [],
    status: 'done',
    quiescent: true,
    stateId: 'done',
  };
}

function createPlaybookRuntime(...args) {
  if (args.length !== 1) {
    throw new Error(
      'current fixture factory was not called with exactly one argument',
    );
  }
  exactPlainRecord(args[0], [], 'factory argument');

  let session;
  return {
    async init(value) {
      exactPlainRecord(
        value,
        ['sessionId', 'playbookId', 'rootSessionId', 'depth', 'cwd', 'ports'],
        'causal root session',
      );
      if (
        value.sessionId !== value.rootSessionId ||
        value.depth !== 0 ||
        !isAbsolute(value.cwd) ||
        Object.hasOwn(value, 'parentSessionId') ||
        Object.hasOwn(value, 'parentCallId')
      ) {
        throw new Error('current fixture received a non-root session');
      }
      exactPlainRecord(
        value.ports,
        [
          'callPlayer',
          'callCaptain',
          'callJudge',
          'callPlaybook',
          'emitStatus',
          'emitTelemetry',
        ],
        'current ports',
      );
      if (
        Object.values(value.ports).some((port) => typeof port !== 'function')
      ) {
        throw new Error('current fixture received a non-callable port');
      }
      session = value;
    },

    async handleBossInput({ text, signal }) {
      if (session === undefined) {
        throw new Error('current fixture was driven before initialization');
      }
      const marker = 'Request: ';
      const line = text
        .split('\n')
        .find((candidate) => candidate.startsWith(marker));
      const request = JSON.parse(line.slice(marker.length));
      const content = (await readFile(request.source, 'utf8')).trim();

      if (content === 'PLAYER') {
        await session.ports.callPlayer('writer', 'delegated work', signal, {
          resume: false,
        });
      }
      await writeFile(request.target, `compiled-current:${content}`);
      return {
        outcome: 'terminal',
        state: resultState(),
        stateDescription: 'current fixture completed',
      };
    },

    // The phase host must not inspect or invoke the current optional control
    // surface while driving its one non-interactive turn.
    async exportSnapshot() {
      throw new Error('phase host invoked exportSnapshot');
    },
    async restore() {
      throw new Error('phase host invoked restore');
    },
    async adopt() {
      throw new Error('phase host invoked adopt');
    },
    async describe() {
      throw new Error('phase host invoked describe');
    },
    async apply() {
      throw new Error('phase host invoked apply');
    },
    get retainedGenerationMetadata() {
      throw new Error('phase host observed retainedGenerationMetadata');
    },
    async dispose() {},
  };
}

Object.defineProperty(createPlaybookRuntime, 'compat', {
  value: compat,
  enumerable: true,
  writable: false,
  configurable: false,
});

export default createPlaybookRuntime;
