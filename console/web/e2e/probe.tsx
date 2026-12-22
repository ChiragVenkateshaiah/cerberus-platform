import * as AlertDialog from "@kobalte/core/alert-dialog";
import { render } from "solid-js/web";

// ADR 0040 D6 proof page, built only with CONSOLE_WEB_PROBE=1 (see e2e/trusted-types.spec.ts).
// #plain: one line of Solid. #alert: a few elements and a Kobalte AlertDialog.
const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

function Alert() {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger class="rounded border px-3 py-1">open alert</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay />
        <AlertDialog.Content class="rounded bg-white p-4">
          <AlertDialog.Title>Probe alert</AlertDialog.Title>
          <AlertDialog.Description>A fixed line of text.</AlertDialog.Description>
          <AlertDialog.CloseButton class="border px-3 py-1">close</AlertDialog.CloseButton>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function Few() {
  return (
    <main>
      <h1 class="text-lg">Probe page</h1>
      <p>Some text with <strong>emphasis</strong> and a <a href="#top">link</a>.</p>
      <ul>
        <li>one</li>
        <li>two</li>
      </ul>
      <Alert />
    </main>
  );
}

render(() => (location.hash === "#alert" ? <Few /> : <p class="text-lg">Probe line.</p>), root);
export {};
