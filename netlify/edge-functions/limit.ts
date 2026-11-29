// Netlify rate limit: at most 10 messages a minute from one visitor. It slows abuse of
// the free AI credits; it does not cap the total across all visitors.

const passThrough = async (_request: Request, context: { next: () => Promise<Response> }) =>
  context.next();
export default passThrough;

export const config = {
  path: "/api/whatsapp",
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
