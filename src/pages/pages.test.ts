import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("pages", () => {
  // Wealthfolio shows the add-ons in a frame with only "allow-scripts": sending a form does nothing.
  it("have no forms", () => {
    const pages = readdirSync(import.meta.dirname).filter((name) => name.endsWith(".tsx"));
    expect(pages).not.toEqual([]);
    const withForms = pages.filter((name) =>
      /<form\b|type="submit"/.test(readFileSync(`${import.meta.dirname}/${name}`, "utf8")),
    );
    expect(withForms).toEqual([]);
  });
});
