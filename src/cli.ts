#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/**
 * The published `slc` executable shim (`cli` package).
 *
 * It supplies the process-backed defaults `run` falls back to and wires
 * cancellation through `interruptSignal`: an interrupt aborts the in-flight run
 * via the signal passed into `runSlc` (cli-10), and the returned exit code
 * becomes the process exit status (cli-11). The agentless check interface
 * handles its own script output and exit codes.
 */

import { messageOf } from './errors.js';
import { runCheck } from './check-cli.js';
import { interruptSignal, run } from './index.js';

const { signal, dispose } = interruptSignal(process);
const args = process.argv.slice(2);
const checking = args[0] === 'check';
(checking ? runCheck(args.slice(1), signal) : run(args, { signal }))
  .then((code) => {
    dispose();
    if (checking) process.exitCode = code;
    else process.exit(code);
  })
  .catch((error: unknown) => {
    dispose();
    const message = messageOf(error);
    process.stderr.write(`slc: ${message}\n`);
    process.exit(1);
  });
