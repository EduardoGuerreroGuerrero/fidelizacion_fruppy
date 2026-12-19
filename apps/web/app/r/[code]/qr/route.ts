import QRCode from "qrcode";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ code: string }> },
) {
  const { code } = await ctx.params;
  if (!/^[a-f0-9]{32}$/i.test(code)) {
    return new Response("Not found", { status: 404 });
  }
  const origin = new URL(req.url).origin;
  const png = await QRCode.toBuffer(`${origin}/r/${code}`, {
    type: "png",
    width: 512,
    margin: 2,
    errorCorrectionLevel: "M",
  });
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
