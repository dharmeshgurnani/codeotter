import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OnboardingPage } from "./onboarding-page";

const status = {
  completed: false, appUrl: "", hasPb: false, primaryProvider: "github", forges: {}, oauth: null, repos: [],
  s1: { provider: "none", model: "", baseUrl: "", hasKey: false },
  llm: { provider: "anthropic", model: "", baseUrl: "", hasKey: false },
  llmProviders: [{ id: "anthropic", label: "Anthropic" }, { id: "gemini", label: "Google Gemini" }, { id: "zeta", label: "Zeta Test" }, { id: "ollama", label: "Ollama (local)" }],
  localModels: { s1: [], llm: [] },
};

describe("Onboarding step 2 (Cloud APIs)", () => {
  afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });
  it("shows one System 1 box and the server's language model providers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(status)));
    window.history.replaceState(null, "", "/?step=2");
    const { container } = render(<OnboardingPage onComplete={() => {}} />);
    fireEvent.click(await screen.findByText("Cloud APIs (BYOK)"));
    expect(screen.getAllByText("System 1 Provider")).toHaveLength(1);
    expect(screen.getAllByText("Language Model (LLM) Provider")).toHaveLength(1);
    const selects = [...container.querySelectorAll("select")];
    expect(selects).toHaveLength(2);
    expect([...selects[1].options].map((o) => [o.value, o.textContent])).toEqual(status.llmProviders.map((p) => [p.id, p.label]));
    expect(screen.queryByText("Base URL")).toBeNull();
    fireEvent.change(selects[1], { target: { value: "ollama" } });
    expect(screen.getByText("Base URL")).toBeTruthy();
  });
  it("lists added and discovered repositories as tables", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => String(input).startsWith("/api/onboarding/repos")
      ? Response.json({ repos: [{ id: "acme/api", label: "acme/api", org: "acme" }, { id: "acme/web", label: "acme/web", org: "acme" }] })
      : Response.json(status)));
    window.history.replaceState(null, "", "/?step=3");
    render(<OnboardingPage onComplete={() => {}} />);
    await screen.findByText("acme/web");
    const [added, available] = screen.getAllByRole("table");
    expect(within(added).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Repository", "Organization", ""]);
    expect(within(added).getByRole("row", { name: /acme\/api/ })).toBeInTheDocument();
    fireEvent.click(within(available).getByRole("button", { name: "Add" }));
    expect(within(added).getByRole("button", { name: "Remove acme/web" })).toBeInTheDocument();
    fireEvent.click(within(added).getByRole("button", { name: "Remove acme/api" }));
    expect(within(added).queryByText("acme/api")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Search or type owner/repo name..."), { target: { value: "acme/ops" } });
    expect(within(screen.getAllByRole("table")[1]).getByRole("row", { name: /acme\/ops/ })).toBeInTheDocument();
  });
  it("shows why repository discovery failed", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => String(input).startsWith("/api/onboarding/repos") ? Response.json({ error: "Bad credentials" }, { status: 401 }) : Response.json(status)));
    window.history.replaceState(null, "", "/?step=3");
    render(<OnboardingPage onComplete={() => {}} />);
    expect(await screen.findByText("Bad credentials")).toBeInTheDocument();
    expect(screen.queryByText(/No repositories found/)).toBeNull();
  });
  it("shows a skeleton while the wizard loads", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const { container } = render(<OnboardingPage onComplete={() => {}} />);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText(/Loading/)).toBeNull();
  });
});
