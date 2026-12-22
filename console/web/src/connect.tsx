// The Connect view, the first screen (ADR 0039 D3). The owner pastes the token once. The page has no
// form, so no default GET submit can put the token in the URL. Enter in the input connects.
// The input is cleared when the request starts. The token lives only in the API client.
import { createSignal, Show } from "solid-js";
import { type ChatState, createChatState } from "./chat-state";
import { connectWith, originOf, ORIGIN_REFUSED } from "./connect-logic";
import { SafeText } from "./safe";
import { TabScreen } from "./tabs";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

export function ConnectView() {
  let input: HTMLInputElement | undefined;
  // The chat state holds the API client, which holds the token. No signal, store or storage holds it.
  let chat: ChatState | null = null;
  const [busy, setBusy] = createSignal(false);
  const [message, setMessage] = createSignal("");
  const [connected, setConnected] = createSignal(false);

  // Reads the token and clears the input in one step.
  function takeToken(): string {
    const value = input?.value ?? "";
    if (input) input.value = "";
    return value;
  }

  async function connect(): Promise<void> {
    if (busy() || chat !== null) return;
    const baseUrl = originOf(window.origin);
    if (baseUrl === null) {
      takeToken();
      setMessage(ORIGIN_REFUSED);
      return;
    }
    setBusy(true);
    setMessage("");
    const outcome = await connectWith(baseUrl, takeToken);
    setBusy(false);
    if (outcome.ok) {
      chat = createChatState(outcome.api);
      chat.store.dispatch({ type: "models/loaded", models: outcome.models });
      setConnected(true);
    } else {
      setMessage(outcome.text);
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void connect();
  }

  // After Connect the chat screen replaces this view. The chat is read from the plain variable, not a signal.
  return (
    <Show when={!connected()} fallback={chat ? <TabScreen chat={chat} /> : null}>
      <div class="mx-auto max-w-xl p-6">
        <h1 class="text-2xl font-semibold">Cerberus Console</h1>
        <div class="mt-4 flex flex-col gap-3">
          <h2 class="text-lg">Connect</h2>
          <p>Paste the console token. The page keeps it in memory only and asks again after a reload.</p>
          <label for="token" class="font-medium">
            Access token
          </label>
          <input
            id="token"
            type="password"
            autocomplete="off"
            class={`rounded border px-2 py-1 ${FOCUS}`}
            disabled={busy()}
            ref={(el) => (input = el)}
            onKeyDown={onKeyDown}
          />
          <button
            type="button"
            class={`w-fit rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
            disabled={busy()}
            onClick={() => void connect()}
          >
            Connect
          </button>
          <div aria-live="polite">
            <SafeText value={message()} />
          </div>
        </div>
      </div>
    </Show>
  );
}
