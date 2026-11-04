"use client";

import { useEffect, useRef, useState } from "react";

type Step = { label: string; detail: string; tone?: "flag" };
type Bubble = { id: number; from: "customer" | "agent"; text: string; time: string };
type Run = { id: number; message: string; steps: Step[] };

const CUSTOMER_NUMBER = "15551234567";

function clock() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function PhonePage() {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const nextId = useRef(1);
  const chatEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [bubbles]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setText("");
    setSending(true);

    const id = nextId.current++;
    setBubbles((b) => [...b, { id, from: "customer", text: body, time: clock() }]);

    // Exactly the shape the WhatsApp Cloud API sends for an incoming text message.
    const payload = {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "WHATSAPP_BUSINESS_ACCOUNT_ID",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: {
                  display_phone_number: "15550000000",
                  phone_number_id: "PHONE_NUMBER_ID",
                },
                contacts: [{ profile: { name: "Customer" }, wa_id: CUSTOMER_NUMBER }],
                messages: [
                  {
                    from: CUSTOMER_NUMBER,
                    id: `wamid.SIM${Date.now()}${id}`,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "text",
                    text: { body },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    let steps: Step[];
    let reply: string | null = null;
    try {
      const res = await fetch("/api/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      steps = data.steps ?? [];
      reply = data.reply ?? null;
      if (!res.ok) {
        steps = [...steps, { label: "Error", detail: `Server answered ${res.status}` }];
      }
    } catch {
      steps = [{ label: "Error", detail: "Could not reach /api/whatsapp" }];
    }

    setRuns((r) => [...r, { id, message: body, steps }]);
    if (reply !== null) {
      const replyText = reply;
      setBubbles((b) => [
        ...b,
        { id: nextId.current++, from: "agent", text: replyText, time: clock() },
      ]);
    }
    setSending(false);
  }

  return (
    <main className="flex h-screen bg-zinc-100 text-zinc-900">
      <section className="flex flex-1 items-center justify-center p-4">
        <div className="flex h-[720px] max-h-full w-[380px] flex-col overflow-hidden rounded-[2rem] border-8 border-zinc-900 bg-[#efeae2] shadow-xl">
          <header className="flex items-center gap-3 bg-[#075e54] px-4 py-3 text-white">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-sm font-semibold">
              L
            </div>
            <div>
              <p className="text-sm font-semibold leading-tight">Liwan Desk</p>
              <p className="text-xs text-white/70">online</p>
            </div>
          </header>

          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {bubbles.length === 0 && (
              <p className="mt-6 text-center text-xs text-zinc-500">
                Type a message below as the customer.
              </p>
            )}
            {bubbles.map((b) => (
              <div
                key={b.id}
                className={`flex ${b.from === "customer" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[80%] rounded-lg px-3 py-2 text-sm shadow-sm ${
                    b.from === "customer" ? "bg-[#d9fdd3]" : "bg-white"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{b.text}</p>
                  <p className="mt-1 text-right text-[10px] text-zinc-500">{b.time}</p>
                </div>
              </div>
            ))}
            <div ref={chatEnd} />
          </div>

          <form onSubmit={send} className="flex items-center gap-2 bg-[#f0f2f5] p-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Type a message"
              className="flex-1 rounded-full bg-white px-4 py-2 text-sm outline-none"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="rounded-full bg-[#075e54] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              Send
            </button>
          </form>
        </div>
      </section>

      <aside className="w-[420px] overflow-y-auto border-l border-zinc-300 bg-white p-5">
        <h2 className="text-lg font-semibold">What the agent did</h2>
        {runs.length === 0 && (
          <p className="mt-3 text-sm text-zinc-500">
            Send a message and every step will be listed here.
          </p>
        )}
        <div className="mt-4 space-y-5">
          {runs.map((run) => (
            <div key={run.id}>
              <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">
                Message {run.id}: “{run.message}”
              </p>
              <ol className="mt-2 space-y-2 border-l-2 border-zinc-200 pl-4">
                {run.steps.map((s, i) => (
                  <li
                    key={i}
                    className={`text-sm ${
                      s.tone === "flag"
                        ? "rounded bg-amber-50 px-2 py-1 text-amber-900"
                        : ""
                    }`}
                  >
                    <p className="font-medium">
                      {i + 1}. {s.label}
                    </p>
                    <p className={s.tone === "flag" ? "" : "text-zinc-600"}>
                      {s.detail}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </aside>
    </main>
  );
}
