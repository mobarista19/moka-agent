import { retellRequest } from "@/lib/voice/provider";

export async function POST(request: Request) {
  return retellRequest(request, "create_callback_request");
}
