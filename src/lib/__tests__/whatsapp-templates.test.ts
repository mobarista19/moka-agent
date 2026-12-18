import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs module shared with scripts/whatsapp-connect.mjs
import { WHATSAPP_TEMPLATES, templateCreateBody } from "../../../scripts/whatsapp-templates.mjs";
import { APPROVED_TEMPLATE_NAMES, graphVersion } from "../whatsapp-client";

interface Template {
  name: string;
  language: string;
  body: string;
  example: string[];
}
const templates = WHATSAPP_TEMPLATES as Template[];

describe("WhatsApp templates submitted to Meta", () => {
  it("cover exactly the templates the code sends", () => {
    expect(templates.map((t) => t.name).sort()).toEqual([...APPROVED_TEMPLATE_NAMES].sort());
  });

  it.each(templates.map((t) => [t.name, t] as const))("%s follows Meta's body rules", (_name, t) => {
    const placeholders = [...t.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
    expect(placeholders).toEqual(placeholders.map((_, i) => i + 1));
    expect(t.example).toHaveLength(placeholders.length);
    expect(t.body).not.toMatch(/^\s*\{\{/);
    expect(t.body).not.toMatch(/\}\}\s*$/);
    expect(t.language).toBe("en");
    expect(t.body.length).toBeLessThanOrEqual(1024);
  });

  it("builds Meta's create request", () => {
    const body = templateCreateBody(templates[0]) as { components: Array<{ type: string; example: unknown }> };
    expect(body.components[0]).toMatchObject({ type: "BODY", example: { body_text: [templates[0]!.example] } });
  });
});

describe("graphVersion", () => {
  const saved = process.env.WHATSAPP_GRAPH_VERSION;
  afterEach(() => {
    if (saved === undefined) delete process.env.WHATSAPP_GRAPH_VERSION;
    else process.env.WHATSAPP_GRAPH_VERSION = saved;
  });

  it("defaults to v23.0 and accepts a valid override only", () => {
    delete process.env.WHATSAPP_GRAPH_VERSION;
    expect(graphVersion()).toBe("v23.0");
    process.env.WHATSAPP_GRAPH_VERSION = "v24.0";
    expect(graphVersion()).toBe("v24.0");
    process.env.WHATSAPP_GRAPH_VERSION = "../evil";
    expect(graphVersion()).toBe("v23.0");
  });
});
