import { createFileRoute } from "@tanstack/react-router";
import { webhook } from "@/server/paystack";

export const Route = createFileRoute("/api/paystack/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          return await webhook(request);
        } catch (error) {
          console.error("Paystack webhook failed:", error);
          return new Response("Try again later", { status: 500 });
        }
      },
    },
  },
});
