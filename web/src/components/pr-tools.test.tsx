import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PrTools } from "./pr-tools";

afterEach(() => vi.unstubAllGlobals());

it("shows why the tools failed to load", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Not allowed" }, { status: 403 })));
  render(<PrTools org="acme" prUrl="https://github.com/acme/api/pull/9" />);
  expect(await screen.findByText("Not allowed")).toBeInTheDocument();
  expect(screen.queryByText("No result yet.")).toBeNull();
});
