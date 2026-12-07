import { createFileRoute } from "@tanstack/react-router";
import { getSmsBackendStatus, processSmsDispatch, type SendSmsRequestBody } from "@/lib/sms-server";

export const Route = createFileRoute("/api/send-sms")({
  server: {
    handlers: {
      GET: async () => {
        return Response.json(getSmsBackendStatus(), { status: 200 });
      },
      POST: async ({ request }) => {
        let payload: SendSmsRequestBody;
        try {
          payload = (await request.json()) as SendSmsRequestBody;
        } catch {
          return Response.json(
            {
              ok: false,
              mode: "error",
              provider: "sim800l-gateway",
              status: "Invalid JSON body",
              error: "Request body must be valid JSON.",
            },
            { status: 400 },
          );
        }

        const result = await processSmsDispatch(payload ?? {});
        return Response.json(result.body, { status: result.statusCode });
      },
    },
  },
});
