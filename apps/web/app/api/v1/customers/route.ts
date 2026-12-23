import { sbService, validarIntegrationKey } from "../_auth";

export async function GET(req: Request) {
  let org: { organization_id: string };
  try {
    org = await validarIntegrationKey(req, "read");
  } catch {
    return Response.json({ error: "no_autorizado" }, { status: 401 });
  }

  const phone = new URL(req.url).searchParams.get("phone")?.trim() ?? "";
  if (!phone) return Response.json({ error: "phone_requerido" }, { status: 400 });

  try {
    const rows = await sbService<{ customer_id: string; first_name: string; last_name: string | null; phone: string }[]>(
      "rpc/integration_customer_by_phone",
      {
        method: "POST",
        body: JSON.stringify({ p_organization_id: org.organization_id, p_phone: phone }),
      },
    );
    const customer = rows?.[0] ?? null;
    if (!customer) return Response.json({ found: false, customer: null });
    return Response.json({ found: true, customer });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
