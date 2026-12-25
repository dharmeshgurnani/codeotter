// Cleans model output for the terminal.
import { stripVTControlCharacters } from "node:util";

export function text(value: unknown): string {
  return typeof value === "string"
    ? stripVTControlCharacters(value).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "") : "";
}
