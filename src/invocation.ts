// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/**
 * CLI parsing and invocation routing (DR-001, DR-002).
 *
 * Implements pipeline-9 (`slc <pipeline>[.<phase>] <source> [-o <target>]`), pipeline-12
 * (`slc <pipeline>.link <object>... <target>` with positional, not extension- or
 * `--`-inferred, roles), pipeline-13 (`--link` selects the terminal link phase only
 * for full-pipeline runs), and pipeline-14 (opaque `--link-option name=value` pairs).
 * See specs/packages/pipeline.md.
 */

/** An opaque link option passed through to the link phase (pipeline-14). */
export interface LinkOption {
  name: string;
  value: string;
}

/** A parsed `slc` invocation, routed to one of the four run forms. */
export type Invocation =
  | {
      kind: 'complete';
      pipeline: 'playbook';
      source: string;
      original?: string;
      /** Declares the retained bundle's target; completion never links. */
      linkTarget: string | null;
    }
  | {
      kind: 'full';
      pipeline: string;
      source: string;
      output: string | null;
      optimize: boolean;
      noOptimize: boolean;
      normalize: boolean;
      /** Bypass reuse and update, then record fresh history (DR-021). */
      rebuild?: true;
    }
  | {
      kind: 'phase';
      pipeline: string;
      phase: string;
      source: string;
      output: string | null;
      /**
       * The upstream file a pass's output is checked against: the one its
       * format was produced from, however many passes ran in between
       * (DR-075, pipeline-45).
       */
      upstream: string | null;
    }
  | {
      kind: 'full-link';
      pipeline: string;
      source: string;
      linkTarget: string;
      output: string | null;
      options: LinkOption[];
      optimize: boolean;
      noOptimize: boolean;
      normalize: boolean;
      /** Bypass reuse and update, then record fresh history (DR-021). */
      rebuild?: true;
    }
  | {
      kind: 'link';
      pipeline: string;
      objects: string[];
      linkTarget: string;
      output: string | null;
      options: LinkOption[];
    };

/** Machine-readable reason an invocation was refused. */
export type CliErrorCode =
  | 'no-pipeline'
  | 'operands'
  | 'unexpected-link'
  | 'unexpected-link-option'
  | 'unexpected-flag'
  | 'option-value'
  | 'invalid-link-option'
  | 'unknown-option'
  | 'duplicate-option';

/** Raised when argv does not parse to a valid invocation (DR-001, DR-002). */
export class CliError extends Error {
  readonly code: CliErrorCode;

  constructor(code: CliErrorCode, message: string) {
    super(message);
    this.name = 'CliError';
    this.code = code;
  }
}

/**
 * Parses argv (without the node/script prefix) into a routed {@link Invocation}.
 *
 * Options (`-o`, `--link`, `--link-option`, `--upstream`, `--rebuild`) may be interspersed with positionals;
 * positional roles are assigned by position alone (pipeline-12).
 *
 * @throws {CliError} when the grammar is violated.
 */
