// The connected screen (ADR 0040 D2): the banner, the status bar, the timeline and the composer, all
// wired to the chat state. No slash commands and no dialogs yet (the next PR).
import type { ChatState } from "./chat-state";
import { Composer } from "./composer";
import { Banner, StatusBar } from "./status";
import { Timeline } from "./timeline";

export function ChatView(props: { chat: ChatState }) {
  const state = props.chat.store.state;
  return (
    <main class="mx-auto flex h-dvh max-w-4xl flex-col gap-3 p-4">
      <h1 class="sr-only">Cerberus Console</h1>
      <Banner state={state} />
      <StatusBar state={state} />
      <Timeline state={state} />
      <Composer session={props.chat.session} />
    </main>
  );
}
