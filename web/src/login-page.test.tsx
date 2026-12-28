import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LoginPage } from "./login-page";

afterEach(() => vi.unstubAllGlobals());

it("makes the logo and the Auth providers link real in-app links", async () => {
  const showcase = { headline: "", sub: "", groups: [] };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ showcase, signInAvailable: true, configured: false, providers: [] })));
  const go = vi.fn();
  render(<LoginPage error="" onLogin={() => {}} go={go} />);
  const setup = await screen.findByText("Settings / System / Auth providers");
  expect(setup.closest("a")).toHaveAttribute("href", "/settings/oauth");
  fireEvent.click(setup);
  expect(go).toHaveBeenCalledWith("/settings/oauth");
  expect(screen.getAllByAltText("CodeOtter")[0].closest("a")).toHaveAttribute("href", "/");
});

it("shows the PocketBase error instead of claiming sign-in is unconfigured", async () => {
  const showcase = { headline: "", sub: "", groups: [] };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ showcase, signInAvailable: true, configured: false, providers: [], error: "Storage 503: unavailable" })));
  render(<LoginPage error="" onLogin={() => {}} go={() => {}} />);
  expect(await screen.findByText("Storage 503: unavailable")).toBeInTheDocument();
  expect(screen.queryByText(/Sign-in is not configured yet/)).not.toBeInTheDocument();
  expect(screen.queryByText("Settings / System / Auth providers")).not.toBeInTheDocument();
});
