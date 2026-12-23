import { sbService, validarIntegrationKey } from "../_auth";

function statusPorError(mensaje: string): number {
  if (
    mensaje.includes("cliente_no_encontrado") ||
    mensaje.includes("reward_not_found") ||
    mensaje.includes("account_not_found")
  ) {
    return 404;
  }
  if (mensaje.includes("insufficient_balance") || mensaje.includes("telefono_ambiguo")) return 409;
  return 400;
}

export async function POST(req: Request) {
  let org: { organization_id: string };
  try {
    org = await validarIntegrationKey(req, "redeem");
  } catch {
    return Response.json({ error: "no_autorizado" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as { phone?: string; reward_id?: string; reference_id?: string };
    if (!body.phone || !body.reward_id?.trim() || !body.reference_id?.trim()) {
      return Response.json({ error: "parametros_invalidos" }, { status: 400 });
    }

    const res = await sbService<Record<string, unknown>>("rpc/integration_redeem_by_phone", {
      method: "POST",
      body: JSON.stringify({
        p_organization_id: org.organization_id,
        p_phone: body.phone,
        p_reward_id: body.reward_id.trim(),
        p_idempotency_key: body.reference_id.trim(),
      }),
    });

    return Response.json(res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json({ error: msg }, { status: statusPorError(msg) });
  }
}
