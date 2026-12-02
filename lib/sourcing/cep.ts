/**
 * Endereço pelo CEP (dados públicos dos Correios via ViaCEP, com BrasilAPI de reserva).
 * Só leitura e gratuito; nenhum dado do vendedor é enviado além do CEP.
 */

export type CepAddress = {
  cep: string;
  street: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  source: "VIACEP" | "BRASILAPI";
};

export class CepLookupError extends Error {
  constructor(
    message: string,
    readonly code: "INVALID" | "NOT_FOUND" | "UNAVAILABLE",
  ) {
    super(message);
  }
}

export function normalizeCep(raw: string | null | undefined) {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length === 8 ? digits : null;
}

export const formatCep = (cep: string) => cep.replace(/^(\d{5})(\d{3})$/, "$1-$2");

const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export function mapViaCep(cep: string, body: Record<string, unknown>): CepAddress | null {
  if (body.erro) return null;
  return { cep: formatCep(cep), street: clean(body.logradouro), district: clean(body.bairro), city: clean(body.localidade), state: clean(body.uf), source: "VIACEP" };
}

export function mapBrasilApiCep(cep: string, body: Record<string, unknown>): CepAddress {
  return { cep: formatCep(cep), street: clean(body.street), district: clean(body.neighborhood), city: clean(body.city), state: clean(body.state), source: "BRASILAPI" };
}

/** Rua e bairro numa linha, como o campo Endereço do cadastro espera. */
export function addressLine(a: Pick<CepAddress, "street" | "district">) {
  return [a.street, a.district].filter(Boolean).join(", ") || null;
}

export async function lookupCep(raw: string, fetcher: typeof fetch = fetch): Promise<CepAddress> {
  const cep = normalizeCep(raw);
  if (!cep) throw new CepLookupError("CEP inválido. Confira os 8 dígitos.", "INVALID");
  const get = (url: string) =>
    fetcher(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000), cache: "no-store" });

  let notFound = false;
  try {
    const r = await get(`${process.env.VIACEP_BASE_URL || "https://viacep.com.br"}/ws/${cep}/json/`);
    if (r.ok) {
      const mapped = mapViaCep(cep, (await r.json()) as Record<string, unknown>);
      if (mapped) return mapped;
      notFound = true;
    }
  } catch {
    // tenta a reserva
  }
  try {
    const r = await get(`${process.env.BRASILAPI_BASE_URL || "https://brasilapi.com.br"}/api/cep/v2/${cep}`);
    if (r.ok) return mapBrasilApiCep(cep, (await r.json()) as Record<string, unknown>);
    if (r.status === 404) notFound = true;
  } catch {
    // indisponível
  }
  if (notFound) throw new CepLookupError("CEP não encontrado.", "NOT_FOUND");
  throw new CepLookupError("Consulta de CEP indisponível agora. Preencha o endereço à mão.", "UNAVAILABLE");
}
