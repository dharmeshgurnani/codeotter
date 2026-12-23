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
