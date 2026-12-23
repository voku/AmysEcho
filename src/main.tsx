import { effect } from "@preact/signals";
import { render } from "preact";
import { startOffline } from "./live/offline.ts";
import { startVoices } from "./live/voice.ts";
import { App } from "./ui/app.tsx";
import { paintPeople } from "./ui/picture.tsx";
import { boot, family } from "./ui/state.ts";
import "./ui/style.css";

if (import.meta.env.PROD) void startOffline();
startVoices();
await boot();
effect(() => { const settings = family.child.value?.settings; paintPeople(settings?.skin ?? 1, settings?.hair ?? 1); });
const root = document.getElementById("app")!;
// Preact leaves alone what it did not make, so the waiting text has to go first.
root.replaceChildren();
render(<App />, root);
