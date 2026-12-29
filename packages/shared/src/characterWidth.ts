import { eastAsianWidth } from "get-east-asian-width";

const ZERO_WIDTH = /[\p{Mark}\p{Default_Ignorable_Code_Point}]/u;

/** Cell width of one Unicode code point, excluding context-dependent tab stops. */
export function characterWidth(character: string): number {
  return ZERO_WIDTH.test(character) ? 0 : eastAsianWidth(character.codePointAt(0)!);
}
