import { NextResponse } from "next/server";
import { sourcingUser, sourcingError, SourcingError, noStore } from "@/lib/sourcing/service";
import { lookupCep, CepLookupError } from "@/lib/sourcing/cep";

export const dynamic = "force-dynamic";

// Preenche rua, bairro, cidade e UF a partir do CEP. Só leitura.
export async function GET(request: Request) {
  try {
    await sourcingUser();
    const cep = new URL(request.url).searchParams.get("cep") ?? "";
    try {
      return NextResponse.json({ address: await lookupCep(cep) }, noStore);
    } catch (error) {
      if (error instanceof CepLookupError)
        throw new SourcingError(error.message, error.code === "UNAVAILABLE" ? 503 : error.code === "NOT_FOUND" ? 404 : 400, error.code);
      throw error;
    }
  } catch (error) {
    return sourcingError(error, "cep/lookup");
  }
}
