import { describe, expect, it } from "vite-plus/test";

import { shouldEscapeFocusComposer } from "./forkEscapeFocusesComposer";

function escapeOn(html: string, consumed = false) {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  const target = host.querySelector("[data-target]") ?? host;
  let result = false;
  target.addEventListener("keydown", (event) => {
    result = shouldEscapeFocusComposer(event as KeyboardEvent, consumed);
  });
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  host.remove();
  return result;
}

describe("shouldEscapeFocusComposer", () => {
  it("returns focus from a focused row or button", () => {
    expect(escapeOn('<a href="/t/1" data-target>Thread</a>')).toBe(true);
    expect(escapeOn("<button data-target>Hide</button>")).toBe(true);
  });

  it("leaves Escape to text fields, open popups, and earlier handlers", () => {
    expect(escapeOn("<textarea data-target></textarea>")).toBe(false);
    expect(escapeOn('<div contenteditable="true" data-target></div>')).toBe(false);
    expect(
      escapeOn('<div data-slot="menu-popup" data-open><button data-target>Item</button></div>'),
    ).toBe(false);
    expect(escapeOn("<button data-target>Hide</button>", true)).toBe(false);
  });

  it("keeps a timeline text selection", () => {
    const text = document.createElement("p");
    text.textContent = "selected reply";
    document.body.append(text);
    document.getSelection()?.selectAllChildren(text);
    expect(escapeOn("<button data-target>Cite</button>")).toBe(false);
    document.getSelection()?.removeAllRanges();
    text.remove();
  });

  it("ignores a selection left behind in a text field", () => {
    const field = document.createElement("div");
    field.contentEditable = "true";
    field.textContent = "draft";
    document.body.append(field);
    document.getSelection()?.selectAllChildren(field);
    expect(escapeOn("<button data-target>Hide</button>")).toBe(true);
    document.getSelection()?.removeAllRanges();
    field.remove();
  });
});
