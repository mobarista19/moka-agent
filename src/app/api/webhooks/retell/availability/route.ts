import { retellRequest } from "@/lib/voice/provider";

export async function POST(request: Request) {
  return retellRequest(request, "check_availability");
}
