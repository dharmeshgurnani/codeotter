// Streamed model replies for tests that stub fetch.
const events = (list: { event?: string; data: unknown }[]): Response =>
  new Response(list.map(({ event, data }) => `${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });

export function anthropicStream(text: string, usage: Record<string, number> = { input_tokens: 1, output_tokens: 1 }, stopReason = "end_turn"): Response {
  const list: Record<string, unknown>[] = [
    { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude", content: [], stop_reason: null, usage: { ...usage, output_tokens: 0 } } },
    ...(text ? [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }] : []),
    { type: "message_delta", delta: { stop_reason: stopReason }, usage: { output_tokens: usage.output_tokens } },
    { type: "message_stop" },
  ];
  return events(list.map((data) => ({ event: String(data.type), data })));
}

export function openAiStream(pieces: string[], calls: { name: string; arguments: unknown }[] = []): Response {
  const chunk = (delta: unknown, finish: string | null = null) => ({ data: { id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }] } });
  return events([
    ...pieces.map((content) => chunk({ role: "assistant", content })),
    ...calls.map((call, index) => chunk({ tool_calls: [{ index, id: `call_${index}_${call.name}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] })),
    chunk({}, calls.length ? "tool_calls" : "stop"),
    { data: "[DONE]" },
  ]);
}

export function responsesStream(text: string, calls: { name: string; arguments: unknown }[] = [], reasoning = ""): Response {
  const output: Record<string, unknown>[] = [
    ...(reasoning ? [{ type: "reasoning", id: "rs_1", summary: [], encrypted_content: reasoning }] : []),
    ...(text ? [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }] : []),
    ...calls.map((call, i) => ({ type: "function_call", id: `fc_${i}`, call_id: `call_${i}_${call.name}`, name: call.name, arguments: JSON.stringify(call.arguments), status: "completed" })),
  ];
  const list: Record<string, unknown>[] = [
    { type: "response.created", response: { id: "resp_1", status: "in_progress", output: [] } },
    ...output.flatMap((item, output_index) => [{ type: "response.output_item.added", output_index, item }, { type: "response.output_item.done", output_index, item }]),
    { type: "response.completed", response: { id: "resp_1", status: "completed", output, usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } },
  ];
  return events(list.map((data) => ({ event: String(data.type), data })));
}
