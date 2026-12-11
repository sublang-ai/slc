type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | {
      [key: string]: Json;
    };
type Piece = {
  text: string;
  operand?: Json;
};
type ClosedText = {
  bytes: string;
  pieces?: readonly Piece[];
};
export declare function ownChildData(value: unknown, key: string): unknown;
export declare function createChildInputInspector(
  sourceText: string | undefined,
): (
  input: unknown,
  path: readonly string[],
  index: number,
) => InspectedChildInput;
export interface InspectedChildInput {
  fields: Record<string, unknown>;
  unknown: ReadonlySet<string>;
  text?: ClosedText;
  invalid?: boolean;
}
export declare function checkLiteralChildText(
  prompt: string,
  actual: ClosedText | undefined,
): {
  findings: string[];
  advisories: string[];
};
export {};
