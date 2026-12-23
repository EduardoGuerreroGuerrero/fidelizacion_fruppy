import { sbService, validarIntegrationKey } from "../_auth";

function statusPorError(mensaje: string): number {
  if (mensaje.includes("cliente_no_encontrado")) return 404;
  if (mensaje.includes("telefono_ambiguo")) return 409;
  if (mensaje.includes("programa_no_encontrado")) return 422;
  return 400;
}

export async function POST(req: Request) {
  let org: { organization_id: string };
  try {
    org = await validarIntegrationKey(req, "earn");
  } catch {
    return Response.json({ error: "no_autorizado" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      phone?: string;
      amount_cop?: number;
      reference_id?: string;
      reason?: string;
      stamps?: number;
    };
    const amount = Math.floor(Number(body.amount_cop ?? 0));
    if (!body.phone || !Number.isFinite(amount) || amount <= 0 || !body.reference_id?.trim()) {
      return Response.json({ error: "parametros_invalidos" }, { status: 400 });
    }

    const res = await sbService<Record<string, unknown>>("rpc/integration_earn_by_phone", {
      method: "POST",
      body: JSON.stringify({
        p_organization_id: org.organization_id,
        p_phone: body.phone,
        p_amount_cop: amount,
        p_idempotency_key: body.reference_id.trim(),
        p_reason: body.reason?.trim() || "pos",
        p_stamps: body.stamps ?? 1,
      }),
    });

    return Response.json(res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json({ error: msg }, { status: statusPorError(msg) });
  }
}