export function parseInvocation(argv: readonly string[]): Invocation {
  const positionals: string[] = [];
  let output: string | null = null;
  let link: string | null = null;
  let upstream: string | null = null;
  let optimize = false;
  let noOptimize = false;
  let normalize = false;
  let rebuild = false;
  let complete = false;
  let original: string | undefined;
  const options: LinkOption[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-o') {
      if (output !== null)
        throw new CliError('duplicate-option', 'repeated -o');
      output = takeValue(argv, ++i, '-o');
    } else if (arg === '--link') {
      if (link !== null)
        throw new CliError('duplicate-option', 'repeated --link');
      link = takeValue(argv, ++i, '--link');
    } else if (arg === '--upstream') {
      if (upstream !== null)
        throw new CliError('duplicate-option', 'repeated --upstream');
      upstream = takeValue(argv, ++i, '--upstream');
    } else if (arg === '--link-option') {
      options.push(parseLinkOption(takeValue(argv, ++i, '--link-option')));
    } else if (arg === '-O' || arg === '--optimize') {
      optimize = true;
    } else if (arg === '--no-optimize') {
      noOptimize = true;
    } else if (arg === '--normalize') {
      normalize = true;
    } else if (arg === '--rebuild') {
      if (rebuild) throw new CliError('duplicate-option', 'repeated --rebuild');
      rebuild = true;
    } else if (arg === '--original') {
      if (original !== undefined)
        throw new CliError('duplicate-option', 'repeated --original');
      original = takeValue(argv, ++i, '--original');
      if (!original || original.startsWith('--'))
        throw new CliError('option-value', 'missing value for --original');
    } else if (arg === '--complete') {
      if (complete)
        throw new CliError('duplicate-option', 'repeated --complete');
      complete = true;
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new CliError('unknown-option', `unknown option "${arg}"`);
    } else {
      positionals.push(arg);
    }
  }

  if (positionals.length === 0) {
    throw new CliError('no-pipeline', 'missing <pipeline> operand');
  }

  const head = positionals[0];
  const dot = head.indexOf('.');
  const pipeline = dot === -1 ? head : head.slice(0, dot);
  const phase = dot === -1 ? null : head.slice(dot + 1);
  if (pipeline.length === 0 || phase === '') {
    throw new CliError('no-pipeline', `invalid pipeline reference "${head}"`);
  }
  const rest = positionals.slice(1);

  if (upstream !== null && (phase === null || phase === 'link')) {
    throw new CliError(
      'unexpected-flag',
      '--upstream is only valid for a single pass invocation',
    );
  }

  if (complete) {
    if (
      pipeline !== 'playbook' ||
      phase !== null ||
      output !== null ||
      optimize ||
      noOptimize ||
      normalize ||
      rebuild ||
      options.length > 0
    ) {
      throw new CliError(
        'unexpected-flag',
        '--complete requires the full-form playbook invocation with only a Source and optional --link target and --original input',
      );
    }
    requireSingleSource(rest);
    return {
      kind: 'complete',
      pipeline,
      source: rest[0],
      linkTarget: link,
      ...(original === undefined ? {} : { original }),
    };
  }
  if (original !== undefined) {
    throw new CliError('unexpected-flag', '--original requires --complete');
  }

  if (optimize && noOptimize) {
    throw new CliError(
      'duplicate-option',
      '-O/--optimize conflicts with --no-optimize',
    );
  }
  if (phase !== null && (optimize || noOptimize || normalize || rebuild)) {
    throw new CliError(
      'unexpected-flag',
      `${optimize ? '-O' : noOptimize ? '--no-optimize' : normalize ? '--normalize' : '--rebuild'} is only valid for a full-pipeline invocation`,
    );
  }
  if (rebuild && output !== null) {
    throw new CliError('unexpected-flag', '--rebuild is not valid with -o');
  }

  if (phase === 'link') {
    if (link !== null) {
      throw new CliError(
        'unexpected-link',
        '--link is not valid with a .link invocation',
      );
    }
    if (rest.length < 2) {
      throw new CliError(
        'operands',
        '.link requires at least one object and a target',
      );
    }
    return {
      kind: 'link',
      pipeline,
      objects: rest.slice(0, -1),
      linkTarget: rest[rest.length - 1],
      output,
      options,
    };
  }

  if (phase !== null) {
    if (link !== null) {
      throw new CliError(
        'unexpected-link',
        '--link is only valid for a full-pipeline invocation',
      );
    }
    if (options.length > 0) {
      throw new CliError(
        'unexpected-link-option',
        '--link-option requires a link phase',
      );
    }
    requireSingleSource(rest);
    return {
      kind: 'phase',
      pipeline,
      phase,
      source: rest[0],
      output,
      upstream,
    };
  }

  requireSingleSource(rest);
  const source = rest[0];
  if (link !== null) {
    return {
      kind: 'full-link',
      pipeline,
      source,
      linkTarget: link,
      output,
      options,
      optimize,
      noOptimize,
      normalize,
      ...(rebuild ? { rebuild: true as const } : {}),
    };
  }
  if (options.length > 0) {
    throw new CliError(
      'unexpected-link-option',
      '--link-option requires --link',
    );
  }
  return {
    kind: 'full',
    pipeline,
    source,
    output,
    optimize,
    noOptimize,
    normalize,
    ...(rebuild ? { rebuild: true as const } : {}),
  };
}

function takeValue(
  argv: readonly string[],
  index: number,
  flag: string,
): string {
  if (index >= argv.length) {
    throw new CliError('option-value', `missing value for ${flag}`);
  }
  return argv[index];
}

function parseLinkOption(token: string): LinkOption {
  const eq = token.indexOf('=');
  if (eq <= 0) {
    throw new CliError(
      'invalid-link-option',
      `--link-option must be name=value, got "${token}"`,
    );
  }
  return { name: token.slice(0, eq), value: token.slice(eq + 1) };
}

function requireSingleSource(rest: readonly string[]): void {
  if (rest.length !== 1) {
    throw new CliError(
      'operands',
      `expected exactly one <source>, got ${rest.length}`,
    );
  }
}
