import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "./settings-page";
import type { Section } from "@/components/json-form";

const page = (org: string) => ({
  sections: [{ id: "repos", title: `Repositories of ${org}`, fields: [{ key: "add", label: "Add", type: "text" }], actions: [{ id: "save", label: "Save" }] }] satisfies Section[],
  values: { repos: { add: "" } },
});

describe("SettingsPage", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("drops a save response when another organization is open by the time it returns", async () => {
    let finish: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn((input: string, init?: RequestInit) => {
      const org = new URL(input, "http://x").searchParams.get("org") ?? "";
      if (init?.method === "POST") return new Promise<Response>((res) => { finish = res; });
      return Promise.resolve(Response.json(page(org)));
    }));
    const props = { forgeUrls: {}, page: "repos", setOrg: () => {}, user: null, onLogin: () => {}, onSaved: () => {} };
    const { rerender } = render(<SettingsPage {...props} org="a" />);
    fireEvent.change(await screen.findByLabelText("Add"), { target: { value: "a/new" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    rerender(<SettingsPage {...props} org="b" />);
    expect(await screen.findByText("Repositories of b")).toBeInTheDocument();
    await act(async () => finish(Response.json({ ...page("a"), values: { repos: { add: "a/new" } } })));
    expect(screen.getByText("Repositories of b")).toBeInTheDocument();
    expect(screen.queryByText("Repositories of a")).toBeNull();
    expect(screen.getByLabelText("Add")).toHaveValue("");
  });
});
