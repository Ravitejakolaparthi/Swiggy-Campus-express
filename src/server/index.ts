import { staticResponse } from "./static";
import { Problem, setServerClock, type Env } from "./db";
import { api } from "./router";
export default {
  async fetch(req: Request, env: Env) {
    const hasClock = Boolean(env && "CLOCK" in env && env.CLOCK !== undefined);
    if (hasClock) setServerClock(env.CLOCK);
    try {
      if (!new URL(req.url).pathname.startsWith("/api/"))
        return env.ASSETS ? await env.ASSETS.fetch(req) : staticResponse(req);
      const result = await api(req, env);
      return result instanceof Response
        ? result
        : Response.json(result, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (!(error instanceof Problem))
        console.error("Campus service:", String(error));
      return Response.json(
        {
          error:
            error instanceof Problem
              ? error.message
              : "The service could not complete this request.",
        },
        {
          status: error instanceof Problem ? error.status : 500,
          headers: { "Cache-Control": "no-store" },
        },
      );
    } finally {
      if (hasClock) setServerClock(null);
    }
  },
};
