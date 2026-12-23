// Autenticación servidor-a-servidor para /api/v1/* (F6).

const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

export async function sbService<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error("Falta NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.");
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
  return (text ? JSON.parse(text) : null) as T;
}

export async function validarIntegrationKey(req: Request, scope: "read" | "earn" | "redeem"): Promise<{ organization_id: string }> {
  const key = req.headers.get("x-integration-key")?.trim() ?? "";
  if (!key) throw new Error("no_autorizado");
  const rows = await sbService<{ organization_id: string }[]>("rpc/integration_key_validar", {
    method: "POST",
    body: JSON.stringify({ p_key: key, p_scope: scope }),
  });
  if (!rows?.[0]?.organization_id) throw new Error("no_autorizado");
  return rows[0];
}
