import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeToggle } from "@/components/theme-toggle";
import {
  applyPref,
  parsePref,
  readPref,
  resetMemory,
  resolvedTheme,
  THEME_KEY,
  writePref,
} from "@/lib/theme";

beforeEach(() => {
  window.localStorage.clear();
  resetMemory();
  document.documentElement.removeAttribute("data-theme");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("theme logic", () => {
  it("accepts only light, dark and system", () => {
    expect(parsePref("dark")).toBe("dark");
    expect(parsePref("Dark")).toBeNull();
    expect(parsePref("<script>")).toBeNull();
    expect(parsePref(null)).toBeNull();
  });

  it("defaults to system, and ignores a bad stored value", () => {
    expect(readPref()).toBe("system");
    window.localStorage.setItem(THEME_KEY, "purple");
    expect(readPref()).toBe("system");
  });

  it("stores and reads the choice", () => {
    writePref("light");
    expect(window.localStorage.getItem(THEME_KEY)).toBe("light");
    expect(readPref()).toBe("light");
  });

  it("falls back to memory when storage throws on read and write", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(readPref()).toBe("system");
    expect(() => writePref("dark")).not.toThrow();
    expect(readPref()).toBe("dark");
  });

  it("sets data-theme for light and dark, and removes it for system", () => {
    applyPref("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    applyPref("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    applyPref("system");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("resolves system by the OS preference", () => {
    expect(resolvedTheme("system", true)).toBe("dark");
    expect(resolvedTheme("system", false)).toBe("light");
    expect(resolvedTheme("light", true)).toBe("light");
    expect(resolvedTheme("dark", false)).toBe("dark");
  });
});

describe("theme toggle", () => {
  it("starts on System and marks it pressed", () => {
    render(<ThemeToggle />);
    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "false");
  });

  it("applies and remembers a choice", () => {
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "System" }));
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("reads the stored choice on load", () => {
    window.localStorage.setItem(THEME_KEY, "light");
    render(<ThemeToggle />);
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");
  });

  it("still works when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole("button", { name: "Light" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");
  });
});
