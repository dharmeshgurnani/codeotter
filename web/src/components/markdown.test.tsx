import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { MarkdownView } from "./markdown";

describe("MarkdownView", () => {
  it("renders headings, lists and inline code from model text", () => {
    render(<MarkdownView content={"## Summary\n\nTotals now include tax.\n\n- `cart.js` multiplies by 1.15\n- tests updated"} />);
    expect(screen.getByRole("heading", { level: 2, name: "Summary" })).toBeInTheDocument();
    expect(screen.getByText("Totals now include tax.")).toBeInTheDocument();
    expect(screen.getByText("cart.js")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("does not execute raw HTML from the model", () => {
    const { container } = render(<MarkdownView content={'<img src=x onerror="window.pwned=1">\n\nplain text'} />);
    expect(container.querySelector("img[onerror]")).toBeNull();
    expect(screen.getByText("plain text")).toBeInTheDocument();
  });

  it("says Copied fix only after the clipboard write succeeds, and shows the error when it fails", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("Write permission denied.")).mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const error = vi.spyOn(toast, "error");
    render(<MarkdownView content={"```suggestion\nconst a = 1;\n```"} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy fix" }));
    await waitFor(() => expect(error).toHaveBeenCalledWith("Write permission denied.", expect.anything()));
    expect(screen.queryByText("✓ Copied fix")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy fix" }));
    expect(await screen.findByText("✓ Copied fix")).toBeInTheDocument();
    expect(writeText).toHaveBeenLastCalledWith("const a = 1;");
  });
});
