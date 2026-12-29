import type { PhoneAction, UiNode } from "@mobile-web3/shared";

export interface PlanRequest { goal: string; tree: UiNode; history: PhoneAction[]; }
export interface ModelBackend { nextAction(req: PlanRequest): Promise<PhoneAction>; }

export interface OpenAICompatibleOptions { baseUrl: string; model: string; apiKey?: string; fetchImpl?: typeof fetch; }

const SYSTEM = `You control a phone UI for read/navigation only. Never move value. Reply with ONE JSON object: {"type":"tap","nodeId":".."} | {"type":"inputText","nodeId":"..","text":".."} | {"type":"scroll","direction":"down"} | {"type":"launchApp","appId":".."} | {"type":"done","summary":".."}`;

/** Works with Ollama, vLLM, LM Studio, or any OpenAI-compatible /chat/completions endpoint. */
export class OpenAICompatibleBackend implements ModelBackend {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: OpenAICompatibleOptions) { this.fetchImpl = opts.fetchImpl ?? fetch; }

  async nextAction(req: PlanRequest): Promise<PhoneAction> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;
    const res = await this.fetchImpl(`${this.opts.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST", headers,
      body: JSON.stringify({ model: this.opts.model, temperature: 0, messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: JSON.stringify({ goal: req.goal, history: req.history, tree: req.tree }) },
      ] }),
    });
    if (!res.ok) throw new Error(`model backend HTTP ${res.status}`);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return parseAction(data.choices?.[0]?.message?.content ?? "");
  }
}

export function parseAction(content: string): PhoneAction {
  const m = content.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("model returned no JSON action");
  const a = JSON.parse(m[0]) as PhoneAction;
  if (!a || !["tap", "inputText", "scroll", "launchApp", "done"].includes((a as { type: string }).type)) throw new Error("invalid action");
  return a;
}

/** Offline planner: launches the app named in the goal, then finishes. */
export class DeterministicLocalPlanner implements ModelBackend {
  async nextAction(req: PlanRequest): Promise<PhoneAction> {
    const m = req.goal.match(/open\s+(\w+)/i);
    if (m && !req.history.some((h) => h.type === "launchApp")) return { type: "launchApp", appId: m[1].toLowerCase() };
    return { type: "done", summary: `Visible text: ${collect(req.tree).join(" | ")}` };
  }
}
function collect(n: UiNode): string[] { return [...(n.text ? [n.text] : []), ...(n.children ?? []).flatMap(collect)]; }
