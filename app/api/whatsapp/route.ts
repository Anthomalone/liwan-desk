// The agent's front door. Receives WhatsApp Cloud API webhook payloads.
// For now: it records the steps it took and echoes the message back.

type Step = { label: string; detail: string };

type IncomingText = {
  from: string;
  id: string;
  timestamp: string;
  type?: string;
  text?: { body?: string };
};

type WebhookPayload = {
  entry?: { changes?: { value?: { messages?: IncomingText[] } }[] }[];
};

export async function POST(request: Request) {
  const steps: Step[] = [];

  let payload: WebhookPayload;
  try {
    payload = await request.json();
    steps.push({
      label: "Received webhook",
      detail: "POST /api/whatsapp with a JSON body",
    });
  } catch {
    return Response.json(
      {
        steps: [{ label: "Rejected", detail: "Body was not valid JSON" }],
        reply: null,
      },
      { status: 400 },
    );
  }

  const message = payload.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  if (!message) {
    steps.push({
      label: "Rejected",
      detail: "No message found at entry[0].changes[0].value.messages[0]",
    });
    return Response.json({ steps, reply: null }, { status: 400 });
  }

  steps.push({
    label: "Parsed message",
    detail: `from ${message.from}, id ${message.id}, timestamp ${message.timestamp}`,
  });

  const body = message.text?.body;
  if (typeof body !== "string") {
    steps.push({
      label: "Skipped",
      detail: `Message type "${message.type ?? "unknown"}" has no text.body`,
    });
    return Response.json({ steps, reply: null });
  }

  steps.push({ label: "Read text", detail: `"${body}"` });

  const reply = body;
  steps.push({
    label: "Wrote reply",
    detail: "Echo: repeated the message back (no agent yet)",
  });

  return Response.json({ steps, reply });
}
