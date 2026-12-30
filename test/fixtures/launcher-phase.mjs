// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createRequire } from 'node:module';
import { entry } from './launcher-root.mjs';

const { assign } = createRequire(process.env.TEST_SLC_CLI)('xstate');

export default entry('package-files', {
  target: 'done',
  actions: assign({
    result: ({ event }) => ({ status: 'packaged', linked: event.request }),
  }),
});
