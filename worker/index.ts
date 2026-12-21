export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/sucursales" && request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, nombre FROM sucursales ORDER BY id"
      ).all();
      return Response.json(results);
    }

    return new Response("No encontrado", { status: 404 });
  },
} satisfies ExportedHandler<Env>;