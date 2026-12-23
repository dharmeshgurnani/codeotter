import { fireEvent, render, screen } from "@testing-library/react";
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
  it("offers the server's local model catalog", async () => {
    const localModels = {
      s1: [
        { id: "laya", label: "Laya typed-decisions", maker: "Convai Innovations", icon: "", notes: "Laya notes", sizeMB: 455, status: "missing", info: "Reads 1024 tokens" },
        { id: "kev-4b", label: "Kev 4B", maker: "Jared Palmer", icon: "", notes: "Kev 4B notes", sizeMB: 4498, status: "missing", info: "" },
      ],
      llm: [{ id: "qwen-coder-7b", label: "Qwen2.5-Coder 7B", maker: "Alibaba Qwen", icon: "", notes: "Qwen notes", sizeMB: 4683, status: "ready" }],
    };
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => Response.json({ ...status, localModels }));
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", "/?step=2");
    render(<OnboardingPage onComplete={() => {}} />);
    expect(await screen.findByText("Kev 4B")).toBeInTheDocument();
    expect(screen.getByText("Laya typed-decisions")).toBeInTheDocument();
    expect(screen.getByText("Qwen2.5-Coder 7B")).toBeInTheDocument();
    expect(screen.getByText("4498 MB")).toBeInTheDocument();
    expect(screen.getByText("Qwen notes")).toBeInTheDocument();
    expect(screen.queryByText("CodeReviewer")).toBeNull();
    fireEvent.click(screen.getByText("Kev 4B"));
    fireEvent.click(screen.getByText("Qwen2.5-Coder 7B"));
    fireEvent.click(screen.getByText(/Next: Connect Repositories/));
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === "/api/onboarding/save-models")).toBe(true));
    const save = fetchMock.mock.calls.find(([u]) => u === "/api/onboarding/save-models");
    expect(JSON.parse(String(save?.[1]?.body))).toEqual({ s1: { provider: "kev-4b" }, llm: { provider: "qwen-coder-7b" } });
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
