import { NextResponse } from "next/server";
import { issuer } from "@/lib/ai/claude";

export const dynamic = "force-dynamic";

/** Where Claude looks up how to check our signature. See lib/ai/claude.ts. */
export function GET() {
  return NextResponse.json({
    issuer: issuer(),
    jwks_uri: `${issuer()}/.well-known/jwks.json`,
    response_types_supported: ["id_token"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["ES256"],
  });
}
