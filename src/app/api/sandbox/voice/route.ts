import { browserAction } from "@/lib/voice/sessions";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const reply = (body: Record<string, unknown>, status: number) =>
    Response.json(body, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (
    !request.headers.get("content-type")?.startsWith("application/json") ||
    request.headers.get("sec-fetch-site") === "cross-site" ||
    (request.headers.get("origin") &&
      new URL(request.url).origin !== request.headers.get("origin") &&
      request.headers.get("origin") !==
        new URL(request.url).protocol + "//" + request.headers.get("host"))
  ) {
    return reply({ error: "Only the local simulator can start calls." }, 403);
  }
  const raw = await request.text();
  if (raw.length > 8000) return reply({ error: "Request too large." }, 413);
  let input;
  try {
    input = JSON.parse(raw);
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Error();
  } catch {
    return reply({ error: "Invalid simulator request." }, 400);
  }
  try {
    const { body, status } = await browserAction(input);
    return reply(body, status);
  } catch {
    return reply(
      {
        error:
          "Could not verify the call. Check the reception dashboard before trying again.",
      },
      503,
    );
  }
}
