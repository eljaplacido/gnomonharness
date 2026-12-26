export interface GnomonGuardDecision {
  decision: string;
  rule: string | null;
  reason: string;
  exitCode: number;
  allowed: boolean;
  raw: Record<string, unknown>;
}

export interface GuardOptions {
  role: string;
  cwd?: string;
  gnomonBin?: string;
  session?: string;
  base?: string;
  timeoutMs?: number;
}

export interface EnforceOptions extends GuardOptions {
  onAsk?: (decision: GnomonGuardDecision) => boolean | Promise<boolean>;
}

export class GnomonGuardError extends Error {
  constructor(message: string);
}

export class GnomonGuardDenied extends GnomonGuardError {
  readonly decision: GnomonGuardDecision;
  constructor(decision: GnomonGuardDecision);
}

export class GnomonGuardAsk extends GnomonGuardError {
  readonly decision: GnomonGuardDecision;
  constructor(decision: GnomonGuardDecision);
}

export function decideToolCall(
  tool: string,
  input: Record<string, unknown>,
  opts: GuardOptions,
): GnomonGuardDecision;

export function guardToolExecutor<TInput extends Record<string, unknown>, TResult>(
  tool: string,
  execute: (input: TInput) => TResult | Promise<TResult>,
  opts: EnforceOptions,
): (input: TInput) => Promise<TResult>;
