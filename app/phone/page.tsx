"use client";

import { useEffect, useRef, useState } from "react";

type Step = { label: string; detail: string; tone?: "flag" };
type Bubble = {
  id: number;
  from: "customer" | "agent";
  by?: "receptionist";
  text: string;
  time: string;
};
type Run = { id: number; message: string; steps: Step[] };
type Handed = {
  id: number;
  customerMessage: string;
  reason: string;
  answer: string | null;
};

const CUSTOMER_NUMBER = "15551234567";

function clock() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// Exactly the shape the WhatsApp Cloud API sends for an incoming text message.
function buildWhatsappPayload(body: string, id: number) {
  const now = Date.now();
  return {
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
                  id: `wamid.SIM${now}${id}`,
                  timestamp: String(Math.floor(now / 1000)),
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
}

export default function PhonePage() {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [handed, setHanded] = useState<Handed[]>([]);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const nextId = useRef(1);
  // The treatment just discussed, so "how much is it?" can be answered.
  const topic = useRef<string[]>([]);
  const chatBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Scroll the chat box only, never the whole page (on a phone the panels sit below).
    chatBox.current?.scrollTo({ top: chatBox.current.scrollHeight, behavior: "smooth" });
  }, [bubbles]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setText("");
    setSending(true);

    const id = nextId.current++;
    setBubbles((b) => [...b, { id, from: "customer", text: body, time: clock() }]);

    const payload = buildWhatsappPayload(body, id);

    let steps: Step[];
    let reply: string | null = null;
    let handover: { reason: string } | null = null;
    try {
      const res = await fetch("/api/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, topic: topic.current }),
      });
      // 429: the per-visitor limit (netlify/edge-functions/limit.ts). Its body is not JSON.
      const data =
        res.status === 429
          ? {
              topic: topic.current, // the message was never read, so keep what we had
              reply: "That’s a lot of messages. Please wait a minute and try again.",
              steps: [{ label: "Limit reached", detail: "Too many messages in one minute" }],
            }
          : await res.json();
      topic.current = data.topic ?? [];
      steps = data.steps ?? [];
      reply = data.reply ?? null;
      handover = data.handover ?? null;
      if (!res.ok && res.status !== 429) {
        steps = [...steps, { label: "Error", detail: `Server answered ${res.status}` }];
      }
    } catch {
      steps = [{ label: "Error", detail: "Could not reach /api/whatsapp" }];
    }

    setRuns((r) => [...r, { id, message: body, steps }]);
    if (handover) {
      setHanded((h) => [
        ...h,
        { id, customerMessage: body, reason: handover.reason, answer: null },
      ]);
    }
    if (reply !== null) {
      const replyText = reply;
      setBubbles((b) => [
        ...b,
        { id: nextId.current++, from: "agent", text: replyText, time: clock() },
      ]);
    }
    setSending(false);
  }

  function answerAsReceptionist(entry: Handed) {
    const answer = (drafts[entry.id] ?? "").trim();
    if (!answer) return;
    setBubbles((b) => [
      ...b,
      { id: nextId.current++, from: "agent", by: "receptionist", text: answer, time: clock() },
    ]);
    setHanded((h) => h.map((x) => (x.id === entry.id ? { ...x, answer } : x)));
    setDrafts((d) => ({ ...d, [entry.id]: "" }));
  }

  const waiting = handed.filter((h) => h.answer === null).length;

  return (
    <main className="flex min-h-screen flex-col bg-zinc-100 text-zinc-900 md:h-screen md:min-h-0 md:flex-row">
      <section className="flex min-w-0 flex-col items-center justify-center gap-3 p-3 md:min-h-0 md:flex-1 md:p-4">
        <p className="w-full max-w-[380px] rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-950">
          <strong>Demo with made-up data.</strong> Ask about prices, opening hours or a booking
          time; anything else goes to a receptionist list that you can answer yourself. AI
          (Anthropic, through Netlify) may read your message, so please don’t type real names,
          numbers or health details.
        </p>
        <div className="flex h-[75svh] w-full max-w-[380px] flex-col md:h-[720px] md:min-h-0 md:shrink overflow-hidden rounded-[2rem] border-8 border-zinc-900 bg-[#efeae2] shadow-xl">
          <header className="flex items-center gap-3 bg-[#075e54] px-4 py-3 text-white">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-sm font-semibold">
              L
            </div>
            <div>
              <p className="text-sm font-semibold leading-tight">Liwan Dental</p>
              <p className="text-xs text-white/70">online</p>
            </div>
          </header>

          <div ref={chatBox} className="flex-1 space-y-2 overflow-y-auto p-3">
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
                  {b.by === "receptionist" && (
                    <p className="mb-0.5 text-[10px] font-semibold text-[#075e54]">
                      Receptionist
                    </p>
                  )}
                  <p className="whitespace-pre-wrap break-words">{b.text}</p>
                  <p className="mt-1 text-right text-[10px] text-zinc-500">{b.time}</p>
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={send} className="flex items-center gap-2 bg-[#f0f2f5] p-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Type a message"
              className="min-w-0 flex-1 rounded-full bg-white px-4 py-2 text-base outline-none md:text-sm"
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

      <aside className="w-full border-t border-zinc-300 bg-white p-5 md:w-[440px] md:shrink-0 md:overflow-y-auto md:border-l md:border-t-0">
        <h2 className="text-lg font-semibold">
          Handed to a person{waiting > 0 ? ` (${waiting} waiting)` : ""}
        </h2>
        {handed.length === 0 && (
          <p className="mt-2 text-sm text-zinc-500">Nothing handed over yet.</p>
        )}
        <div className="mt-3 space-y-3">
          {handed.map((h) => (
            <div key={h.id} className="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
              <p className="font-medium">Message {h.id}: “{h.customerMessage}”</p>
              <p className="mt-1 text-amber-900">Why: {h.reason}</p>
              {h.answer === null ? (
                <div className="mt-2 flex gap-2">
                  <input
                    value={drafts[h.id] ?? ""}
                    onChange={(e) => setDrafts((d) => ({ ...d, [h.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") answerAsReceptionist(h);
                    }}
                    placeholder="Reply as the receptionist"
                    className="min-w-0 flex-1 rounded border border-zinc-300 bg-white px-2 py-1 text-base outline-none md:text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => answerAsReceptionist(h)}
                    disabled={!(drafts[h.id] ?? "").trim()}
                    className="rounded bg-[#075e54] px-3 py-1 text-sm font-medium text-white disabled:opacity-50"
                  >
                    Reply
                  </button>
                </div>
              ) : (
                <p className="mt-2 text-zinc-700">Answered: “{h.answer}”</p>
              )}
            </div>
          ))}
        </div>

        <h2 className="mt-8 text-lg font-semibold">What the agent did</h2>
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
