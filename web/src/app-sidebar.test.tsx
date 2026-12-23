import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SidebarProvider } from "@/components/animate-ui/components/radix/sidebar";
import { AppSidebar } from "./app-sidebar";

describe("AppSidebar repository titles", () => {
  it("labels each Azure DevOps repository by its own name, not the project", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    render(
      <SidebarProvider>
        <AppSidebar
          repos={["azure~org/Project/api", "azure~org/Project/web"]}
          route="/"
          openCounts={{}}
          settingsPages={[]}
          org="azure~org"
          setOrg={() => {}}
          user={null}
          signInAvailable={false}
          onLogin={() => {}}
          onLogout={() => {}}
          go={() => {}}
        />
      </SidebarProvider>,
    );
    expect(screen.queryAllByText("Project")).toHaveLength(0);
    expect(screen.getByText("Project/api")).toBeTruthy();
    expect(screen.getByText("Project/web")).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("labels a nested GitLab repository by the path after its group, not the subgroup", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    render(
      <SidebarProvider>
        <AppSidebar
          repos={["gitlab~grp/sub/proj"]}
          route="/"
          openCounts={{}}
          settingsPages={[]}
          org="gitlab~grp"
          setOrg={() => {}}
          user={null}
          signInAvailable={false}
          onLogin={() => {}}
          onLogout={() => {}}
          go={() => {}}
        />
      </SidebarProvider>,
    );
    expect(screen.queryAllByText("sub")).toHaveLength(0);
    expect(screen.getByText("sub/proj")).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
