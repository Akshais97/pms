import { describe, expect, it } from "vitest";
import { ledger } from "@/lib/server/services/scope";
import { csvCell } from "@/lib/server/services/reports";
import { safeReturnPath, ALL_LEAVES } from "@/lib/shared/routes";
import { HELP } from "@/lib/shared/help";
import { splitMentions } from "@/lib/shared/mentions";

describe("scope ledger (T06)", () => {
  it("4 contracted + 2 approved extras, 6 delivered: fully authorised, original 100%", () => {
    expect(ledger(4, 2, 6)).toMatchObject({ authorised: 6, remaining: 0, originalCovered: 4, originalOverflow: 2, unauthorised: 0, fulfilment: 1 });
  });
  it("delivery beyond authorised units is flagged, never hidden", () => {
    expect(ledger(4, 0, 6)).toMatchObject({ unauthorised: 2, remaining: 0 });
  });
  it("no contracted units means no fulfilment ratio, not 0%", () => {
    expect(ledger(0, 0, 0).fulfilment).toBeNull();
  });
});

describe("comment tags", () => {
  const names = ["Sakshi", "Sakshi Shah", "Priya", "Arjun (A approver)"];
  const tags = (text: string, known = names) => splitMentions(text, known).filter((_, i) => i % 2);
  it.each([
    ["@Sakshi please fix the logo", ["@Sakshi"]],
    ["@Sakshi Shah please fix the logo", ["@Sakshi Shah"]],
    ["@Arjun (A approver) can you check", ["@Arjun (A approver)"]],
    ["Thanks @Priya, and @Sakshi.", ["@Priya", "@Sakshi"]],
    ["@Devika has the file", ["@Devika"]],
    ["@Unknown person here", ["@Unknown"]],
    ["Write to hello@dev.com", []],
  ])("%j tags only the name", (text, expected) => {
    expect(tags(text)).toEqual(expected);
    expect(splitMentions(text, names).join("")).toBe(text);
  });
  it("tags one word while the member list is loading", () => {
    expect(tags("@Sakshi please", [])).toEqual(["@Sakshi"]);
  });
});

describe("CSV export cells", () => {
  it.each(["=1+1", "+cmd", "-2", "@SUM(A1)", "\tx"])("neutralises formula-looking %j", (v) => {
    expect(csvCell(v).replace(/^"/, "").startsWith("'")).toBe(true);
  });
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
  });
  it("renders null as empty, not zero", () => {
    expect(csvCell(null)).toBe("");
  });
});

describe("return paths after sign-in", () => {
  const id = "e1851ab2-37c7-41dd-b13e-caaf0fa02736";
  it("accepts workspace paths", () => {
    expect(safeReturnPath(`/w/${id}/approvals/${id}?version=${id}`)).toBe(`/w/${id}/approvals/${id}?version=${id}`);
    expect(safeReturnPath("/select")).toBe("/select");
  });
  it.each(["https://evil.example/w/x", "//evil.example", "/\\evil", "javascript:alert(1)", "/api/auth/logout", `/w/${id}/x"onload=1`])("rejects %j", (p) => {
    expect(safeReturnPath(p)).toBeNull();
  });
});

describe("route registry and help", () => {
  it("every help entry points at a registered route", () => {
    for (const [k, h] of Object.entries(HELP)) {
      const leaf = ALL_LEAVES.find((l) => l.key === k);
      expect(leaf, k).toBeDefined();
      expect(h.path, k).toBe(leaf!.path);
    }
  });
});
