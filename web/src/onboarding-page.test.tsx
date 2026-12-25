import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OnboardingPage } from "./onboarding-page";

const status = {
  appUrl: "", primaryProvider: "github", forges: {}, repos: [],
  llmProviders: [{ id: "anthropic", label: "Anthropic" }, { id: "gemini", label: "Google Gemini" }, { id: "zeta", label: "Zeta Test" }, { id: "ollama", label: "Ollama (local)" }],
  s1Providers: [{ id: "jev", label: "TypeSafe Jev" }, { id: "eta", label: "Eta Test" }, { id: "custom", label: "Custom System One endpoint" }],
  localModels: { s1: [], llm: [] },
};

describe("Onboarding step 2 (Cloud APIs)", () => {
  afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });
  it("shows one System 1 box and the server's providers for both engines", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(status)));
    window.history.replaceState(null, "", "/?step=2");
    const { container } = render(<OnboardingPage onComplete={() => {}} />);
    fireEvent.click(await screen.findByText("Cloud APIs (BYOK)"));
    expect(screen.getAllByText("System 1 Provider")).toHaveLength(1);
    expect(screen.getAllByText("Language Model (LLM) Provider")).toHaveLength(1);
    const selects = [...container.querySelectorAll("select")];
    expect(selects).toHaveLength(2);
    expect([...selects[0].options].map((o) => [o.value, o.textContent])).toEqual(status.s1Providers.map((p) => [p.id, p.label]));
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
  it("picks the provider from a labelled select", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(status)));
    render(<OnboardingPage onComplete={() => {}} />);
    const provider = await screen.findByLabelText("Provider");
    expect([...(provider as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(["GitHub", "GitLab", "Forgejo", "Gitea", "Bitbucket", "Bitbucket Data Center", "Azure DevOps"]);
    fireEvent.change(provider, { target: { value: "gitlab" } });
    expect(screen.getByText("GitLab Connection")).toBeInTheDocument();
  });
  it("picks local models from labelled selects", async () => {
    const localModels = {
      s1: [{ id: "laya", label: "Laya typed-decisions", sizeMB: 455, info: "" }, { id: "kev", label: "Kev 0.8B", sizeMB: 828, info: "" }],
      llm: [{ id: "codereviewer", label: "CodeReviewer", sizeMB: 895 }, { id: "qwen-coder-7b", label: "Qwen2.5-Coder 7B", sizeMB: 4683 }],
    };
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => Response.json({ ...status, localModels }));
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", "/?step=2");
    render(<OnboardingPage onComplete={() => {}} />);
    const s1 = (await screen.findByLabelText("System 1 Model")) as HTMLSelectElement;
    const llm = screen.getByLabelText("Language Model (LLM)") as HTMLSelectElement;
    expect([...s1.options].map((o) => o.textContent)).toEqual(["Laya typed-decisions · 455 MB", "Kev 0.8B · 828 MB"]);
    fireEvent.change(s1, { target: { value: "laya" } });
    fireEvent.change(llm, { target: { value: "qwen-coder-7b" } });
    fireEvent.click(screen.getByText(/Next: Connect Repositories/));
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === "/api/onboarding/save-models")).toBe(true));
    const save = fetchMock.mock.calls.find(([u]) => u === "/api/onboarding/save-models");
    expect(JSON.parse(String(save?.[1]?.body))).toEqual({ s1: { provider: "laya" }, llm: { provider: "qwen-coder-7b" } });
  });
  it("draws the server's showcase next to the wizard, whatever its groups", async () => {
    const showcase = { headline: "Reviews on your hardware", sub: "", groups: [{ title: "Community", items: [{ label: "Star on GitHub", href: "https://github.com/acme" }] }] };
    vi.stubGlobal("fetch", vi.fn(async (input: string) => Response.json(String(input) === "/api/login" ? { showcase } : status)));
    render(<OnboardingPage onComplete={() => {}} />);
    expect(await screen.findByText("Reviews on your hardware")).toBeInTheDocument();
    expect(screen.getByText("Star on GitHub").closest("a")).toHaveAttribute("href", "https://github.com/acme");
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
